import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createHttpClient, type FetchInit, type FetchLike } from '../http'
import {
  assertSecUserAgent,
  fetchSecFilings,
  normaliseCik,
  parseSecSubmissions,
  parseSecSubmissionsPage,
  secAcceptanceToInstant,
} from './sec-edgar'

// Real data.sec.gov payloads recorded on 2026-10-21, filing arrays truncated
// to a few entries to keep the fixtures small.
const fixture = (name: string) =>
  readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url), 'utf8')
const RECORDED = '2026-10-21T20:14:00.000Z'

describe('acceptance clock', () => {
  test('removes the doubled Eastern offset (checked against the SGML headers)', () => {
    // Form 4 0001140361-26-040127: header ACCEPTANCE-DATETIME 20261019183255 (EDT).
    expect(secAcceptanceToInstant('2026-10-20T02:32:55.000Z')).toBe('2026-10-19T22:32:55.000Z')
    // Form 4 0000320193-19-000040: header 20190305182919 (EST).
    expect(secAcceptanceToInstant('2019-03-06T04:29:19.000Z')).toBe('2019-03-05T23:29:19.000Z')
    // Form 4 0001045810-24-000331: header 20241213194955 (EST).
    expect(secAcceptanceToInstant('2024-12-14T05:49:55.000Z')).toBe('2024-12-14T00:49:55.000Z')
  })

  test('rejects anything but the documented format', () => {
    expect(() => secAcceptanceToInstant('2026-10-20 02:32:55')).toThrow()
  })
})

describe('parseSecSubmissions', () => {
  const submissions = parseSecSubmissions(fixture('sec-submissions-aapl-truncated.json'), RECORDED)

  test('entity and filings with corrected availableAt', () => {
    expect(submissions).toMatchObject({ cik: '0000320193', name: 'Apple Inc.', tickers: ['AAPL'] })
    expect(submissions.olderFiles).toEqual(['CIK0000320193-submissions-001.json'])
    expect(submissions.filings[0]).toEqual({
      cik: '0000320193',
      accessionNumber: '0001140361-26-040127',
      form: '4',
      filingDate: '2026-10-19',
      reportDate: '2026-10-15',
      primaryDocument: 'xslF345X06/form4.xml',
      items: '',
      isXbrl: false,
      availableAt: '2026-10-19T22:32:55.000Z',
      recordedAt: RECORDED,
      source: 'sec_edgar',
    })
    expect(submissions.filings[2]?.reportDate).toBeNull()
  })

  test('every acceptance falls within EDGAR hours (06:00–22:00 New York)', () => {
    for (const filing of submissions.filings) {
      const hour = Number(
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/New_York',
          hour: '2-digit',
          hourCycle: 'h23',
        }).format(Date.parse(filing.availableAt))
      )
      expect(hour).toBeGreaterThanOrEqual(6)
      expect(hour).toBeLessThan(22)
    }
  })

  test('older pages share the column layout', () => {
    const filings = parseSecSubmissionsPage(
      fixture('sec-submissions-aapl-page-001-truncated.json'),
      '320193',
      RECORDED
    )
    expect(filings).toHaveLength(2)
    expect(
      filings.every(filing => filing.cik === '0000320193' && filing.availableAt.endsWith('Z'))
    ).toBe(true)
  })

  test('misaligned columns are INVALID_PAYLOAD', () => {
    const payload = JSON.parse(fixture('sec-submissions-aapl-truncated.json'))
    payload.filings.recent.form.pop()
    expect(() => parseSecSubmissions(JSON.stringify(payload), RECORDED)).toThrow('INVALID_PAYLOAD')
  })
})

describe('User-Agent from configuration only', () => {
  test('refuses to call without SEC_EDGAR_USER_AGENT, before any request', async () => {
    let calls = 0
    const fetch: FetchLike = async () => {
      calls += 1
      return new Response('{}', { status: 200 })
    }
    const client = createHttpClient({ fetch, sleep: async () => {} })
    for (const userAgent of [undefined, null, '', '   ']) {
      const error = await fetchSecFilings(client, { cik: '320193', userAgent }).catch(
        caught => caught
      )
      expect(error.code).toBe('CONFIGURATION_MISSING')
    }
    expect(calls).toBe(0)
  })

  test('rejects header injection and sends the configured value verbatim', async () => {
    expect(() => assertSecUserAgent('Research\r\nX-Evil: 1')).toThrow('REFUSED')
    const calls: { url: string; init: FetchInit }[] = []
    const body = fixture('sec-submissions-aapl-truncated.json')
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return new Response(body, { status: 200 })
    }
    const client = createHttpClient({ fetch, sleep: async () => {} })
    const result = await fetchSecFilings(client, {
      cik: 320193,
      userAgent: 'Finance-OS research client',
    })
    expect(calls[0]?.url).toBe('https://data.sec.gov/submissions/CIK0000320193.json')
    expect(calls[0]?.init.headers['user-agent']).toBe('Finance-OS research client')
    expect(result.entity.name).toBe('Apple Inc.')
    expect(result.records).toHaveLength(4)
  })

  test('CIK normalisation', () => {
    expect(normaliseCik('320193')).toBe('0000320193')
    expect(normaliseCik('CIK0000320193')).toBe('0000320193')
    expect(() => normaliseCik('../x')).toThrow('REFUSED')
  })
})
