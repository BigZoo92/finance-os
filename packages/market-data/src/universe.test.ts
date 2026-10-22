import { describe, expect, test } from 'bun:test'
import { EODHD_EXCHANGE_CALENDAR } from './calendars'
import { REQUIREMENTS } from './registry'
import { RESEARCH_UNIVERSE, SEC_WATCHLIST, toMarketInstrument } from './universe'

/** ISO 6166 check digit: letters → numbers, then Luhn over the digit string. */
const isValidIsin = (isin: string) => {
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) return false
  const digits = isin
    .slice(0, -1)
    .split('')
    .map(char => (/\d/.test(char) ? char : String(char.charCodeAt(0) - 55)))
    .join('')
  let sum = 0
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index])
    if (index % 2 === 0) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return (10 - (sum % 10)) % 10 === Number(isin.at(-1))
}

describe('research universe', () => {
  test('30–45 instruments with unique ids and provider symbols', () => {
    expect(RESEARCH_UNIVERSE.length).toBeGreaterThanOrEqual(30)
    expect(RESEARCH_UNIVERSE.length).toBeLessThanOrEqual(45)
    expect(new Set(RESEARCH_UNIVERSE.map(entry => entry.id)).size).toBe(RESEARCH_UNIVERSE.length)
    const symbols = RESEARCH_UNIVERSE.flatMap(entry =>
      entry.providers.eodhd ? [entry.providers.eodhd] : []
    )
    expect(new Set(symbols).size).toBe(symbols.length)
  })

  test('listed funds are identified by a valid ISIN', () => {
    expect(isValidIsin('LU1681043599')).toBe(true)
    expect(isValidIsin('LU1681043598')).toBe(false)
    for (const entry of RESEARCH_UNIVERSE.filter(row => row.kind === 'etf')) {
      expect(entry.id).toBe(`isin:${entry.isin}`)
      expect(isValidIsin(entry.isin ?? '')).toBe(true)
    }
  })

  test('id prefixes follow the instrument kind', () => {
    for (const entry of RESEARCH_UNIVERSE) {
      const prefix = {
        etf: 'isin:',
        index: 'idx:',
        crypto: 'crypto:',
        equity: 'isin:',
        fund: 'isin:',
      }[entry.kind]
      expect(entry.id.startsWith(prefix)).toBe(true)
    }
  })

  test('PEA eligibility is consistent with the wrapper and always sourced', () => {
    for (const entry of RESEARCH_UNIVERSE) {
      if (entry.wrapper === 'pea') expect(entry.peaEligible).toBe(true)
      if (entry.peaEligible !== null) expect(entry.verified.peaEligible).not.toBeNull()
      if (entry.kind === 'index') {
        expect(entry.tradable).toBe(false)
        expect(entry.peaEligible).toBeNull()
      }
    }
  })

  test('every entry has a price source; crypto pairs are EUR', () => {
    for (const entry of RESEARCH_UNIVERSE) {
      const { eodhd, binance, kraken } = entry.providers
      expect(Boolean(eodhd || binance || kraken)).toBe(true)
      if (entry.kind === 'crypto') {
        expect(entry.calendar).toBe('CRYPTO')
        const pair = binance?.symbol ?? kraken ?? ''
        expect(pair.includes('EUR')).toBe(true)
      }
    }
  })

  test('EODHD suffixes agree with the listing calendar; no provider barred by its terms is mapped', () => {
    for (const entry of RESEARCH_UNIVERSE) {
      expect(
        Object.keys(entry.providers).every(key => ['eodhd', 'binance', 'kraken'].includes(key))
      ).toBe(true)
      const symbol = entry.providers.eodhd
      if (!symbol) continue
      const suffix = symbol.split('.').at(-1) ?? ''
      if (entry.kind === 'index') expect(suffix).toBe('INDX')
      else expect(EODHD_EXCHANGE_CALENDAR[suffix]).toBe(entry.calendar)
      // Claimed only for what a keyed run confirmed (2026-10-22): funds, never indices.
      if (entry.verified.eodhdSymbol !== null) {
        expect(entry.kind).toBe('etf')
        expect(entry.verified.eodhdSymbol).toBe('2026-10-22')
      }
    }
    const verified = RESEARCH_UNIVERSE.filter(entry => entry.verified.eodhdSymbol !== null)
    expect(verified.map(entry => entry.providers.eodhd)).toContain('CW8.PA')
    expect(verified).toHaveLength(18)
  })

  test('engine records for every calendar the engine knows', () => {
    const nikkei = RESEARCH_UNIVERSE.find(entry => entry.id === 'idx:N225')
    expect(nikkei && toMarketInstrument(nikkei)?.calendar).toBe('XTKS')
    const cw8 = RESEARCH_UNIVERSE.find(entry => entry.id === 'isin:LU1681043599')
    expect(cw8 && toMarketInstrument(cw8)).toEqual({
      id: 'isin:LU1681043599',
      name: 'Amundi MSCI World Swap UCITS ETF EUR Acc',
      kind: 'etf',
      assetClass: 'equity',
      currency: 'EUR',
      calendar: 'XPAR',
      distribution: 'accumulating',
      isBroadIndex: true,
      peaEligible: true,
      listedFrom: null,
      tradable: true,
    })
  })

  test('SEC watchlist CIKs are 10 digits', () => {
    for (const row of SEC_WATCHLIST) expect(row.cik).toMatch(/^\d{10}$/)
  })
})

describe('requirements matrix', () => {
  test('Yahoo and FRED are recorded as not permitted, never as a source', () => {
    const barred = REQUIREMENTS.flatMap(row => row.candidates).filter(candidate =>
      /yahoo|fred/i.test(candidate.provider)
    )
    expect(barred.length).toBeGreaterThan(0)
    for (const candidate of barred) expect(candidate.status.kind).toBe('not_permitted')
  })

  test('covers every need once', () => {
    expect(REQUIREMENTS.map(row => row.need as string).sort()).toEqual(
      [
        'analyst_revisions',
        'bid_ask_or_cost_proxy',
        'corporate_actions',
        'crypto_spot',
        'earnings_calendar',
        'fx',
        'indices',
        'macro_vintages',
        'ohlcv',
        'pit_fundamentals',
        'platform_data',
        'primary_filings',
        'rates_yields',
        'timestamped_news',
        'total_return_prices',
      ].sort()
    )
  })

  test('coverage is backed by candidates; every non-implemented candidate says why', () => {
    for (const row of REQUIREMENTS) {
      const kinds = new Set(row.candidates.map(candidate => candidate.status.kind))
      if (row.coverage === 'covered') expect(kinds.has('implemented')).toBe(true)
      if (row.coverage === 'paid_key') expect(kinds.has('configurable_paid')).toBe(true)
      if (!kinds.has('implemented') && !kinds.has('configurable_paid'))
        expect(row.coverage).toBe('none')
      if (row.coverage !== 'covered') expect(row.gap).not.toBeNull()
      for (const candidate of row.candidates) {
        if (candidate.status.kind !== 'implemented')
          expect(candidate.status.reason.length).toBeGreaterThan(10)
      }
    }
  })
})
