import type {
  FxObservation,
  IsoDate,
  IsoInstant,
  SeriesObservation,
} from '@finance-os/finance-engine/market'
import { looksLikeHtml, parseCsv } from '../csv'
import { MarketDataError } from '../errors'
import { type HttpClient, payloadText } from '../http'
import { firstOfMonthAfter, nextTargetBusinessDay, toInstant, zonedTimeToInstant } from '../time'
import type { FetchResult } from '../types'

/**
 * ECB Data Portal (SDMX REST, `data-api.ecb.europa.eu`): euro reference FX
 * rates, €STR, euro-area AAA yield curve, HICP. Free, no key, reuse allowed
 * with attribution (ECB statistics reuse policy). CSV with `detail=dataonly`
 * is requested: KEY, dimension columns, TIME_PERIOD, OBS_VALUE.
 *
 * Publication rules, checked on ecb.europa.eu on 2026-10-21 (all times are
 * Frankfurt local time, which the ECB writes "CET" all year round):
 * - EXR reference rates: "usually updated at around 16:00 CET every working
 *   day, except on TARGET closing days"; the concertation takes place
 *   "around 14:10 CET" (stats/policy_and_exchange_rates/
 *   euro_reference_exchange_rates). Observation dated D → D 16:00.
 * - €STR: "The ECB publishes the €STR at 08:00 CET on each TARGET2 business
 *   day", "based on transactions conducted and settled on the previous
 *   TARGET2 business day"; an error above 2 bp is corrected by one
 *   republication "on the same day at 09:00 CET. No changes will be made to
 *   the €STR after that time" (euro_short-term_rate/html/
 *   eurostr_overview.en.html). The portal dates the rate by its trade day
 *   (observed: on 2026-10-21 evening the last period was 2026-10-20) and
 *   serves the final value, so a period T is known with certainty at
 *   09:00 on the next TARGET business day.
 * - Yield curves: "updated every TARGET business day at noon (12:00 CET)"
 *   (euro_area_yield_curves/html/index.en.html) and "reflect the end-of-day
 *   market prices of the previous business day" (press release 10 July 2007,
 *   press/pr/date/2007/html/pr070710.en.html). Period T → next TARGET
 *   business day 12:00. The page warns an update "may be delayed … or
 *   postponed to the following TARGET business day".
 * - HICP: compiled by Eurostat (flash estimate at the end of the month,
 *   full release around mid-month after), redistributed by the ECB without
 *   a release timestamp. The ICP dataflow stopped at 2025-12; the series
 *   continues in the HICP dataflow (COICOP 2018, 2025 = 100). Only the latest
 *   revised value is served, so the release instant is an assumed lag: the
 *   end of the month after the reference month (later than every Eurostat
 *   full release, including January data published late February).
 *
 * None of these instants is observed: every series is `assumed_lag`.
 */

export const ECB_DATA_API = 'https://data-api.ecb.europa.eu/service/data'
const FRANKFURT = 'Europe/Berlin'
const SOURCE = 'ecb' as const

export type EcbPublicationRule =
  /** Period T known on the next TARGET business day at `localTime` (Frankfurt). */
  | { kind: 'next_target_day'; localTime: string }
  /** Monthly period known at 00:00 (Luxembourg) on the first day of month M+2. */
  | { kind: 'end_of_following_month' }

export type EcbSeriesDefinition = {
  seriesId: string
  flow: string
  key: string
  unit: 'percent' | 'percent_annual_change'
  description: string
  publication: EcbPublicationRule
}

const yieldCurveTenor = (tenor: string): EcbSeriesDefinition => ({
  seriesId: `ecb:YC_AAA_SPOT_${tenor}`,
  flow: 'YC',
  key: `B.U2.EUR.4F.G_N_A.SV_C_YM.SR_${tenor}`,
  unit: 'percent',
  description: `Euro area AAA central government bonds, Svensson spot rate, ${tenor} maturity`,
  publication: { kind: 'next_target_day', localTime: '12:00' },
})

export const ECB_SERIES: readonly EcbSeriesDefinition[] = [
  {
    seriesId: 'ecb:ESTR',
    flow: 'EST',
    key: 'B.EU000A2X2A25.WT',
    unit: 'percent',
    description: 'Euro short-term rate (€STR), volume-weighted trimmed mean, by trade date',
    publication: { kind: 'next_target_day', localTime: '09:00' },
  },
  ...['1Y', '2Y', '5Y', '10Y', '30Y'].map(yieldCurveTenor),
  {
    seriesId: 'ecb:HICP_EA_ANR',
    flow: 'HICP',
    key: 'M.U2.N.000000.4D0.ANR',
    unit: 'percent_annual_change',
    description: 'HICP euro area (changing composition), all items, annual rate of change',
    publication: { kind: 'end_of_following_month' },
  },
]

/** Currencies quoted against the euro for the research universe. */
export const ECB_FX_CURRENCIES = ['USD', 'GBP', 'CHF', 'JPY'] as const

type EcbRow = { key: string; period: string; value: number }

const invalid = (label: string, detail: string) =>
  new MarketDataError({ source: SOURCE, code: 'INVALID_PAYLOAD', label, detail })

/**
 * Rows of an ECB `csvdata` payload. Empty and `NaN` observations (gaps the
 * ECB leaves in some series, such as 1991 HICP) are skipped.
 */
export const parseEcbCsv = (text: string, label = 'csv'): EcbRow[] => {
  if (looksLikeHtml(text)) throw invalid(label, 'HTML page instead of CSV')
  const [header, ...rows] = parseCsv(text)
  const keyIndex = header?.indexOf('KEY') ?? -1
  const periodIndex = header?.indexOf('TIME_PERIOD') ?? -1
  const valueIndex = header?.indexOf('OBS_VALUE') ?? -1
  if (keyIndex < 0 || periodIndex < 0 || valueIndex < 0) {
    throw invalid(label, 'KEY, TIME_PERIOD or OBS_VALUE column missing')
  }
  const result: EcbRow[] = []
  for (const row of rows) {
    const raw = row[valueIndex]?.trim() ?? ''
    const value = Number(raw)
    if (raw === '' || raw === 'NaN' || !Number.isFinite(value)) continue
    const key = row[keyIndex] ?? ''
    const period = row[periodIndex] ?? ''
    if (!/^\d{4}-\d{2}(-\d{2})?$/.test(period))
      throw invalid(label, 'unexpected TIME_PERIOD format')
    result.push({ key, period, value })
  }
  return result
}

/** EXR dated D is public at 16:00 Frankfurt time on D. */
export const ecbFxAvailableAt = (date: IsoDate): IsoInstant =>
  toInstant(zonedTimeToInstant(date, '16:00', FRANKFURT))

export const ecbSeriesAvailableAt = (rule: EcbPublicationRule, period: IsoDate): IsoInstant => {
  switch (rule.kind) {
    case 'next_target_day':
      return toInstant(zonedTimeToInstant(nextTargetBusinessDay(period), rule.localTime, FRANKFURT))
    case 'end_of_following_month':
      return toInstant(
        zonedTimeToInstant(firstOfMonthAfter(period, 2), '00:00', 'Europe/Luxembourg')
      )
  }
}

/**
 * `EXR.D.USD.EUR.SP00.A` (US dollars per euro) → `{ base: 'EUR', quote:
 * 'USD' }`: the rate is units of quote per unit of base, as published.
 */
export const parseEcbFx = (text: string, recordedAt: IsoInstant, label = 'EXR'): FxObservation[] =>
  parseEcbCsv(text, label).map(row => {
    const parts = row.key.split('.')
    const quote = parts[2]
    const base = parts[3]
    if (parts[0] !== 'EXR' || !quote || !base || !/^\d{4}-\d{2}-\d{2}$/.test(row.period)) {
      throw invalid(label, 'not a daily EXR series')
    }
    return {
      base,
      quote,
      date: row.period,
      rate: row.value,
      availableAt: ecbFxAvailableAt(row.period),
      recordedAt,
      source: SOURCE,
    }
  })

/** Rows whose key is not one of `series` are rejected: the request named them all. */
export const parseEcbSeries = (
  text: string,
  series: readonly EcbSeriesDefinition[],
  recordedAt: IsoInstant,
  label = 'series'
): SeriesObservation[] => {
  const byKey = new Map(
    series.map(definition => [`${definition.flow}.${definition.key}`, definition])
  )
  return parseEcbCsv(text, label).map(row => {
    const definition = byKey.get(row.key)
    if (!definition) throw invalid(label, 'unrequested series in payload')
    const period = row.period.length === 7 ? `${row.period}-01` : row.period
    return {
      seriesId: definition.seriesId,
      period,
      value: row.value,
      availableAt: ecbSeriesAvailableAt(definition.publication, period),
      recordedAt,
      source: SOURCE,
      vintageQuality: 'assumed_lag',
    }
  })
}

const SDMX_KEY = /^[A-Za-z0-9_.+]+$/

export const ecbDataUrl = (flow: string, key: string, startPeriod?: string) => {
  if (!/^[A-Z0-9_]+$/.test(flow) || !SDMX_KEY.test(key)) {
    throw new MarketDataError({
      source: SOURCE,
      code: 'REFUSED',
      label: 'url',
      detail: 'invalid SDMX flow or key',
    })
  }
  const query = new URLSearchParams({ format: 'csvdata', detail: 'dataonly' })
  if (startPeriod) query.set('startPeriod', startPeriod)
  return `${ECB_DATA_API}/${flow}/${key}?${query.toString()}`
}

export const fetchEcbFx = async (
  client: HttpClient,
  {
    currencies = ECB_FX_CURRENCIES,
    startPeriod,
  }: { currencies?: readonly string[]; startPeriod?: string } = {}
): Promise<FetchResult<FxObservation>> => {
  const label = `EXR ${currencies.join('+')}`
  const payload = await client.get({
    source: SOURCE,
    label,
    url: ecbDataUrl('EXR', `D.${currencies.join('+')}.EUR.SP00.A`, startPeriod),
  })
  return {
    records: parseEcbFx(payloadText(payload), payload.receivedAt, label),
    payloads: [payload],
  }
}

/** One request per dataflow (tenors of the yield curve are OR-ed in one key). */
export const fetchEcbSeries = async (
  client: HttpClient,
  {
    series = ECB_SERIES,
    startPeriod,
  }: { series?: readonly EcbSeriesDefinition[]; startPeriod?: string } = {}
): Promise<FetchResult<SeriesObservation>> => {
  const result: FetchResult<SeriesObservation> = { records: [], payloads: [] }
  const flows = new Map<string, EcbSeriesDefinition[]>()
  for (const definition of series) {
    flows.set(definition.flow, [...(flows.get(definition.flow) ?? []), definition])
  }
  for (const [flow, definitions] of flows) {
    const key = combineKeys(definitions.map(definition => definition.key))
    const payload = await client.get({
      source: SOURCE,
      label: flow,
      url: ecbDataUrl(flow, key, startPeriod),
    })
    result.payloads.push(payload)
    result.records.push(
      ...parseEcbSeries(payloadText(payload), definitions, payload.receivedAt, flow)
    )
  }
  return result
}

/**
 * SDMX keys of one flow differing in a single dimension are OR-ed with `+`
 * (`…SR_1Y+SR_2Y`); keys differing in several dimensions cannot be.
 */
export const combineKeys = (keys: readonly string[]) => {
  const split = keys.map(key => key.split('.'))
  const first = split[0]
  if (!first) throw new RangeError('no key')
  const varying = first
    .map((_, index) => new Set(split.map(parts => parts[index])).size > 1)
    .flatMap((differs, index) => (differs ? [index] : []))
  if (varying.length > 1 || split.some(parts => parts.length !== first.length)) {
    throw new RangeError('SDMX keys differ in more than one dimension')
  }
  return first
    .map((part, index) =>
      varying.includes(index) ? [...new Set(split.map(parts => parts[index]))].join('+') : part
    )
    .join('.')
}
