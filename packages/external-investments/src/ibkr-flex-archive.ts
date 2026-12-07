import type { ProviderRetryPolicy } from '@finance-os/provider-runtime/policy'
import { toExternalInvestmentErrorCode, toSafeExternalInvestmentErrorMessage } from './errors'
import type { createIbkrFlexClient, IbkrFlexDateRange } from './ibkr-flex-client'
import type { RawArtifactRef, RawArtifactSink } from './raw-artifact-sink'
import { abortableSleep, createRequestPacer, isAbortError, type Sleep } from './request-pacer'
import type { ExternalInvestmentErrorCode } from './types'

/**
 * IBKR Flex raw archive: the full XML of every statement, byte for byte, goes
 * to a content-addressed {@link RawArtifactSink}, so statements stay
 * replayable instead of surviving only as a normalized digest.
 *
 * One Flex request covers at most 365 days. To archive a longer history,
 * pass `range`: it is split into consecutive periods of at most 365 days,
 * each requested with the documented From/To Date override (`fd`/`td`,
 * yyyymmdd) of the query's saved period. Without `range`, each query runs
 * with the period saved in Client Portal. Owners who prefer not to rely on
 * overrides can instead save one Activity Flex query per calendar year
 * (Custom Date Range) and archive each query id; both paths produce the same
 * raw statements.
 *
 * Read-only: only the Flex Web Service SendRequest and GetStatement GETs.
 */

export type IbkrFlexArchiveClient = Pick<
  ReturnType<typeof createIbkrFlexClient>,
  'requestReport' | 'getStatementWithRaw'
>

/** Transient HTTP failures (429, 5xx, timeouts) retried after about 10 s, 20 s. */
export const IBKR_FLEX_ARCHIVE_RETRY_POLICY: ProviderRetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 10_000,
  maxDelayMs: 60_000,
}

/** "From Date / To Date Override ... up to 365 days" (IBKR Flex Web Service guide). */
export const IBKR_FLEX_MAX_RANGE_DAYS = 365

/**
 * SendRequest allows 1 request per second and 10 per minute per token, and
 * every report also polls GetStatement: reports start 30 s apart.
 */
export const IBKR_FLEX_REPORT_INTERVAL_MS = 30_000

export type IbkrFlexStatementSummary = {
  accountId: string | null
  fromDate: string | null
  toDate: string | null
  period: string | null
  whenGenerated: string | null
}

export type IbkrFlexArchiveEntry = RawArtifactRef & {
  queryIdMasked: string
  requestedRange: IbkrFlexDateRange | null
  accountIds: string[]
  statements: IbkrFlexStatementSummary[]
}

export type IbkrFlexArchiveFailure = {
  queryIdMasked: string
  requestedRange: IbkrFlexDateRange | null
  code: ExternalInvestmentErrorCode
  message: string
}

export type IbkrFlexArchiveResult = {
  schemaVersion: 'finance-os.ibkr-flex-archive.v1'
  generatedAt: string
  /** True when every requested report was archived. */
  complete: boolean
  cancelled: boolean
  entries: IbkrFlexArchiveEntry[]
  failures: IbkrFlexArchiveFailure[]
}

export type IbkrFlexArchiveProgressEvent =
  | { type: 'report_started'; queryIdMasked: string; requestedRange: IbkrFlexDateRange | null }
  | { type: 'report_archived'; entry: IbkrFlexArchiveEntry }
  | { type: 'report_failed'; failure: IbkrFlexArchiveFailure }

export type IbkrFlexArchiveOptions = {
  /** Flex client, ideally configured with IBKR_FLEX_ARCHIVE_RETRY_POLICY. */
  client: IbkrFlexArchiveClient
  sink: RawArtifactSink
  queryIds: readonly string[]
  /** Inclusive `YYYY-MM-DD` coverage, split into periods of at most 365 days. */
  range?: { from: string; to: string }
  now?: () => Date
  sleep?: Sleep
  signal?: AbortSignal
  onProgress?: (event: IbkrFlexArchiveProgressEvent) => void
}

const DAY_MS = 86_400_000
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
/** Flex URLs carry the token as `t` and the query id or reference code as `q`. */
const FLEX_URL_SECRET_PARAMS = /([?&](?:t|q)=)[^&\s]+/g

const safeFailureMessage = (error: unknown) =>
  toSafeExternalInvestmentErrorMessage(error)
    .replace(FLEX_URL_SECRET_PARAMS, '$1[REDACTED]')
    .slice(0, 300)

/** Query ids are credentials-adjacent: logs and metadata only keep the last three characters. */
export const maskIbkrQueryId = (queryId: string) =>
  queryId.length > 4 ? `***${queryId.slice(-3)}` : '***'

const parseIsoDate = (text: string) => {
  const match = ISO_DATE_PATTERN.exec(text)
  if (!match) return null
  const [, year = '', month = '', day = ''] = match
  const epochMs = Date.UTC(Number(year), Number(month) - 1, Number(day))
  return new Date(epochMs).toISOString().slice(0, 10) === text ? epochMs : null
}

const toFlexDate = (epochMs: number) =>
  new Date(epochMs).toISOString().slice(0, 10).replaceAll('-', '')

/** Consecutive inclusive `fd`/`td` periods of at most 365 days covering [from, to]. */
export const splitIbkrFlexDateRange = (from: string, to: string): IbkrFlexDateRange[] => {
  const fromMs = parseIsoDate(from)
  const toMs = parseIsoDate(to)
  if (fromMs === null || toMs === null || fromMs > toMs) {
    throw new RangeError('IBKR Flex archive range must be valid YYYY-MM-DD dates with from <= to.')
  }
  const ranges: IbkrFlexDateRange[] = []
  for (let start = fromMs; start <= toMs; start += IBKR_FLEX_MAX_RANGE_DAYS * DAY_MS) {
    const end = Math.min(start + (IBKR_FLEX_MAX_RANGE_DAYS - 1) * DAY_MS, toMs)
    ranges.push({ fromDate: toFlexDate(start), toDate: toFlexDate(end) })
  }
  return ranges
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const attribute = (record: Record<string, unknown>, key: string) => {
  const value = record[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Account and period attributes of each `<FlexStatement>`, for the archive manifest. */
export const summarizeFlexStatements = (
  statement: Record<string, unknown>
): IbkrFlexStatementSummary[] => {
  const nested = statement.FlexStatement
  const nodes =
    nested === undefined
      ? attribute(statement, 'accountId') === null
        ? []
        : [statement]
      : Array.isArray(nested)
        ? nested
        : [nested]
  return nodes.map(node => {
    const record = asRecord(node)
    return {
      accountId: attribute(record, 'accountId'),
      fromDate: attribute(record, 'fromDate'),
      toDate: attribute(record, 'toDate'),
      period: attribute(record, 'period'),
      whenGenerated: attribute(record, 'whenGenerated'),
    }
  })
}

export const archiveIbkrFlexStatements = async ({
  client,
  sink,
  queryIds,
  range,
  now = () => new Date(),
  sleep = abortableSleep,
  signal,
  onProgress,
}: IbkrFlexArchiveOptions): Promise<IbkrFlexArchiveResult> => {
  const generatedAt = now().toISOString()
  const requestedRanges: Array<IbkrFlexDateRange | null> = range
    ? splitIbkrFlexDateRange(range.from, range.to)
    : [null]
  const pace = createRequestPacer({ now: () => now().getTime(), sleep })
  const entries: IbkrFlexArchiveEntry[] = []
  const failures: IbkrFlexArchiveFailure[] = []
  let cancelled = false

  const archiveReport = async (
    queryId: string,
    queryIdMasked: string,
    requestedRange: IbkrFlexDateRange | null
  ) => {
    await pace('ibkr-flex-report', IBKR_FLEX_REPORT_INTERVAL_MS, signal)
    const referenceCode = await client.requestReport(queryId, requestedRange ?? undefined)
    const { body, statement } = await client.getStatementWithRaw(referenceCode)
    const statements = summarizeFlexStatements(statement)
    const accountIds = [
      ...new Set(statements.flatMap(summary => (summary.accountId ? [summary.accountId] : []))),
    ].sort()
    const ref = await sink.put({
      provider: 'ibkr',
      kind: 'flex_statement',
      contentType: 'application/xml',
      body,
      retrievedAt: now(),
      metadata: {
        queryIdMasked,
        requestedFromDate: requestedRange?.fromDate ?? null,
        requestedToDate: requestedRange?.toDate ?? null,
        accountIds,
        statements,
      },
    })
    const entry: IbkrFlexArchiveEntry = {
      ...ref,
      queryIdMasked,
      requestedRange,
      accountIds,
      statements,
    }
    entries.push(entry)
    onProgress?.({ type: 'report_archived', entry })
  }

  /** Archives every period of one query; returns false once the run is cancelled. */
  const archiveQuery = async (queryId: string) => {
    const queryIdMasked = maskIbkrQueryId(queryId)
    for (const requestedRange of requestedRanges) {
      if (signal?.aborted) return false
      onProgress?.({ type: 'report_started', queryIdMasked, requestedRange })
      try {
        await archiveReport(queryId, queryIdMasked, requestedRange)
      } catch (error) {
        if (signal?.aborted || isAbortError(error)) return false
        const failure: IbkrFlexArchiveFailure = {
          queryIdMasked,
          requestedRange,
          code: toExternalInvestmentErrorCode(error),
          message: safeFailureMessage(error),
        }
        failures.push(failure)
        onProgress?.({ type: 'report_failed', failure })
        if (failure.code === 'PROVIDER_CREDENTIALS_INVALID') {
          // Token or query rejected: the remaining periods of this query would fail the same way.
          return true
        }
      }
    }
    return true
  }

  for (const queryId of queryIds) {
    if (!(await archiveQuery(queryId))) {
      cancelled = true
      break
    }
  }

  return {
    schemaVersion: 'finance-os.ibkr-flex-archive.v1',
    generatedAt,
    complete: !cancelled && failures.length === 0,
    cancelled,
    entries,
    failures,
  }
}
