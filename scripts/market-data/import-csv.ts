#!/usr/bin/env bun
/**
 * Manual, idempotent import of an owner-downloaded CSV (issuer NAV history,
 * broker export) of daily bars or dividends for one universe instrument, into
 * the private market cache. Nothing is fetched. The file is validated
 * strictly (packages/market-data/src/manual-import.ts) and rejected whole on
 * any issue; an import already recorded (same bytes, same descriptor) writes
 * nothing; a row conflicting with a provider record is refused.
 *
 * Usage:
 *   bun scripts/market-data/import-csv.ts <file.csv> --instrument=<id> --kind=bars|dividends --origin="<text>" [options]
 *
 * Options (defaults in brackets):
 *   --out=DIR                  cache directory [data/market-cache]
 *   --delimiter=comma|semicolon|tab [comma]   --decimal=dot|comma [dot]
 *   --date-format=YYYY-MM-DD|DD/MM/YYYY|MM/DD/YYYY [YYYY-MM-DD]
 *   bars:      --date-column [date] --close-column [close] --open-column --high-column
 *              --low-column --volume-column --price-basis=raw|split_adjusted [raw]
 *              --availability=session_close|next_weekday_noon|first_seen [session_close]
 *   dividends: --ex-date-column [ex_date] --amount-column [amount] --declaration-column
 *
 * Writes `manual-bars.jsonl` or `manual-events.jsonl` (append) and
 * `imports.jsonl` (provenance). Exit codes: 0 imported or already imported,
 * 1 rejected (validation issues or conflicts), 2 usage error.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CorporateEvent, DailyBar } from '../../packages/finance-engine/src/market/types'
import {
  type ImportProvenance,
  importManualCsv,
  type ManualCsvFormat,
  type ManualImportDescriptor,
  ManualImportError,
  planBarMerge,
  planEventMerge,
  RESEARCH_UNIVERSE,
} from '../../packages/market-data/src/index'

const REPOSITORY_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const USAGE =
  'Usage: bun scripts/market-data/import-csv.ts <file.csv> --instrument=<id> --kind=bars|dividends --origin="<text>" [--out=DIR] [--delimiter=…] [--decimal=…] [--date-format=…] [column options]'

const VALUE_OPTIONS = [
  'instrument',
  'kind',
  'origin',
  'out',
  'delimiter',
  'decimal',
  'date-format',
  'date-column',
  'close-column',
  'open-column',
  'high-column',
  'low-column',
  'volume-column',
  'price-basis',
  'availability',
  'ex-date-column',
  'amount-column',
  'declaration-column',
] as const

class UsageError extends Error {}

const parseArgs = (argv: readonly string[]) => {
  const values = new Map<string, string>()
  const positionals: string[] = []
  for (const arg of argv) {
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const separator = arg.indexOf('=')
    const name = arg.slice(2, separator === -1 ? undefined : separator)
    if (
      separator === -1 ||
      !(VALUE_OPTIONS as readonly string[]).includes(name) ||
      values.has(name)
    ) {
      throw new UsageError(`Unknown, repeated or valueless option --${name}`)
    }
    values.set(name, arg.slice(separator + 1))
  }
  const [file] = positionals
  if (positionals.length !== 1 || !file) throw new UsageError('Exactly one CSV file is expected')
  return { file: resolve(file), values }
}

const choose = <T extends string>(
  value: string | undefined,
  allowed: Record<string, T>,
  fallback: T,
  option: string
): T => {
  if (value === undefined) return fallback
  const chosen = allowed[value]
  if (!chosen) throw new UsageError(`--${option} must be one of ${Object.keys(allowed).join(', ')}`)
  return chosen
}

const readJsonl = async <T>(path: string): Promise<T[]> => {
  try {
    const text = await readFile(path, 'utf8')
    return text
      .split('\n')
      .filter(line => line.trim() !== '')
      .map(line => JSON.parse(line) as T)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

const toJsonl = (rows: readonly unknown[]) => rows.map(row => `${JSON.stringify(row)}\n`).join('')

const buildDescriptor = (values: Map<string, string>): ManualImportDescriptor => {
  const instrumentId = values.get('instrument')
  const entry = RESEARCH_UNIVERSE.find(row => row.id === instrumentId)
  if (!entry) throw new UsageError('--instrument must be a universe id (isin:…, idx:…, crypto:…)')
  const origin = values.get('origin')
  if (!origin) throw new UsageError('--origin is required (where the owner downloaded the file)')
  const format: ManualCsvFormat = {
    delimiter: choose(
      values.get('delimiter'),
      { comma: ',', semicolon: ';', tab: '\t' },
      ',',
      'delimiter'
    ),
    decimal: choose(values.get('decimal'), { dot: '.', comma: ',' }, '.', 'decimal'),
    dateFormat: choose(
      values.get('date-format'),
      { 'YYYY-MM-DD': 'YYYY-MM-DD', 'DD/MM/YYYY': 'DD/MM/YYYY', 'MM/DD/YYYY': 'MM/DD/YYYY' },
      'YYYY-MM-DD',
      'date-format'
    ),
  }
  const base = {
    instrumentId: entry.id,
    currency: entry.currency,
    calendar: entry.calendar,
    origin,
    format,
  }
  const optional = (name: string, field: string) => {
    const column = values.get(name)
    return column ? { [field]: column } : {}
  }
  const kind = choose(values.get('kind'), { bars: 'bars', dividends: 'dividends' }, 'bars', 'kind')
  if (kind === 'dividends') {
    return {
      ...base,
      kind,
      columns: {
        exDate: values.get('ex-date-column') ?? 'ex_date',
        amount: values.get('amount-column') ?? 'amount',
        ...optional('declaration-column', 'declarationDate'),
      },
    }
  }
  return {
    ...base,
    kind,
    priceBasis: choose(
      values.get('price-basis'),
      { raw: 'raw', split_adjusted: 'split_adjusted' },
      'raw',
      'price-basis'
    ),
    availability: choose(
      values.get('availability'),
      {
        session_close: 'session_close',
        next_weekday_noon: 'next_weekday_noon',
        first_seen: 'first_seen',
      },
      'session_close',
      'availability'
    ),
    columns: {
      date: values.get('date-column') ?? 'date',
      close: values.get('close-column') ?? 'close',
      ...optional('open-column', 'open'),
      ...optional('high-column', 'high'),
      ...optional('low-column', 'low'),
      ...optional('volume-column', 'volume'),
    },
  }
}

const main = async () => {
  let file: string
  let descriptor: ManualImportDescriptor
  let out: string
  try {
    const args = parseArgs(process.argv.slice(2))
    file = args.file
    descriptor = buildDescriptor(args.values)
    out = resolve(args.values.get('out') ?? join(REPOSITORY_ROOT, 'data', 'market-cache'))
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${USAGE}`)
      return 2
    }
    throw error
  }

  let result: ReturnType<typeof importManualCsv>
  try {
    result = importManualCsv(new Uint8Array(await readFile(file)), descriptor, {
      recordedAt: new Date().toISOString(),
      fileName: basename(file),
    })
  } catch (error) {
    if (error instanceof ManualImportError) {
      console.error(error.message)
      return 1
    }
    throw error
  }

  const imports = await readJsonl<ImportProvenance>(join(out, 'imports.jsonl'))
  if (imports.some(row => row.importId === result.provenance.importId)) {
    console.log(`Already imported (${result.provenance.importId.slice(0, 16)}): nothing written.`)
    return 0
  }

  await mkdir(out, { recursive: true })
  let written = 0
  if (descriptor.kind === 'bars') {
    const existing = [
      ...(await readJsonl<DailyBar>(join(out, 'bars.jsonl'))),
      ...(await readJsonl<DailyBar>(join(out, 'manual-bars.jsonl'))),
    ].filter(bar => bar.instrumentId === descriptor.instrumentId)
    const plan = planBarMerge(existing, result.bars)
    if (plan.conflicts.length > 0) {
      console.error(
        `Rejected: ${plan.conflicts.length} session(s) disagree with provider bars (first ${plan.conflicts[0]?.session}, ${plan.conflicts[0]?.existingSource}).`
      )
      return 1
    }
    const rows = [...plan.add, ...plan.corrections]
    await appendFile(join(out, 'manual-bars.jsonl'), toJsonl(rows))
    written = rows.length
    console.log(
      `Bars: ${plan.add.length} added, ${plan.corrections.length} corrected, ${plan.unchanged} unchanged.`
    )
  } else {
    const existing = [
      ...(await readJsonl<CorporateEvent>(join(out, 'events.jsonl'))),
      ...(await readJsonl<CorporateEvent>(join(out, 'manual-events.jsonl'))),
    ].filter(event => event.instrumentId === descriptor.instrumentId)
    const plan = planEventMerge(existing, result.events)
    if (plan.conflicts.length > 0) {
      console.error(
        `Rejected: ${plan.conflicts.length} dividend(s) disagree with stored events (first ${plan.conflicts[0]?.exDate}, ${plan.conflicts[0]?.existingSource}).`
      )
      return 1
    }
    await appendFile(join(out, 'manual-events.jsonl'), toJsonl(plan.add))
    written = plan.add.length
    console.log(`Dividends: ${plan.add.length} added, ${plan.unchanged} unchanged.`)
  }
  await appendFile(join(out, 'imports.jsonl'), toJsonl([result.provenance]))
  console.log(
    `Imported ${written} record(s) from ${result.provenance.fileName} as ${result.provenance.source}.`
  )
  return 0
}

process.exitCode = await main()
