import {
  ProviderOperationError,
  runProviderOperationOrThrow,
} from '@finance-os/provider-runtime/policy'

type PrimitiveQueryValue = string | number | boolean

interface PowensRequestOptions {
  method?: 'GET' | 'POST'
  pathOrUrl: string
  accessToken?: string
  query?: Record<string, PrimitiveQueryValue | null | undefined>
  body?: unknown
}

export interface PowensClientConfig {
  baseUrl: string
  clientId: string
  clientSecret: string
  userAgent: string
  timeoutMs?: number
  maxRetries?: number
  /** Caller cancellation (request abort, job lease); stops retries and the in-flight request. */
  signal?: AbortSignal
}

export interface PowensTokenResponse {
  access_token: string
  expires_in?: number
  token_type?: string
  scope?: string
}

export interface PowensAccount {
  id: number | string
  id_connection?: number | string
  name?: string
  iban?: string | null
  currency?: string | { id?: string } | null
  type?: string | { id?: string; name?: string } | null
  disabled?: number | boolean
  [key: string]: unknown
}

export interface PowensTransaction {
  id?: number | string
  id_account?: number | string
  date?: string
  rdate?: string
  amount?: number | string
  value?: number | string
  gross_value?: number | string
  currency?: string | { id?: string } | null
  wording?: string
  raw?: string
  [key: string]: unknown
}

/**
 * One line of an investment account (`GET /users/me/accounts/{id}/investments`).
 * Amounts (`valuation`, `unitvalue`, `unitprice`, `diff`) are in the account
 * currency; `original_*` fields are in the line's own currency. `code` is an
 * ISIN when `code_type` is `ISIN`; Powens files account liquidity under the
 * code `XX-liquidity`.
 */
export interface PowensInvestment {
  id?: number | string
  id_account?: number | string
  label?: string | null
  code?: string | null
  code_type?: string | null
  quantity?: number | string | null
  unitprice?: number | string | null
  unitvalue?: number | string | null
  valuation?: number | string | null
  diff?: number | string | null
  portfolio_share?: number | string | null
  vdate?: string | null
  original_currency?: string | { id?: string } | null
  deleted?: string | null
  [key: string]: unknown
}

interface PowensInvestmentResponse {
  investments?: unknown
}

/**
 * Outcome of an investments read. Never thrown: one account whose investments
 * cannot be read must not fail the connection sync (the caller degrades it).
 */
export type PowensAccountInvestmentsResult =
  | { ok: true; investments: PowensInvestment[] }
  | {
      ok: false
      reason: 'http_error' | 'network_error' | 'invalid_payload'
      statusCode: number | null
    }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

interface PowensTransactionResponse {
  transactions?: PowensTransaction[]
  _links?: {
    next?: { href?: string } | string
  }
}

interface PowensConnectionListResponse {
  connections?: Array<{ id?: number | string | null }>
}

interface PowensAccountResponse {
  accounts?: PowensAccount[]
}

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_RETRIES = 2
const RETRY_BASE_DELAY_MS = 250
const RETRY_MAX_DELAY_MS = 2_000
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504])

const toUrl = (
  baseUrl: string,
  pathOrUrl: string,
  query?: Record<string, PrimitiveQueryValue | null | undefined>
) => {
  const hasProtocol = /^https?:\/\//i.test(pathOrUrl)
  const url = hasProtocol ? new URL(pathOrUrl) : new URL(pathOrUrl, withTrailingSlash(baseUrl))

  if (!query) {
    return url
  }

  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined) {
      continue
    }

    url.searchParams.set(key, String(value))
  }

  return url
}

const withTrailingSlash = (value: string) => {
  return value.endsWith('/') ? value : `${value}/`
}

const isRetryableError = (error: unknown) => {
  if (error instanceof PowensApiError) {
    return error.statusCode !== null && RETRYABLE_STATUS.has(error.statusCode)
  }

  return error instanceof Error
}

const toPowensApiError = (error: unknown, timeoutMs: number) => {
  if (error instanceof PowensApiError) {
    return error
  }
  if (error instanceof ProviderOperationError) {
    return new PowensApiError(
      error.kind === 'cancelled'
        ? 'Powens request cancelled'
        : `Powens request timed out after ${timeoutMs}ms`,
      null,
      null
    )
  }
  const message = error instanceof Error ? error.message : 'Unknown Powens network error'
  return new PowensApiError(message, null, null)
}

const readResponseBody = async (response: Response) => {
  const contentType = response.headers.get('content-type') ?? ''

  if (contentType.includes('application/json')) {
    return response.json()
  }

  return response.text()
}

const extractNextUrl = (response: PowensTransactionResponse): string | null => {
  const next = response._links?.next

  if (typeof next === 'string' && next.length > 0) {
    return next
  }

  if (next && typeof next === 'object' && typeof next.href === 'string' && next.href.length > 0) {
    return next.href
  }

  return null
}

export class PowensApiError extends Error {
  statusCode: number | null
  body: unknown

  constructor(message: string, statusCode: number | null, body: unknown) {
    super(message)
    this.name = 'PowensApiError'
    this.statusCode = statusCode
    this.body = body
  }
}

export const normalizePowensDomain = (domain: string) => {
  return domain.endsWith('.biapi.pro') ? domain : `${domain}.biapi.pro`
}

export const buildPowensWebviewUrl = (params: {
  webviewBaseUrl: string
  domain: string
  clientId: string
  redirectUri: string
}) => {
  const url = new URL(params.webviewBaseUrl)
  url.searchParams.set('domain', normalizePowensDomain(params.domain))
  url.searchParams.set('client_id', params.clientId)
  url.searchParams.set('redirect_uri', params.redirectUri)
  return url.toString()
}

export const createPowensClient = (config: PowensClientConfig) => {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES

  const requestJson = <TResponse>({
    method = 'GET',
    pathOrUrl,
    accessToken,
    query,
    body,
  }: PowensRequestOptions): Promise<TResponse> => {
    const url = toUrl(config.baseUrl, pathOrUrl, query)
    const operation = `${method} ${url.pathname}`

    return runProviderOperationOrThrow({
      provider: 'powens',
      operation,
      policy: {
        timeoutMs,
        retry: {
          maxAttempts: maxRetries + 1,
          baseDelayMs: RETRY_BASE_DELAY_MS,
          maxDelayMs: RETRY_MAX_DELAY_MS,
        },
      },
      ...(config.signal ? { signal: config.signal } : {}),
      classify: error => ({ retryable: isRetryableError(error) }),
      run: async signal => {
        const requestInit: RequestInit = {
          method,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': config.userAgent,
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          signal,
        }
        if (body !== undefined) {
          requestInit.body = JSON.stringify(body)
        }

        const response = await fetch(url, requestInit)
        if (!response.ok) {
          throw new PowensApiError(
            `Powens request failed with status ${response.status}`,
            response.status,
            await readResponseBody(response)
          )
        }
        return (await response.json()) as TResponse
      },
    }).catch((error: unknown) => {
      throw toPowensApiError(error, timeoutMs)
    })
  }

  const exchangeCodeForToken = async (code: string) => {
    // Powens auth endpoint documented as POST /auth/token/access.
    const response = await requestJson<PowensTokenResponse>({
      method: 'POST',
      pathOrUrl: '/auth/token/access',
      body: {
        grant_type: 'authorization_code',
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
      },
    })

    if (!response.access_token || response.access_token.length === 0) {
      throw new PowensApiError(
        'Powens token exchange returned an empty access token',
        null,
        response
      )
    }

    return response
  }

  /**
   * Every connection of the Powens user behind `accessToken`. One webview
   * session can add several banks, but its callback names only the last
   * connection: the others are found here.
   */
  const listUserConnectionIds = async (accessToken: string) => {
    const response = await requestJson<PowensConnectionListResponse>({
      pathOrUrl: '/users/me/connections',
      accessToken,
      query: {
        all: true,
      },
    })

    const ids = (Array.isArray(response.connections) ? response.connections : [])
      .map(connection => connection.id)
      .filter((id): id is number | string => id !== null && id !== undefined && id !== '')
      .map(id => String(id))
    return [...new Set(ids)]
  }

  const listConnectionAccounts = async (connectionId: string, accessToken: string) => {
    // Powens route alias for a connection account list.
    const response = await requestJson<PowensAccountResponse>({
      pathOrUrl: `/users/me/connections/${encodeURIComponent(connectionId)}/accounts`,
      accessToken,
      query: {
        all: true,
      },
    })

    return Array.isArray(response.accounts) ? response.accounts : []
  }

  const listAccountTransactions = async (params: {
    accountId: string
    accessToken: string
    minDate: string
    maxDate: string
    limit?: number
  }) => {
    const limit = params.limit ?? 1000
    const transactions: PowensTransaction[] = []
    let offset = 0
    let nextPageUrl: string | null = null

    for (let page = 0; page < 500; page += 1) {
      const request: PowensRequestOptions = {
        // Powens route alias for account transactions.
        pathOrUrl:
          nextPageUrl ?? `/users/me/accounts/${encodeURIComponent(params.accountId)}/transactions`,
        accessToken: params.accessToken,
      }

      if (nextPageUrl === null) {
        request.query = {
          min_date: params.minDate,
          max_date: params.maxDate,
          limit,
          offset,
        }
      }

      const response = await requestJson<PowensTransactionResponse>(request)

      const pageItems = Array.isArray(response.transactions) ? response.transactions : []
      transactions.push(...pageItems)

      const nextUrl = extractNextUrl(response)
      if (nextUrl) {
        nextPageUrl = nextUrl
        continue
      }

      if (pageItems.length < limit) {
        break
      }

      offset += pageItems.length
      nextPageUrl = null
    }

    return transactions
  }

  /**
   * Investment lines of one account (PEA, CTO, life insurance, PER). Fail-soft:
   * an HTTP, network or payload failure is returned, never thrown. Lines
   * Powens marks `deleted` are dropped.
   */
  const listAccountInvestments = async (
    accountId: string,
    accessToken: string
  ): Promise<PowensAccountInvestmentsResult> => {
    let response: PowensInvestmentResponse
    try {
      response = await requestJson<PowensInvestmentResponse>({
        pathOrUrl: `/users/me/accounts/${encodeURIComponent(accountId)}/investments`,
        accessToken,
      })
    } catch (error) {
      const statusCode = error instanceof PowensApiError ? error.statusCode : null
      return {
        ok: false,
        reason: statusCode === null ? 'network_error' : 'http_error',
        statusCode,
      }
    }
    if (!isRecord(response) || !Array.isArray(response.investments)) {
      return { ok: false, reason: 'invalid_payload', statusCode: null }
    }
    return {
      ok: true,
      investments: response.investments.filter(
        (investment): investment is PowensInvestment =>
          isRecord(investment) && (investment.deleted === null || investment.deleted === undefined)
      ),
    }
  }

  return {
    exchangeCodeForToken,
    listUserConnectionIds,
    listConnectionAccounts,
    listAccountTransactions,
    listAccountInvestments,
  }
}
