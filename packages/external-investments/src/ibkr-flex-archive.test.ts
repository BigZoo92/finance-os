import { describe, expect, it } from 'bun:test'
import {
  archiveIbkrFlexStatements,
  IBKR_FLEX_REPORT_INTERVAL_MS,
  maskIbkrQueryId,
  splitIbkrFlexDateRange,
} from './ibkr-flex-archive'
import { createIbkrFlexClient, parseIbkrFlexXml } from './ibkr-flex-client'
import { createInMemoryRawArtifactSink, sha256Hex } from './raw-artifact-sink'
import type { ExternalInvestmentFetch } from './types'

const FLEX_TOKEN = 'flex-token-0123456789'
const QUERY_ID = '9182736'
const OTHER_QUERY_ID = '6543210'

const encoder = new TextEncoder()

/** BOM and non-ASCII on purpose: the archive must keep the bytes exactly as served. */
const statementBytes = (accountId: string, fromDate: string, toDate: string) =>
  encoder.encode(
    `﻿<?xml version="1.0" encoding="UTF-8"?>\n<FlexQueryResponse queryName="Archive" type="AF"><FlexStatements count="1"><FlexStatement accountId="${accountId}" fromDate="${fromDate}" toDate="${toDate}" period="CustomDateRange" whenGenerated="20261010;080000"><Trades><Trade description="Société Générale" /></Trades></FlexStatement></FlexStatements></FlexQueryResponse>`
  )

const flexError = (code: string, message: string) =>
  new Response(
    `<FlexStatementResponse><Status>Fail</Status><ErrorCode>${code}</ErrorCode><ErrorMessage>${message}</ErrorMessage></FlexStatementResponse>`
  )

type SendRequestHandler = (params: URLSearchParams) => Response | null

const createFlexMock = (onSendRequest: SendRequestHandler = () => null) => {
  const sendRequests: URLSearchParams[] = []
  const served = new Map<string, Uint8Array>()
  const fetchImpl: ExternalInvestmentFetch = async (input, init) => {
    expect(init?.method).toBe('GET')
    const url = new URL(String(input))
    if (url.pathname.endsWith('/SendRequest')) {
      sendRequests.push(url.searchParams)
      const override = onSendRequest(url.searchParams)
      if (override) return override
      const reference = `REF-${url.searchParams.get('q')}-${url.searchParams.get('fd') ?? 'saved'}`
      return new Response(
        `<FlexStatementResponse><Status>Success</Status><ReferenceCode>${reference}</ReferenceCode></FlexStatementResponse>`
      )
    }
    const reference = url.searchParams.get('q') ?? ''
    const [, , fromDate = 'saved'] = reference.split('-')
    const bytes = statementBytes('U1234567', fromDate, fromDate)
    served.set(reference, bytes)
    return new Response(bytes)
  }
  return { fetchImpl, sendRequests, served }
}

const createClient = (fetchImpl: ExternalInvestmentFetch) =>
  createIbkrFlexClient({
    token: FLEX_TOKEN,
    userAgent: 'finance-os-test/1.0',
    timeoutMs: 1000,
    statementMaxAttempts: 1,
    statementRetryDelayMs: 0,
    fetchImpl,
  })

const fakeClock = () => {
  let clock = Date.parse('2026-10-10T08:00:00.000Z')
  const sleeps: number[] = []
  return {
    sleeps,
    now: () => new Date(clock),
    sleep: async (ms: number) => {
      sleeps.push(ms)
      clock += ms
    },
  }
}

describe('splitIbkrFlexDateRange', () => {
  it('splits a long history into consecutive periods of at most 365 days', () => {
    expect(splitIbkrFlexDateRange('2023-01-01', '2024-12-31')).toEqual([
      { fromDate: '20230101', toDate: '20231231' },
      { fromDate: '20240101', toDate: '20241230' },
      { fromDate: '20241231', toDate: '20241231' },
    ])
    expect(splitIbkrFlexDateRange('2025-03-01', '2025-03-01')).toEqual([
      { fromDate: '20250301', toDate: '20250301' },
    ])
  })

  it('rejects invalid or reversed dates', () => {
    expect(() => splitIbkrFlexDateRange('2024-02-30', '2024-12-31')).toThrow(RangeError)
    expect(() => splitIbkrFlexDateRange('2024-12-31', '2024-01-01')).toThrow(RangeError)
    expect(() => splitIbkrFlexDateRange('20240101', '2024-12-31')).toThrow(RangeError)
  })
})

describe('archiveIbkrFlexStatements', () => {
  it('archives the exact XML of every period through fd/td overrides, paced and without secrets', async () => {
    const mock = createFlexMock()
    const sink = createInMemoryRawArtifactSink()
    const clock = fakeClock()

    const result = await archiveIbkrFlexStatements({
      client: createClient(mock.fetchImpl),
      sink,
      queryIds: [QUERY_ID],
      range: { from: '2023-01-01', to: '2024-12-31' },
      now: clock.now,
      sleep: clock.sleep,
    })

    expect(mock.sendRequests.map(params => [params.get('fd'), params.get('td')])).toEqual([
      ['20230101', '20231231'],
      ['20240101', '20241230'],
      ['20241231', '20241231'],
    ])
    expect(mock.sendRequests.every(params => params.get('v') === '3')).toBe(true)
    expect(clock.sleeps).toEqual([IBKR_FLEX_REPORT_INTERVAL_MS, IBKR_FLEX_REPORT_INTERVAL_MS])
    expect(result.complete).toBe(true)
    expect(result.entries).toHaveLength(3)

    for (const entry of result.entries) {
      const stored = sink.get(entry.sha256)
      const served = mock.served.get(`REF-${QUERY_ID}-${entry.requestedRange?.fromDate}`)
      if (!served) throw new Error('every archived entry must come from a served statement')
      expect(stored?.body).toEqual(served)
      expect(entry.sha256).toBe(sha256Hex(served))
      expect(entry.size).toBe(served.byteLength)
      expect(entry.accountIds).toEqual(['U1234567'])
      expect(entry.queryIdMasked).toBe('***736')
    }
    expect(sink.list()[0]).toMatchObject({
      provider: 'ibkr',
      kind: 'flex_statement',
      contentType: 'application/xml',
      metadata: {
        queryIdMasked: '***736',
        requestedFromDate: '20230101',
        requestedToDate: '20231231',
        accountIds: ['U1234567'],
        statements: [
          {
            accountId: 'U1234567',
            fromDate: '20230101',
            toDate: '20230101',
            period: 'CustomDateRange',
            whenGenerated: '20261010;080000',
          },
        ],
      },
    })
    const persisted = JSON.stringify([sink.list(), result])
    expect(persisted).not.toContain(FLEX_TOKEN)
    expect(persisted).not.toContain(QUERY_ID)
  })

  it('runs each query with its saved period when no range is given', async () => {
    const mock = createFlexMock()
    const result = await archiveIbkrFlexStatements({
      client: createClient(mock.fetchImpl),
      sink: createInMemoryRawArtifactSink(),
      queryIds: [QUERY_ID],
      ...fakeClock(),
    })

    expect(mock.sendRequests).toHaveLength(1)
    expect(mock.sendRequests[0]?.has('fd')).toBe(false)
    expect(mock.sendRequests[0]?.has('td')).toBe(false)
    expect(result.entries[0]?.requestedRange).toBeNull()
  })

  it('records a failed period and keeps archiving the others', async () => {
    const mock = createFlexMock(params =>
      params.get('fd') === '20240101' ? flexError('1003', 'Statement is not available.') : null
    )
    const result = await archiveIbkrFlexStatements({
      client: createClient(mock.fetchImpl),
      sink: createInMemoryRawArtifactSink(),
      queryIds: [QUERY_ID],
      range: { from: '2023-01-01', to: '2024-12-31' },
      ...fakeClock(),
    })

    expect(result.entries.map(entry => entry.requestedRange?.fromDate)).toEqual([
      '20230101',
      '20241231',
    ])
    expect(result.failures).toEqual([
      {
        queryIdMasked: '***736',
        requestedRange: { fromDate: '20240101', toDate: '20241230' },
        code: 'PROVIDER_SCHEMA_CHANGED',
        message: 'IBKR Flex error 1003: Statement is not available.',
      },
    ])
    expect(result.complete).toBe(false)
  })

  it('skips the remaining periods of a rejected query but still archives the next query', async () => {
    const mock = createFlexMock(params =>
      params.get('q') === QUERY_ID ? flexError('1014', 'Query is invalid.') : null
    )
    const result = await archiveIbkrFlexStatements({
      client: createClient(mock.fetchImpl),
      sink: createInMemoryRawArtifactSink(),
      queryIds: [QUERY_ID, OTHER_QUERY_ID],
      range: { from: '2023-01-01', to: '2024-06-30' },
      ...fakeClock(),
    })

    expect(mock.sendRequests.map(params => params.get('q'))).toEqual([
      QUERY_ID,
      OTHER_QUERY_ID,
      OTHER_QUERY_ID,
    ])
    expect(result.failures.map(failure => failure.code)).toEqual(['PROVIDER_CREDENTIALS_INVALID'])
    expect(result.entries.map(entry => entry.queryIdMasked)).toEqual(['***210', '***210'])
  })

  it('stores identical statements once', async () => {
    const bytes = statementBytes('U1234567', '20250101', '20251231')
    const fetchImpl: ExternalInvestmentFetch = async input =>
      String(input).includes('/SendRequest')
        ? new Response(
            '<FlexStatementResponse><Status>Success</Status><ReferenceCode>REF</ReferenceCode></FlexStatementResponse>'
          )
        : new Response(bytes)
    const sink = createInMemoryRawArtifactSink()

    const result = await archiveIbkrFlexStatements({
      client: createClient(fetchImpl),
      sink,
      queryIds: [QUERY_ID, OTHER_QUERY_ID],
      ...fakeClock(),
    })

    expect(result.entries).toHaveLength(2)
    expect(result.entries[0]?.sha256).toBe(result.entries[1]?.sha256 ?? '')
    expect(sink.list()).toHaveLength(1)
  })

  it('stops when cancelled', async () => {
    const controller = new AbortController()
    const mock = createFlexMock(() => {
      controller.abort()
      return null
    })
    const result = await archiveIbkrFlexStatements({
      client: createClient(mock.fetchImpl),
      sink: createInMemoryRawArtifactSink(),
      queryIds: [QUERY_ID],
      range: { from: '2023-01-01', to: '2024-12-31' },
      signal: controller.signal,
      ...fakeClock(),
    })

    expect(mock.sendRequests).toHaveLength(1)
    expect(result.cancelled).toBe(true)
    expect(result.complete).toBe(false)
  })
})

describe('IBKR Flex rate-limit and query id handling', () => {
  it('classifies error 1018 as a retryable rate limit, not invalid credentials', () => {
    let captured: unknown = null
    try {
      parseIbkrFlexXml(
        '<FlexStatementResponse><Status>Fail</Status><ErrorCode>1018</ErrorCode><ErrorMessage>Too many requests have been made from this token. Please try again shortly.</ErrorMessage></FlexStatementResponse>'
      )
    } catch (error) {
      captured = error
    }

    expect(captured).toMatchObject({ code: 'PROVIDER_RATE_LIMITED', retryable: true })
  })

  it('masks query ids down to their last three characters', () => {
    expect(maskIbkrQueryId('1234567')).toBe('***567')
    expect(maskIbkrQueryId('123')).toBe('***')
  })
})
