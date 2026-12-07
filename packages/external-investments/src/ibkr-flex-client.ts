import {
  ProviderOperationError,
  type ProviderRetryPolicy,
  runProviderOperationOrThrow,
} from '@finance-os/provider-runtime/policy'
import { XMLParser } from 'fast-xml-parser'
import { ExternalInvestmentProviderError } from './errors'
import { abortableSleep, isAbortError, type Sleep } from './request-pacer'
import type { ExternalInvestmentFetch } from './types'

const DEFAULT_IBKR_FLEX_BASE_URL = 'https://ndcdyn.interactivebrokers.com'
const CURRENT_IBKR_FLEX_PATH = '/AccountManagement/FlexWebService'
const LEGACY_IBKR_FLEX_PATH = '/Universal/servlet'
/**
 * GetStatement readiness polling. IBKR answers 1019 ("statement generation in
 * progress") until the report is built, which can take minutes on a large
 * account, so the poll waits up to a total budget with a gentle backoff rather
 * than a fixed attempt count. The cap keeps polls well under the Flex pacing
 * limit (error 1018: about one request per second and ten per minute per token).
 */
export const DEFAULT_IBKR_FLEX_STATEMENT_WAIT_MS = 150_000
export const DEFAULT_IBKR_FLEX_STATEMENT_POLL_INTERVAL_MS = 5_000
const STATEMENT_POLL_BACKOFF_FACTOR = 1.5
const STATEMENT_POLL_MAX_INTERVAL_MS = 30_000
/** A 1018 pacing answer waits at least this long before the next poll. */
const STATEMENT_RATE_LIMIT_PAUSE_MS = 30_000
/** IBKR "try again shortly" codes: the statement exists but is not served yet. */
const IBKR_NOT_READY_ERROR_CODES = new Set(['1001', '1004', '1009', '1019', '1021'])

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
})

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

const toIbkrProviderErrorCode = (errorCode: string, errorMessage: string | null) => {
  const signature = `${errorCode} ${errorMessage ?? ''}`
  // 1018 "Too many requests have been made from this token" mentions the token
  // but is pacing, not a credential problem.
  if (errorCode === '1018' || /too many requests/i.test(signature)) {
    return 'PROVIDER_RATE_LIMITED'
  }
  // 1019 "Statement generation in progress" and its siblings: retry later.
  if (IBKR_NOT_READY_ERROR_CODES.has(errorCode)) {
    return 'PROVIDER_STATEMENT_NOT_READY'
  }
  if (/invalid|token|query|inactive|ip restriction/i.test(signature)) {
    return 'PROVIDER_CREDENTIALS_INVALID'
  }
  if (/temporar|try|progress|later|not ready|incomplete|heavy load/i.test(signature)) {
    return 'PROVIDER_PARTIAL_DATA'
  }
  return 'PROVIDER_SCHEMA_CHANGED'
}

const findNestedString = (value: unknown, keys: string[]): string | null => {
  const queue: unknown[] = [value]
  while (queue.length > 0) {
    const item = queue.shift()
    if (!item || typeof item !== 'object') {
      continue
    }
    const record = item as Record<string, unknown>
    for (const key of keys) {
      const candidate = record[key]
      if (typeof candidate === 'string' && candidate.length > 0) {
        return candidate
      }
      if (typeof candidate === 'number') {
        return String(candidate)
      }
    }
    queue.push(...Object.values(record))
  }
  return null
}

export type IbkrFlexParsedResponse =
  | {
      kind: 'request'
      referenceCode: string
    }
  | {
      kind: 'statement'
      statement: Record<string, unknown>
    }

export const parseIbkrFlexXml = (xml: string): IbkrFlexParsedResponse => {
  const parsed = parser.parse(xml) as Record<string, unknown>
  const errorCode = findNestedString(parsed, ['ErrorCode', 'errorCode', 'code'])
  const errorMessage = findNestedString(parsed, ['ErrorMessage', 'errorMessage', 'message'])
  if (errorCode && errorCode !== '0') {
    const code = toIbkrProviderErrorCode(errorCode, errorMessage)
    throw new ExternalInvestmentProviderError({
      provider: 'ibkr',
      code,
      message: `IBKR Flex error ${errorCode}: ${errorMessage ?? 'Provider error'}`,
      retryable:
        code === 'PROVIDER_RATE_LIMITED' ||
        code === 'PROVIDER_STATEMENT_NOT_READY' ||
        /temporar|try|progress|later|not ready|incomplete|heavy load/i.test(errorMessage ?? ''),
    })
  }

  const referenceCode = findNestedString(parsed, ['ReferenceCode', 'referenceCode'])
  if (referenceCode) {
    return {
      kind: 'request',
      referenceCode,
    }
  }

  // Keep the `FlexStatement` key: a response can hold several statements (one
  // per account, or per day with a daily breakdown), parsed as an array.
  const statement = asRecord(
    asRecord(parsed.FlexQueryResponse).FlexStatements ??
      (parsed.FlexStatement === undefined ? parsed : { FlexStatement: parsed.FlexStatement })
  )

  return {
    kind: 'statement',
    statement,
  }
}

export type IbkrFlexClientConfig = {
  token: string
  baseUrl?: string
  userAgent: string
  timeoutMs: number
  /** Total time spent waiting between GetStatement polls before giving up. */
  statementWaitMs?: number
  /** First pause between GetStatement polls; later pauses grow by 1.5x up to 30 s. */
  statementRetryDelayMs?: number
  /** Optional hard cap on GetStatement polls; the wait budget applies first by default. */
  statementMaxAttempts?: number
  /** Injectable for tests; must reject when `signal` aborts. */
  sleep?: Sleep
  /** Clock for the statement wait budget; injected by tests. */
  now?: () => number
  fetchImpl?: ExternalInvestmentFetch
  /** Transport retry policy for each Flex request (the GetStatement readiness loop is separate). */
  retry?: ProviderRetryPolicy
  /** Caller cancellation, e.g. the sync lease; aborts the in-flight request and stops retries. */
  signal?: AbortSignal
}

type IbkrFlexEndpoint = 'SendRequest' | 'GetStatement'

/**
 * Inclusive `fd`/`td` override of a query's saved period, both `yyyymmdd`.
 * IBKR accepts at most 365 days per request.
 */
export type IbkrFlexDateRange = { fromDate: string; toDate: string }

const IBKR_FLEX_DATE_PATTERN = /^\d{8}$/

const resolveIbkrEndpointPath = (baseUrl: string, endpoint: IbkrFlexEndpoint) => {
  const url = new URL(baseUrl)
  const normalizedPath = url.pathname.replace(/\/+$/, '')

  if (normalizedPath.endsWith(LEGACY_IBKR_FLEX_PATH)) {
    return `${normalizedPath}/FlexStatementService.${endpoint}`
  }

  if (normalizedPath.endsWith(CURRENT_IBKR_FLEX_PATH)) {
    return `${normalizedPath}/${endpoint}`
  }

  return `${normalizedPath === '/' ? '' : normalizedPath}${CURRENT_IBKR_FLEX_PATH}/${endpoint}`
}

const buildIbkrUrl = ({
  baseUrl,
  endpoint,
  params,
}: {
  baseUrl: string
  endpoint: IbkrFlexEndpoint
  params: Record<string, string>
}) => {
  const parsedBaseUrl = new URL(baseUrl)
  parsedBaseUrl.pathname = resolveIbkrEndpointPath(baseUrl, endpoint)
  parsedBaseUrl.search = ''
  parsedBaseUrl.hash = ''
  for (const [key, value] of Object.entries(params)) {
    parsedBaseUrl.searchParams.set(key, value)
  }
  return parsedBaseUrl
}

const toIbkrProviderError = (error: unknown) => {
  if (error instanceof ExternalInvestmentProviderError) {
    return error
  }
  if (error instanceof ProviderOperationError) {
    return new ExternalInvestmentProviderError({
      provider: 'ibkr',
      code: 'PROVIDER_TIMEOUT',
      message:
        error.kind === 'cancelled'
          ? 'IBKR Flex request was cancelled before completion.'
          : 'IBKR Flex request timed out.',
      retryable: error.kind !== 'cancelled',
    })
  }
  return new ExternalInvestmentProviderError({
    provider: 'ibkr',
    code: 'PROVIDER_SCHEMA_CHANGED',
    message: error instanceof Error ? error.message : String(error),
    retryable: true,
  })
}

/**
 * The error a GetStatement poll gives up with. A statement still being built
 * becomes a clear, retryable "not ready" outcome instead of a generic failure;
 * pacing, timeouts and other errors keep their own code.
 */
const toStatementWaitExhaustedError = (
  lastError: ExternalInvestmentProviderError,
  waitedMs: number
) => {
  if (
    lastError.code !== 'PROVIDER_STATEMENT_NOT_READY' &&
    lastError.code !== 'PROVIDER_PARTIAL_DATA'
  ) {
    return lastError
  }
  return new ExternalInvestmentProviderError({
    provider: 'ibkr',
    code: 'PROVIDER_STATEMENT_NOT_READY',
    message: `Relevé IBKR pas encore prêt : génération toujours en cours après ${Math.round(waitedMs / 1000)} s d’attente. Relancez la synchronisation plus tard.`,
    retryable: true,
  })
}

export const createIbkrFlexClient = ({
  token,
  baseUrl = DEFAULT_IBKR_FLEX_BASE_URL,
  userAgent,
  timeoutMs,
  statementWaitMs = DEFAULT_IBKR_FLEX_STATEMENT_WAIT_MS,
  statementRetryDelayMs = DEFAULT_IBKR_FLEX_STATEMENT_POLL_INTERVAL_MS,
  statementMaxAttempts = Number.POSITIVE_INFINITY,
  sleep = abortableSleep,
  now = Date.now,
  fetchImpl = fetch,
  retry,
  signal,
}: IbkrFlexClientConfig) => {
  if (!userAgent.trim()) {
    throw new ExternalInvestmentProviderError({
      provider: 'ibkr',
      code: 'PROVIDER_CREDENTIALS_INVALID',
      message: 'IBKR Flex User-Agent is required.',
    })
  }

  // Bodies are read as bytes so a statement can be archived exactly as served;
  // decoding matches Response.text() (UTF-8, leading BOM dropped).
  const utf8 = new TextDecoder()

  const fetchFlexBody = async (url: URL) =>
    runProviderOperationOrThrow({
      provider: 'ibkr',
      operation: 'flex.fetch',
      policy: { timeoutMs, ...(retry ? { retry } : {}) },
      ...(signal ? { signal } : {}),
      classify: error => ({
        retryable: error instanceof ExternalInvestmentProviderError ? error.retryable : true,
      }),
      run: async attemptSignal => {
        const response = await fetchImpl(url, {
          method: 'GET',
          headers: {
            Accept: 'application/xml,text/xml',
            'User-Agent': userAgent,
          },
          signal: attemptSignal,
        })
        if (!response.ok) {
          throw new ExternalInvestmentProviderError({
            provider: 'ibkr',
            code:
              response.status === 401 || response.status === 403
                ? 'PROVIDER_CREDENTIALS_INVALID'
                : 'PROVIDER_SCHEMA_CHANGED',
            message: `IBKR Flex endpoint failed with HTTP ${response.status}.`,
            retryable: response.status === 429 || response.status >= 500,
            statusCode: response.status,
          })
        }
        return new Uint8Array(await response.arrayBuffer())
      },
    }).catch((error: unknown) => {
      throw toIbkrProviderError(error)
    })

  /** Starts report generation; `range` overrides the query's saved period (`fd`/`td`). */
  const requestReport = async (queryId: string, range?: IbkrFlexDateRange) => {
    if (
      range &&
      !(
        IBKR_FLEX_DATE_PATTERN.test(range.fromDate) &&
        IBKR_FLEX_DATE_PATTERN.test(range.toDate) &&
        range.fromDate <= range.toDate
      )
    ) {
      throw new RangeError('IBKR Flex date range must be yyyymmdd dates with fromDate <= toDate.')
    }
    const body = await fetchFlexBody(
      buildIbkrUrl({
        baseUrl,
        endpoint: 'SendRequest',
        params: {
          t: token,
          q: queryId,
          v: '3',
          ...(range ? { fd: range.fromDate, td: range.toDate } : {}),
        },
      })
    )
    const parsed = parseIbkrFlexXml(utf8.decode(body))
    if (parsed.kind !== 'request') {
      throw new ExternalInvestmentProviderError({
        provider: 'ibkr',
        code: 'PROVIDER_SCHEMA_CHANGED',
        message: 'IBKR Flex SendRequest did not return a reference code.',
      })
    }
    return parsed.referenceCode
  }

  /** The parsed statement plus the exact response bytes, for raw archiving. */
  const waitBeforeNextPoll = async (ms: number) => {
    try {
      await sleep(ms, signal)
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        throw new ExternalInvestmentProviderError({
          provider: 'ibkr',
          code: 'PROVIDER_TIMEOUT',
          message: 'IBKR Flex request was cancelled before completion.',
        })
      }
      throw error
    }
  }

  const getStatementWithRaw = async (referenceCode: string) => {
    // The budget covers the pauses between polls and the time spent inside the requests
    // (including their inner transport retries), so slow answers cannot stretch the wait.
    let waitedMs = 0
    let nextDelayMs = statementRetryDelayMs
    // effect-policy: readiness-poll. Waits for IBKR to finish building the statement (1019 "not ready"
    // answers) within statementWaitMs; each request already goes through runProviderOperationOrThrow.
    for (let attempt = 1; ; attempt += 1) {
      const requestStartedAt = now()
      try {
        const body = await fetchFlexBody(
          buildIbkrUrl({
            baseUrl,
            endpoint: 'GetStatement',
            params: {
              t: token,
              q: referenceCode,
              v: '3',
            },
          })
        )
        const parsed = parseIbkrFlexXml(utf8.decode(body))
        if (parsed.kind !== 'statement') {
          throw new ExternalInvestmentProviderError({
            provider: 'ibkr',
            code: 'PROVIDER_STATEMENT_NOT_READY',
            message: 'IBKR Flex GetStatement returned another reference code.',
            retryable: true,
          })
        }
        return { statement: parsed.statement, body }
      } catch (error) {
        if (!(error instanceof ExternalInvestmentProviderError) || !error.retryable) {
          throw error
        }
        waitedMs += Math.max(0, now() - requestStartedAt)
        const pauseMs = Math.min(
          error.code === 'PROVIDER_RATE_LIMITED'
            ? Math.max(nextDelayMs, STATEMENT_RATE_LIMIT_PAUSE_MS)
            : nextDelayMs,
          statementWaitMs - waitedMs
        )
        if (attempt >= statementMaxAttempts || pauseMs <= 0) {
          throw toStatementWaitExhaustedError(error, waitedMs)
        }
        await waitBeforeNextPoll(pauseMs)
        waitedMs += pauseMs
        nextDelayMs = Math.min(
          Math.round(nextDelayMs * STATEMENT_POLL_BACKOFF_FACTOR),
          STATEMENT_POLL_MAX_INTERVAL_MS
        )
      }
    }
  }

  const getStatement = async (referenceCode: string) =>
    (await getStatementWithRaw(referenceCode)).statement

  return {
    requestReport,
    getStatement,
    getStatementWithRaw,
    async runQuery(queryId: string) {
      const referenceCode = await requestReport(queryId)
      return getStatement(referenceCode)
    },
  }
}
