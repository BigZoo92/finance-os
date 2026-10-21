import type { IsoInstant } from '@finance-os/finance-engine/market'
import { MarketDataError } from '../errors'
import { type HttpClient, payloadText } from '../http'
import { toInstant, zoneOffsetMs } from '../time'
import type { FetchResult, FilingRecord } from '../types'

/**
 * SEC EDGAR submissions API (`data.sec.gov/submissions/CIK##########.json`):
 * the filing index of a registrant, the primary-source clock of the future
 * knowledge graph. Public domain US government data, free; the SEC fair
 * access policy requires a User-Agent declaring who is calling and caps
 * traffic at 10 requests per second.
 *
 * The User-Agent comes only from configuration (`SEC_EDGAR_USER_AGENT`): no
 * default exists, because a sensible default would have to embed someone's
 * contact address; without it nothing is sent.
 *
 * Acceptance clock. The JSON `acceptanceDateTime` is not a true UTC instant:
 * compared on 2026-10-21 with `<ACCEPTANCE-DATETIME>` of the filing's
 * `.hdr.sgml` header (Eastern local time, the clock EDGAR assigns filing
 * dates with), 11 filings of 3 registrants (CIK 320193, 789019, 1045810;
 * 2015–2026, Forms 4, 4/A, 144, 8-K, 10-K) were all exactly +4 h (EDT) or
 * +5 h (EST) later than the true instant: Eastern wall time was converted to
 * UTC twice. Read as UTC, several would fall outside EDGAR hours (06:00–22:00
 * ET) or contradict their filing date (an 8-K "accepted" after 17:30 yet
 * dated the same day). `availableAt` therefore removes one Eastern offset.
 */

export const SEC_SUBMISSIONS_URL = 'https://data.sec.gov/submissions'
export const SEC_USER_AGENT_ENV = 'SEC_EDGAR_USER_AGENT'
const SOURCE = 'sec_edgar' as const
const NEW_YORK = 'America/New_York'

export const assertSecUserAgent = (userAgent: string | null | undefined) => {
  const value = userAgent?.trim() ?? ''
  if (value === '') {
    throw new MarketDataError({
      source: SOURCE,
      code: 'CONFIGURATION_MISSING',
      label: 'user-agent',
      detail: `${SEC_USER_AGENT_ENV} is not set; EDGAR requires a declared User-Agent`,
    })
  }
  if (value.length > 200 || !/^[\x20-\x7E]+$/.test(value)) {
    throw new MarketDataError({
      source: SOURCE,
      code: 'REFUSED',
      label: 'user-agent',
      detail: `${SEC_USER_AGENT_ENV} must be printable ASCII of at most 200 characters`,
    })
  }
  return value
}

/** Corrects the doubled Eastern offset of the JSON `acceptanceDateTime` (see above). */
export const secAcceptanceToInstant = (value: string): IsoInstant => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value)) {
    throw new RangeError('unexpected acceptanceDateTime format')
  }
  const shifted = Date.parse(value)
  const offset = zoneOffsetMs(shifted, NEW_YORK)
  const candidate = shifted + offset
  // Near a DST switch the offset at the true instant decides (EDGAR is closed then anyway).
  const settled = zoneOffsetMs(candidate, NEW_YORK)
  return toInstant(settled === offset ? candidate : shifted + settled)
}

type SecFilingColumns = {
  accessionNumber?: string[]
  filingDate?: string[]
  reportDate?: string[]
  acceptanceDateTime?: string[]
  form?: string[]
  primaryDocument?: string[]
  items?: string[]
  isXBRL?: number[]
}

type SecSubmissionsPayload = {
  cik?: string
  name?: string
  tickers?: string[]
  filings?: { recent?: SecFilingColumns; files?: Array<{ name?: string }> }
}

const invalid = (label: string, detail: string) =>
  new MarketDataError({ source: SOURCE, code: 'INVALID_PAYLOAD', label, detail })

export const normaliseCik = (cik: string | number) => {
  const digits = String(cik).replace(/^CIK/i, '')
  if (!/^\d{1,10}$/.test(digits)) {
    throw new MarketDataError({
      source: SOURCE,
      code: 'REFUSED',
      label: 'cik',
      detail: 'a CIK has 1 to 10 digits',
    })
  }
  return digits.padStart(10, '0')
}

const parseColumns = (
  columns: SecFilingColumns,
  cik: string,
  recordedAt: IsoInstant,
  label: string
) => {
  const accession = columns.accessionNumber
  if (!Array.isArray(accession)) throw invalid(label, 'filings columns missing')
  const column = <K extends keyof SecFilingColumns>(key: K) => {
    const values = columns[key]
    if (!Array.isArray(values) || values.length !== accession.length) {
      throw invalid(label, `filings column ${key} missing or misaligned`)
    }
    return values as NonNullable<SecFilingColumns[K]>
  }
  const [filingDate, reportDate, acceptance, form, primaryDocument, items, isXbrl] = [
    column('filingDate'),
    column('reportDate'),
    column('acceptanceDateTime'),
    column('form'),
    column('primaryDocument'),
    column('items'),
    column('isXBRL'),
  ]
  return accession.map((accessionNumber, index): FilingRecord => {
    let availableAt: IsoInstant
    try {
      availableAt = secAcceptanceToInstant(acceptance[index] ?? '')
    } catch {
      throw invalid(label, 'unexpected acceptanceDateTime')
    }
    return {
      cik,
      accessionNumber,
      form: form[index] ?? '',
      filingDate: filingDate[index] ?? '',
      reportDate: reportDate[index] || null,
      primaryDocument: primaryDocument[index] || null,
      items: items[index] ?? '',
      isXbrl: isXbrl[index] === 1,
      availableAt,
      recordedAt,
      source: SOURCE,
    }
  })
}

export type SecSubmissions = {
  cik: string
  name: string
  tickers: string[]
  filings: FilingRecord[]
  /** Older filing pages (`CIK##########-submissions-001.json`), beyond the ~1000 recent ones. */
  olderFiles: string[]
}

export const parseSecSubmissions = (text: string, recordedAt: IsoInstant): SecSubmissions => {
  let payload: SecSubmissionsPayload
  try {
    payload = JSON.parse(text) as SecSubmissionsPayload
  } catch {
    throw invalid('submissions', 'not JSON')
  }
  if (!payload.cik || !payload.name || !payload.filings?.recent) {
    throw invalid('submissions', 'cik, name or filings missing')
  }
  const cik = normaliseCik(payload.cik)
  return {
    cik,
    name: payload.name,
    tickers: payload.tickers ?? [],
    filings: parseColumns(payload.filings.recent, cik, recordedAt, `CIK${cik}`),
    olderFiles: (payload.filings.files ?? [])
      .map(file => file.name ?? '')
      .filter(name => /^CIK\d{10}-submissions-\d{3}\.json$/.test(name)),
  }
}

/** An older page holds the same columns at its top level. */
export const parseSecSubmissionsPage = (text: string, cik: string, recordedAt: IsoInstant) => {
  let columns: SecFilingColumns
  try {
    columns = JSON.parse(text) as SecFilingColumns
  } catch {
    throw invalid(`CIK${cik}`, 'not JSON')
  }
  return parseColumns(columns, normaliseCik(cik), recordedAt, `CIK${cik}`)
}

export const fetchSecFilings = async (
  client: HttpClient,
  {
    cik,
    userAgent,
    includeOlder = false,
  }: { cik: string | number; userAgent: string | null | undefined; includeOlder?: boolean }
): Promise<
  FetchResult<FilingRecord> & { entity: Omit<SecSubmissions, 'filings' | 'olderFiles'> }
> => {
  // Refused before any request: no User-Agent, no call.
  const agent = assertSecUserAgent(userAgent)
  const padded = normaliseCik(cik)
  const headers = { 'user-agent': agent, accept: 'application/json' }
  const payload = await client.get({
    source: SOURCE,
    label: `CIK${padded}`,
    url: `${SEC_SUBMISSIONS_URL}/CIK${padded}.json`,
    headers,
  })
  const submissions = parseSecSubmissions(payloadText(payload), payload.receivedAt)
  const result = { records: [...submissions.filings], payloads: [payload] }
  if (includeOlder) {
    for (const file of submissions.olderFiles) {
      const page = await client.get({
        source: SOURCE,
        label: file.replace(/\.json$/, ''),
        url: `${SEC_SUBMISSIONS_URL}/${file}`,
        headers,
      })
      result.payloads.push(page)
      result.records.push(...parseSecSubmissionsPage(payloadText(page), padded, page.receivedAt))
    }
  }
  return {
    ...result,
    entity: { cik: submissions.cik, name: submissions.name, tickers: submissions.tickers },
  }
}
