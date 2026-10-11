#!/usr/bin/env bun
/**
 * Trade Republic import check: validates a transaction CSV (the canonical
 * format documented in packages/external-investments/src/trade-republic-import.ts,
 * or a `pytr export_transactions` file) and prints a summary. It reads the
 * file only: no environment, no network, nothing written.
 *
 * Usage:
 *   bun scripts/exports/trade-republic-import-check.ts <file.csv> [options]
 *
 * Options:
 *   --format=auto|canonical|pytr  expected format (default: detected from the header)
 *   --account=PEA|CTO             account of every row of a pytr export (required for pytr)
 *   --currency=EUR                currency of every row of a pytr export (required for pytr)
 *   --max-errors=N                errors listed in the text output (default 50)
 *   --json                        machine-readable output
 *
 * Exit codes: 0 every row is valid, 1 some rows are invalid, 2 usage or read error.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  parseTradeRepublicCsv,
  summarizeTradeRepublicImport,
} from '../../packages/external-investments/src/trade-republic-import'
import { CliError, describeCliFailure, parseCliArgs, singleValue } from './cli-support'

const USAGE =
  'Usage: bun scripts/exports/trade-republic-import-check.ts <file.csv> [--format=auto|canonical|pytr] [--account=PEA|CTO --currency=EUR] [--max-errors=50] [--json]'

export type TradeRepublicCheckDependencies = {
  print?: (line: string) => void
  cwd?: string
  now?: () => Date
}

export const runTradeRepublicImportCheckCli = async (
  argv: readonly string[],
  {
    print = line => process.stdout.write(`${line}\n`),
    cwd = process.cwd(),
    now = () => new Date(),
  }: TradeRepublicCheckDependencies = {}
) => {
  const args = parseCliArgs(argv, {
    valueOptions: ['format', 'account', 'currency', 'max-errors'],
    flagOptions: ['json'],
  })
  if (args.flags.has('help')) {
    print(USAGE)
    return 0
  }
  const [file, ...unexpected] = args.positionals
  if (!file || unexpected.length > 0) {
    throw new CliError(USAGE)
  }
  const format = singleValue(args, 'format') ?? 'auto'
  if (format !== 'auto' && format !== 'canonical' && format !== 'pytr') {
    throw new CliError('--format must be auto, canonical or pytr.')
  }
  const account = singleValue(args, 'account')
  if (account !== null && account !== 'PEA' && account !== 'CTO') {
    throw new CliError('--account must be PEA or CTO.')
  }
  const currency = singleValue(args, 'currency')?.toUpperCase() ?? null
  const maxErrors = Number(singleValue(args, 'max-errors') ?? '50')
  if (!Number.isSafeInteger(maxErrors) || maxErrors < 0) {
    throw new CliError('--max-errors must be a non-negative integer.')
  }

  let text: string
  try {
    text = await readFile(resolve(cwd, file), 'utf8')
  } catch {
    throw new CliError('Cannot read the CSV file.')
  }
  const result = parseTradeRepublicCsv(text, {
    format,
    ...(account && currency ? { pytr: { account, currency } } : {}),
    now,
  })
  const summary = summarizeTradeRepublicImport(result)

  if (args.flags.has('json')) {
    print(
      JSON.stringify(
        {
          format: result.format,
          pytrLanguage: result.pytrLanguage,
          delimiter: result.delimiter,
          recordCount: result.recordCount,
          duplicateCount: result.duplicateCount,
          summary,
          errors: result.errors,
          assumptions: result.assumptions,
        },
        null,
        2
      )
    )
    return result.errors.length === 0 ? 0 : 1
  }

  print(
    `Format:     ${result.format ?? 'unrecognized'}${
      result.pytrLanguage ? ` (pytr, ${result.pytrLanguage} labels)` : ''
    }${result.delimiter ? `, delimiter "${result.delimiter}"` : ''}`
  )
  print(`Records:    ${result.recordCount}`)
  print(`Valid rows: ${summary.validRows}`)
  print(`Invalid:    ${summary.rowsWithErrors} record(s), ${result.errors.length} error(s)`)
  print(`Duplicates: ${result.duplicateCount} (identical rows kept as distinct occurrences)`)
  if (summary.firstDate && summary.lastDate) {
    print(`Dates:      ${summary.firstDate} .. ${summary.lastDate}`)
  }
  const types = Object.entries(summary.byType).map(([type, count]) => `${type} ${count}`)
  if (types.length > 0) {
    print(`By type:    ${types.join(', ')}`)
  }
  for (const entry of summary.netCash) {
    print(
      `Net cash:   ${entry.account} ${entry.currency} ${entry.amount} over ${entry.rows} row(s)`
    )
  }
  for (const assumption of result.assumptions) {
    print(`Assumption: ${assumption}`)
  }
  if (result.format === 'canonical' && (account !== null || currency !== null)) {
    print('Note:       --account and --currency only apply to pytr exports.')
  }
  if (result.errors.length > 0) {
    print('Errors:')
    for (const error of result.errors.slice(0, maxErrors)) {
      print(
        `  line ${error.line}${error.field ? ` [${error.field}]` : ''} ${error.code}: ${error.message}`
      )
    }
    if (result.errors.length > maxErrors) {
      print(`  ... ${result.errors.length - maxErrors} more (use --max-errors or --json)`)
    }
  }
  return result.errors.length === 0 ? 0 : 1
}

if (import.meta.main) {
  runTradeRepublicImportCheckCli(process.argv.slice(2)).then(
    exitCode => process.exit(exitCode),
    (error: unknown) => {
      process.stderr.write(`trade-republic-import-check: ${describeCliFailure(error)}\n`)
      process.exit(error instanceof CliError ? error.exitCode : 2)
    }
  )
}
