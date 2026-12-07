#!/usr/bin/env bun
/**
 * Keyed validation of EODHD for the research universe, within a call budget
 * (the free plan allows 20 calls a day; every endpoint below is one call, and
 * no retry is made so a failure never spends twice).
 *
 * For each requested symbol: whether EODHD knows it, the history depth the
 * key can see, the raw price basis, and, when dividends are fetched, how far
 * the total return rebuilt from raw closes and paid dividends (what
 * Finance-OS stores) drifts from EODHD's own `adjusted_close` (which
 * Finance-OS never stores, because EODHD recomputes it over time).
 *
 * The key comes only from EODHD_API_KEY and never appears in the output.
 *
 * Usage:
 *   bun --env-file=.env scripts/qualification/eodhd-validation.ts \
 *     --symbols=CW8.PA,VWRL.AS:div --max-calls=6 [--json=path]
 */
import { writeFile } from 'node:fs/promises'
import {
  assertEodhdApiKey,
  createHttpClient,
  EODHD_API_KEY_ENV,
  eodhdUrl,
  MarketDataError,
  RESEARCH_UNIVERSE,
} from '../../packages/market-data/src'

const argument = (name: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)

const requests = (argument('symbols') ?? 'CW8.PA').split(',').map(item => {
  const [symbol = '', ...flags] = item.split(':')
  return { symbol, withDividends: flags.includes('div') }
})
const maxCalls = Number(argument('max-calls') ?? '6')
const jsonPath = argument('json')

const key = assertEodhdApiKey(process.env[EODHD_API_KEY_ENV])
const client = createHttpClient({ maxAttempts: 1 })
let calls = 0

const call = async (endpoint: 'eod' | 'div', symbol: string) => {
  if (calls >= maxCalls) throw new Error(`call budget of ${maxCalls} reached`)
  calls += 1
  const payload = await client.get({
    source: 'eodhd',
    label: `${endpoint} ${symbol}`,
    url: eodhdUrl(endpoint, symbol, key),
    headers: { accept: 'application/json' },
  })
  return JSON.parse(new TextDecoder().decode(payload.body)) as Array<Record<string, unknown>>
}

type Result = {
  symbol: string
  instrument: string | null
  status: 'ok' | 'empty' | 'error'
  detail?: string
  bars?: number
  first?: string
  last?: string
  lastClose?: number
  rawEqualsAdjustedShare?: number
  dividends?: number
  totalReturnRebuilt?: number
  totalReturnAdjusted?: number
  maxDailyGap?: number
}

const results: Result[] = []
for (const { symbol, withDividends } of requests) {
  const instrument = RESEARCH_UNIVERSE.find(entry => entry.providers.eodhd === symbol)?.id ?? null
  try {
    const bars = (await call('eod', symbol)).filter(
      row => typeof row.close === 'number' && typeof row.date === 'string'
    )
    if (bars.length === 0) {
      results.push({ symbol, instrument, status: 'empty' })
      continue
    }
    const close = bars.map(row => row.close as number)
    const adjusted = bars.map(row => row.adjusted_close as number)
    const result: Result = {
      symbol,
      instrument,
      status: 'ok',
      bars: bars.length,
      first: bars[0]?.date as string,
      last: bars.at(-1)?.date as string,
      lastClose: close.at(-1),
      rawEqualsAdjustedShare:
        bars.filter((_, index) => Math.abs(close[index] - adjusted[index]) < 1e-9).length /
        bars.length,
    }
    if (withDividends) {
      const dividends = (await call('div', symbol)).map(row => ({
        date: row.date as string,
        // The amount paid per share at the time, consistent with raw closes.
        amount: Number(row.unadjustedValue ?? row.value),
      }))
      result.dividends = dividends.length
      const paidOn = new Map(dividends.map(row => [row.date, row.amount]))
      let rebuilt = 1
      let maxGap = 0
      for (let index = 1; index < bars.length; index += 1) {
        const date = bars[index]?.date as string
        const raw = (close[index] + (paidOn.get(date) ?? 0)) / close[index - 1]
        const adj = adjusted[index] / adjusted[index - 1]
        rebuilt *= raw
        maxGap = Math.max(maxGap, Math.abs(raw - adj))
      }
      result.totalReturnRebuilt = rebuilt - 1
      result.totalReturnAdjusted = (adjusted.at(-1) as number) / adjusted[0] - 1
      result.maxDailyGap = maxGap
    }
    results.push(result)
  } catch (error) {
    results.push({
      symbol,
      instrument,
      status: 'error',
      // MarketDataError carries source, code and status only: never the URL or the key.
      detail:
        error instanceof MarketDataError
          ? `${error.code}${error.status === null ? '' : ` HTTP ${error.status}`}`
          : (error as Error).message,
    })
  }
}

for (const row of results) console.log(JSON.stringify(row))
console.log(JSON.stringify({ calls, maxCalls }))
if (jsonPath) await writeFile(jsonPath, `${JSON.stringify({ calls, results }, null, 2)}\n`)
