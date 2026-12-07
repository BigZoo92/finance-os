import { describe, expect, it } from 'bun:test'
import { ExternalInvestmentProviderError } from './errors'
import {
  createIbkrFlexClient,
  DEFAULT_IBKR_FLEX_STATEMENT_WAIT_MS,
  parseIbkrFlexXml,
} from './ibkr-flex-client'
import type { Sleep } from './request-pacer'
import type { ExternalInvestmentFetch } from './types'

const REFERENCE =
  '<FlexStatementResponse><Status>Success</Status><ReferenceCode>REF123</ReferenceCode></FlexStatementResponse>'
const IN_PROGRESS =
  '<FlexStatementResponse><Status>Warn</Status><ErrorCode>1019</ErrorCode><ErrorMessage>Statement generation in progress. Please try again shortly.</ErrorMessage></FlexStatementResponse>'
const RATE_LIMITED =
  '<FlexStatementResponse><Status>Fail</Status><ErrorCode>1018</ErrorCode><ErrorMessage>Too many requests have been made from this token. Please try again shortly.</ErrorMessage></FlexStatementResponse>'
const INVALID_TOKEN =
  '<FlexStatementResponse><Status>Fail</Status><ErrorCode>1012</ErrorCode><ErrorMessage>Token has expired.</ErrorMessage></FlexStatementResponse>'
const STATEMENT =
  '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U123" /></FlexStatements></FlexQueryResponse>'

/** Serves SendRequest, then the GetStatement bodies in order (the last one repeats). */
const flexServer = (statementBodies: string[]) => {
  const urls: string[] = []
  let getStatementCalls = 0
  const fetchImpl: ExternalInvestmentFetch = async input => {
    const url = String(input)
    urls.push(url)
    if (url.includes('/SendRequest')) return new Response(REFERENCE)
    const body =
      statementBodies[Math.min(getStatementCalls, statementBodies.length - 1)] ?? STATEMENT
    getStatementCalls += 1
    return new Response(body)
  }
  return { fetchImpl, urls, getStatementCalls: () => getStatementCalls }
}

/** Records every pause instead of waiting, so no test sleeps for real. */
const recordingSleep = () => {
  const pauses: number[] = []
  const sleep: Sleep = async (ms, signal) => {
    if (signal?.aborted) {
      throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
    }
    pauses.push(ms)
  }
  return { pauses, sleep }
}

const createClient = (
  fetchImpl: ExternalInvestmentFetch,
  sleep: Sleep,
  extra: Partial<Parameters<typeof createIbkrFlexClient>[0]> = {}
) =>
  createIbkrFlexClient({
    token: 'flex-token',
    userAgent: 'finance-os-test/1.0',
    timeoutMs: 1000,
    retry: { maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0 },
    fetchImpl,
    sleep,
    // A frozen clock: the fake server answers instantly, so only pauses consume the budget.
    now: () => 0,
    ...extra,
  })

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

describe('IBKR Flex GetStatement wait', () => {
  it('classifies 1019 as a retryable "statement not ready" answer', () => {
    expect(() => parseIbkrFlexXml(IN_PROGRESS)).toThrow(ExternalInvestmentProviderError)
    try {
      parseIbkrFlexXml(IN_PROGRESS)
    } catch (error) {
      expect(error).toMatchObject({ code: 'PROVIDER_STATEMENT_NOT_READY', retryable: true })
    }
  })

  it('keeps polling with a gentle backoff until the statement is ready', async () => {
    const server = flexServer([IN_PROGRESS, IN_PROGRESS, IN_PROGRESS, IN_PROGRESS, STATEMENT])
    const { pauses, sleep } = recordingSleep()

    const statement = await createClient(server.fetchImpl, sleep).runQuery('800969')

    expect(statement).toEqual({ FlexStatement: { accountId: 'U123' } })
    expect(server.getStatementCalls()).toBe(5)
    expect(pauses).toEqual([5000, 7500, 11_250, 16_875])
  })

  it('gives up after the total wait budget with a clear retryable reason', async () => {
    const server = flexServer([IN_PROGRESS])
    const { pauses, sleep } = recordingSleep()

    const failure = await createClient(server.fetchImpl, sleep)
      .runQuery('800969')
      .then(
        () => null,
        (error: unknown) => error
      )

    expect(failure).toBeInstanceOf(ExternalInvestmentProviderError)
    expect(failure).toMatchObject({ code: 'PROVIDER_STATEMENT_NOT_READY', retryable: true })
    expect((failure as Error).message).toContain('Relevé IBKR pas encore prêt')
    expect((failure as Error).message).not.toContain('flex-token')
    // The whole default budget (about 2.5 min) is used, never more.
    expect(sum(pauses)).toBe(DEFAULT_IBKR_FLEX_STATEMENT_WAIT_MS)
    // Pauses grow, then stay capped at 30 s: about ten polls, under the ten-per-minute pacing.
    expect(Math.max(...pauses)).toBeLessThanOrEqual(30_000)
    expect(pauses.slice(0, 3)).toEqual([5000, 7500, 11_250])
    expect(server.getStatementCalls()).toBe(pauses.length + 1)
    expect(server.getStatementCalls()).toBeLessThanOrEqual(11)
  })

  it('honors a configured wait budget and first poll interval', async () => {
    const server = flexServer([IN_PROGRESS])
    const { pauses, sleep } = recordingSleep()

    await createClient(server.fetchImpl, sleep, {
      statementWaitMs: 20_000,
      statementRetryDelayMs: 2000,
    })
      .runQuery('800969')
      .catch(() => null)

    expect(pauses).toEqual([2000, 3000, 4500, 6750, 3750])
    expect(sum(pauses)).toBe(20_000)
  })

  it('backs off at least 30 s after a 1018 pacing answer, then reads the statement', async () => {
    const server = flexServer([RATE_LIMITED, STATEMENT])
    const { pauses, sleep } = recordingSleep()

    const statement = await createClient(server.fetchImpl, sleep).runQuery('800969')

    expect(statement).toEqual({ FlexStatement: { accountId: 'U123' } })
    expect(pauses).toEqual([30_000])
  })

  it('keeps the rate-limit code when pacing outlasts the budget', async () => {
    const server = flexServer([RATE_LIMITED])
    const { sleep } = recordingSleep()

    await expect(
      createClient(server.fetchImpl, sleep, { statementWaitMs: 60_000 }).runQuery('800969')
    ).rejects.toMatchObject({ code: 'PROVIDER_RATE_LIMITED', retryable: true })
  })

  it('does not wait on a non-retryable answer', async () => {
    const server = flexServer([INVALID_TOKEN])
    const { pauses, sleep } = recordingSleep()

    await expect(createClient(server.fetchImpl, sleep).runQuery('800969')).rejects.toMatchObject({
      code: 'PROVIDER_CREDENTIALS_INVALID',
    })
    expect(pauses).toEqual([])
  })

  it('stops waiting as soon as the sync lease is cancelled', async () => {
    const server = flexServer([IN_PROGRESS])
    const controller = new AbortController()
    let polls = 0
    const sleep: Sleep = async (_ms, signal) => {
      polls += 1
      if (polls === 2) controller.abort()
      if (signal?.aborted) {
        throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
      }
    }

    await expect(
      createClient(server.fetchImpl, sleep, { signal: controller.signal }).runQuery('800969')
    ).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT', retryable: false })
    expect(server.getStatementCalls()).toBe(2)
  })

  it('still honors an explicit attempt cap', async () => {
    const server = flexServer([IN_PROGRESS])
    const { pauses, sleep } = recordingSleep()

    await expect(
      createClient(server.fetchImpl, sleep, { statementMaxAttempts: 2 }).runQuery('800969')
    ).rejects.toMatchObject({ code: 'PROVIDER_STATEMENT_NOT_READY' })
    expect(server.getStatementCalls()).toBe(2)
    expect(pauses).toEqual([5000])
  })
})

describe('statement wait budget (wall clock)', () => {
  // Regression: the budget only summed the pauses, so slow GetStatement calls (and their
  // inner transport retries) let the wait run far past statementWaitMs.
  it('counts the time spent in requests, not only the pauses', async () => {
    let clock = 0
    const fetchImpl: ExternalInvestmentFetch = async input => {
      if (String(input).includes('/SendRequest')) return new Response(REFERENCE)
      clock += 400
      return new Response(IN_PROGRESS)
    }
    const sleep: Sleep = async ms => {
      clock += ms
    }
    const client = createClient(fetchImpl, sleep, {
      statementWaitMs: 1000,
      statementRetryDelayMs: 100,
      now: () => clock,
    })

    const error = await client.getStatement('REF123').catch(caught => caught)

    expect(error).toBeInstanceOf(ExternalInvestmentProviderError)
    // At most one request may still be in flight when the budget runs out.
    expect(clock).toBeLessThanOrEqual(1000 + 400)
  })
})
