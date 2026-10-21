import { createHash } from 'node:crypto'
import type {
  CorporateEvent,
  DailyBar,
  IsoDate,
  IsoInstant,
  PriceBasis,
} from '@finance-os/finance-engine/market'
import { barAvailableAt, type MarketDataCalendar, SESSION_CLOSE } from './calendars'
import { looksLikeHtml, parseCsv } from './csv'
import { sha256Hex } from './http'
import { dividendAvailableAt } from './providers/eodhd'
import { addDays, addWeekdays, parseIsoDate, toInstant, zonedTimeToInstant } from './time'

/**
 * Manual import of daily bars or dividends from a CSV the owner downloaded
 * (issuer NAV history, broker export). Nothing is fetched: the owner brings
 * the file under the terms of its own source, which is how prices of a
 * provider that forbids automated collection may still enter the store.
 *
 * The import is strict and all-or-nothing: every mapped column must exist
 * once, every row must parse (declared delimiter, decimal mark and date
 * format; no thousands separators, no currency signs), prices must be
 * positive and OHLC consistent, dates unique and already public at import
 * time. Any issue rejects the whole file with row numbers.
 *
 * It is idempotent: the output is a pure function of the file bytes, the
 * descriptor and `recordedAt`; `importId` hashes the first two, so a file
 * already imported is recognised, and {@link planBarMerge} /
 * {@link planEventMerge} turn a re-import into "unchanged" rows. Every record
 * carries `source: manual_csv:<importId prefix>`, which links it to its
 * {@link ImportProvenance}.
 */

export type ManualCsvFormat = {
  delimiter: ',' | ';' | '\t'
  decimal: '.' | ','
  dateFormat: 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY'
}

export type ManualBarAvailability =
  /** Exchange closing prices: calendar close + 20 min. */
  | 'session_close'
  /** Fund NAVs, published the morning after: next weekday 12:00 in the calendar zone. */
  | 'next_weekday_noon'
  /** Nothing is known before the import itself (replay-only data). */
  | 'first_seen'

type DescriptorBase = {
  instrumentId: string
  currency: string
  calendar: MarketDataCalendar
  /** Owner-written origin of the file ("Amundi NAV export", "IBKR statement"). */
  origin: string
  format: ManualCsvFormat
}

export type ManualBarsDescriptor = DescriptorBase & {
  kind: 'bars'
  priceBasis: PriceBasis
  availability: ManualBarAvailability
  columns: {
    date: string
    close: string
    open?: string
    high?: string
    low?: string
    volume?: string
  }
}

export type ManualDividendsDescriptor = DescriptorBase & {
  kind: 'dividends'
  columns: { exDate: string; amount: string; declarationDate?: string }
}

export type ManualImportDescriptor = ManualBarsDescriptor | ManualDividendsDescriptor

export type ImportProvenance = {
  importId: string
  source: string
  kind: ManualImportDescriptor['kind']
  instrumentId: string
  origin: string
  fileName: string | null
  fileSha256: string
  fileBytes: number
  rows: number
  firstDate: IsoDate
  lastDate: IsoDate
  recordedAt: IsoInstant
  descriptor: ManualImportDescriptor
}

export class ManualImportError extends Error {
  readonly issues: readonly string[]

  constructor(issues: readonly string[]) {
    const shown = issues.slice(0, 20)
    super(
      `manual import rejected (${issues.length} issue${issues.length === 1 ? '' : 's'}): ${shown.join('; ')}${
        issues.length > shown.length ? '; …' : ''
      }`
    )
    this.name = 'ManualImportError'
    this.issues = issues
  }
}

export type ManualImportResult = {
  provenance: ImportProvenance
  bars: DailyBar[]
  events: CorporateEvent[]
}

const MAX_BYTES = 20 * 1024 * 1024
const MAX_ROWS = 200_000

/** Canonical JSON (sorted keys) so equal descriptors hash equally. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export const manualImportId = (fileSha256: string, descriptor: ManualImportDescriptor) =>
  createHash('sha256')
    .update(`${fileSha256}\n${canonical(descriptor)}`)
    .digest('hex')

const parseDate = (raw: string, format: ManualCsvFormat['dateFormat']): IsoDate | null => {
  const patterns = {
    'YYYY-MM-DD': /^(\d{4})-(\d{2})-(\d{2})$/,
    'DD/MM/YYYY': /^(\d{2})\/(\d{2})\/(\d{4})$/,
    'MM/DD/YYYY': /^(\d{2})\/(\d{2})\/(\d{4})$/,
  }
  const match = patterns[format].exec(raw)
  if (!match) return null
  const [a, b, c] = [match[1] as string, match[2] as string, match[3] as string]
  const iso =
    format === 'YYYY-MM-DD'
      ? `${a}-${b}-${c}`
      : format === 'DD/MM/YYYY'
        ? `${c}-${b}-${a}`
        : `${c}-${a}-${b}`
  try {
    parseIsoDate(iso)
    return iso
  } catch {
    return null
  }
}

const parseNumber = (raw: string, decimal: ManualCsvFormat['decimal']) => {
  const pattern = decimal === '.' ? /^-?\d+(?:\.\d+)?$/ : /^-?\d+(?:,\d+)?$/
  if (!pattern.test(raw)) return null
  const value = Number(decimal === '.' ? raw : raw.replace(',', '.'))
  return Number.isFinite(value) ? value : null
}

const describeIssues = (descriptor: ManualImportDescriptor): string[] => {
  const issues: string[] = []
  if (!/^[a-z]+:[A-Za-z0-9._-]{1,40}$/.test(descriptor.instrumentId))
    issues.push('instrumentId must look like isin:… / idx:… / crypto:…')
  if (!/^[A-Z]{3}$/.test(descriptor.currency)) issues.push('currency must be an ISO 4217 code')
  if (!/^[\p{L}\p{N} .,'()&/-]{3,80}$/u.test(descriptor.origin))
    issues.push('origin must be a short description (3–80 characters)')
  if (descriptor.kind === 'dividends' && descriptor.calendar === 'CRYPTO')
    issues.push('crypto pays no dividends')
  if (
    descriptor.kind === 'bars' &&
    descriptor.calendar === 'CRYPTO' &&
    descriptor.availability === 'next_weekday_noon'
  ) {
    issues.push('next_weekday_noon needs an exchange calendar')
  }
  return issues
}

const decode = (bytes: Uint8Array) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '')
  } catch {
    return null
  }
}

export const importManualCsv = (
  bytes: Uint8Array,
  descriptor: ManualImportDescriptor,
  { recordedAt, fileName = null }: { recordedAt: IsoInstant; fileName?: string | null }
): ManualImportResult => {
  const issues = describeIssues(descriptor)
  if (bytes.byteLength > MAX_BYTES) issues.push(`file larger than ${MAX_BYTES} bytes`)
  const text = decode(bytes)
  if (text === null) issues.push('file is not valid UTF-8')
  else if (looksLikeHtml(text)) issues.push('file is an HTML page, not a CSV')
  if (issues.length > 0 || text === null) throw new ManualImportError(issues)

  const [header = [], ...rows] = parseCsv(text, descriptor.format.delimiter)
  const names = header.map(name => name.trim())
  const mapped = Object.entries(descriptor.columns) as [string, string | undefined][]
  const index = new Map<string, number>()
  for (const [field, column] of mapped) {
    if (column === undefined) continue
    const positions = names.flatMap((name, position) => (name === column ? [position] : []))
    if (positions.length !== 1) {
      issues.push(`column "${column}" (${field}) found ${positions.length} times in the header`)
    } else {
      index.set(field, positions[0] as number)
    }
  }
  if (rows.length === 0) issues.push('no data row')
  if (rows.length > MAX_ROWS) issues.push(`more than ${MAX_ROWS} rows`)
  if (issues.length > 0) throw new ManualImportError(issues)

  const fileSha256 = sha256Hex(bytes)
  const importId = manualImportId(fileSha256, descriptor)
  const source = `manual_csv:${importId.slice(0, 16)}`
  const recordedMs = Date.parse(recordedAt)
  if (Number.isNaN(recordedMs)) throw new ManualImportError(['recordedAt is not an instant'])
  const { decimal, dateFormat } = descriptor.format
  const cell = (row: string[], field: string) => {
    const position = index.get(field)
    return position === undefined ? null : (row[position] ?? '').trim()
  }

  const bars: DailyBar[] = []
  const events: CorporateEvent[] = []
  const seen = new Set<IsoDate>()
  rows.forEach((row, offset) => {
    const line = offset + 2
    if (row.length !== header.length) {
      issues.push(`row ${line}: ${row.length} fields, header has ${header.length}`)
      return
    }
    const dateField = descriptor.kind === 'bars' ? 'date' : 'exDate'
    const date = parseDate(cell(row, dateField) ?? '', dateFormat)
    if (!date) {
      issues.push(`row ${line}: date not in ${dateFormat}`)
      return
    }
    if (seen.has(date)) {
      issues.push(`row ${line}: duplicate date ${date}`)
      return
    }
    seen.add(date)
    const optionalNumber = (field: string) => {
      const raw = cell(row, field)
      if (raw === null || raw === '') return null
      const value = parseNumber(raw, decimal)
      if (value === null)
        issues.push(`row ${line}: ${field} is not a number with "${decimal}" decimals`)
      return value
    }

    if (descriptor.kind === 'dividends') {
      const amount = optionalNumber('amount')
      const declaredRaw = cell(row, 'declarationDate')
      const declared = declaredRaw ? parseDate(declaredRaw, dateFormat) : null
      if (amount === null || amount <= 0) issues.push(`row ${line}: amount must be positive`)
      if (declaredRaw && (!declared || declared > date))
        issues.push(`row ${line}: declaration date invalid or after the ex-date`)
      const calendar = descriptor.calendar as Exclude<MarketDataCalendar, 'CRYPTO'>
      const availableAt = dividendAvailableAt(calendar, date, declared)
      if (Date.parse(availableAt) > recordedMs)
        issues.push(`row ${line}: not yet public at import time`)
      if (amount !== null && amount > 0) {
        events.push({
          kind: 'DIVIDEND',
          instrumentId: descriptor.instrumentId,
          exDate: date,
          amount,
          availableAt,
          recordedAt,
          source,
        })
      }
      return
    }

    const close = optionalNumber('close')
    const [open, high, low] = [
      optionalNumber('open'),
      optionalNumber('high'),
      optionalNumber('low'),
    ]
    const volume = optionalNumber('volume')
    if (close === null || close <= 0) issues.push(`row ${line}: close must be positive`)
    if ([open, high, low].some(value => value !== null && value <= 0))
      issues.push(`row ${line}: prices must be positive`)
    if (volume !== null && volume < 0) issues.push(`row ${line}: volume must not be negative`)
    const prices = [open, close, low].filter((value): value is number => value !== null)
    if (high !== null && prices.some(value => value > high))
      issues.push(`row ${line}: high below open, close or low`)
    if (low !== null && [open, close].some(value => value !== null && value < low))
      issues.push(`row ${line}: low above open or close`)
    const availableMs = barPublication(descriptor, date, recordedMs)
    if (availableMs > recordedMs)
      issues.push(`row ${line}: session ${date} not yet public at import time`)
    if (close !== null && close > 0) {
      bars.push({
        instrumentId: descriptor.instrumentId,
        session: date,
        open,
        high,
        low,
        close,
        volume,
        currency: descriptor.currency,
        priceBasis: descriptor.priceBasis,
        availableAt: toInstant(availableMs),
        recordedAt,
        source,
        version: 1,
      })
    }
  })
  if (issues.length > 0) throw new ManualImportError(issues)

  const dates = [...seen].sort()
  bars.sort((a, b) => (a.session < b.session ? -1 : 1))
  events.sort((a, b) => (a.exDate < b.exDate ? -1 : 1))
  return {
    provenance: {
      importId,
      source,
      kind: descriptor.kind,
      instrumentId: descriptor.instrumentId,
      origin: descriptor.origin,
      fileName,
      fileSha256,
      fileBytes: bytes.byteLength,
      rows: dates.length,
      firstDate: dates[0] as IsoDate,
      lastDate: dates.at(-1) as IsoDate,
      recordedAt,
      descriptor,
    },
    bars,
    events,
  }
}

const barPublication = (descriptor: ManualBarsDescriptor, session: IsoDate, recordedMs: number) => {
  if (descriptor.availability === 'first_seen') return recordedMs
  if (descriptor.calendar === 'CRYPTO') {
    // A UTC day closes at 24:00; same one-minute margin as the venue klines.
    return Date.parse(`${addDays(session, 1)}T00:01:00.000Z`)
  }
  if (descriptor.availability === 'session_close')
    return barAvailableAt(descriptor.calendar, session)
  return zonedTimeToInstant(
    addWeekdays(session, 1),
    '12:00',
    SESSION_CLOSE[descriptor.calendar].timeZone
  )
}

const sameBar = (a: DailyBar, b: DailyBar) =>
  a.close === b.close &&
  a.open === b.open &&
  a.high === b.high &&
  a.low === b.low &&
  a.volume === b.volume &&
  a.currency === b.currency &&
  a.priceBasis === b.priceBasis

export type BarMergePlan = {
  /** New sessions. */
  add: DailyBar[]
  /** Sessions already stored with the same values (a re-import). */
  unchanged: number
  /** Different values for a session previously imported by hand: next version. */
  corrections: DailyBar[]
  /** Different values for a session stored by a provider: never overwritten. */
  conflicts: { session: IsoDate; existingSource: string }[]
}

/**
 * What an import changes in a store (idempotency): re-importing the same
 * rows adds nothing; a corrected manual value becomes a higher version; a
 * value disagreeing with a provider bar is a conflict left to the owner.
 */
export const planBarMerge = (
  existing: readonly DailyBar[],
  incoming: readonly DailyBar[]
): BarMergePlan => {
  const stored = new Map<string, DailyBar[]>()
  for (const bar of existing) {
    const key = `${bar.instrumentId}|${bar.session}`
    stored.set(key, [...(stored.get(key) ?? []), bar])
  }
  const plan: BarMergePlan = { add: [], unchanged: 0, corrections: [], conflicts: [] }
  for (const bar of incoming) {
    const rows = stored.get(`${bar.instrumentId}|${bar.session}`) ?? []
    const latest = rows.reduce<DailyBar | null>(
      (best, row) => (!best || row.version > best.version ? row : best),
      null
    )
    if (!latest) plan.add.push(bar)
    else if (sameBar(latest, bar)) plan.unchanged += 1
    else if (rows.every(row => row.source.startsWith('manual_csv')))
      plan.corrections.push({ ...bar, version: latest.version + 1 })
    else plan.conflicts.push({ session: bar.session, existingSource: latest.source })
  }
  return plan
}

export type EventMergePlan = {
  add: CorporateEvent[]
  unchanged: number
  conflicts: { exDate: IsoDate; existingSource: string }[]
}

/** Events have no version: a differing amount on a stored ex-date is a conflict. */
export const planEventMerge = (
  existing: readonly CorporateEvent[],
  incoming: readonly CorporateEvent[]
): EventMergePlan => {
  const plan: EventMergePlan = { add: [], unchanged: 0, conflicts: [] }
  for (const event of incoming) {
    const match = existing.find(
      row =>
        row.instrumentId === event.instrumentId &&
        row.kind === event.kind &&
        row.exDate === event.exDate
    )
    if (!match) plan.add.push(event)
    else if ('amount' in match && 'amount' in event && match.amount === event.amount)
      plan.unchanged += 1
    else plan.conflicts.push({ exDate: event.exDate, existingSource: match.source })
  }
  return plan
}
