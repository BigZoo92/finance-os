import type { AssetClass } from '@finance-os/finance-engine/decision'
import type {
  IsoDate,
  MarketInstrument,
  MarketInstrumentKind,
} from '@finance-os/finance-engine/market'
import { isEngineCalendar, type MarketDataCalendar } from './calendars'
import type { BinanceSymbolMapping } from './providers/binance-public'

/**
 * Curated research universe for a French household: PEA-eligible UCITS ETFs,
 * CTO UCITS ETFs and ETCs, long-history indices as non-tradable research
 * proxies, and EUR crypto pairs. It is research scope, not a recommendation.
 *
 * Verification (2026-10-21, before the licence review that excluded Yahoo
 * from automated use): each listing (ticker, venue, trading currency) was
 * observed once in Yahoo chart metadata; no Yahoo price was kept. Every
 * Binance pair was checked with `exchangeInfo` and every Kraken pair with
 * `OHLC`. ISINs were matched to the fund by Yahoo's ISIN search and justETF
 * (justetf.com/fr profile per ISIN); PEA eligibility by justETF France
 * ("Éligible au PEA"), Fortuneo or BlackRock France product pages, or
 * structurally (bond, money-market and gold products cannot hold ≥ 75 % EU
 * equities); distribution policy by justETF and the share-class name. A fact
 * without a source is `null` / `'unknown'`, never guessed.
 *
 * EODHD symbols follow EODHD's `<TICKER>.<EXCHANGE>` convention (PA, AS,
 * XETRA, INDX; apps/api uses CW8.PA and MEUD.PA). Keyed runs on 2026-10-22
 * and 2026-10-23 confirmed all 26 fund symbols (`EODHD_VERIFIED`); index
 * symbols keep `verified.eodhdSymbol` null until a keyed run confirms them.
 *
 * `listedFrom` stays null: provider first-trade dates are the first date they
 * hold data for (C40.PA: 2008, fund inception 2003), so the panel falls back
 * to the first known bar.
 */

export type UniverseWrapper = 'pea' | 'cto' | 'research' | 'crypto'

export type UniverseEntry = {
  id: string
  name: string
  kind: MarketInstrumentKind
  assetClass: AssetClass
  wrapper: UniverseWrapper
  isin: string | null
  currency: string
  calendar: MarketDataCalendar
  distribution: MarketInstrument['distribution']
  /** Index level basis; null for funds and crypto. */
  indexBasis: 'price' | 'total_return' | 'volatility' | null
  isBroadIndex: boolean
  peaEligible: boolean | null
  tradable: boolean
  providers: {
    /** EODHD end-of-day symbol (paid; needs EODHD_API_KEY). */
    eodhd?: string
    binance?: BinanceSymbolMapping
    kraken?: string
  }
  /** Source of each verified fact (null: not verified). */
  verified: {
    /** Listing or pair observed live on that date. */
    listing: IsoDate
    /** Date a keyed EODHD request returned data for the symbol; null: not verified. */
    eodhdSymbol: IsoDate | null
    isin: string | null
    peaEligible: string | null
    distribution: string | null
  }
  note?: string
}

const CHECKED: IsoDate = '2026-10-21'

/**
 * Symbols a keyed EODHD request answered with data, and when
 * (`scripts/qualification/eodhd-validation.ts`, free plan, one call each).
 */
const EODHD_VERIFIED: Readonly<Record<string, IsoDate>> = Object.fromEntries(
  [
    'CW8.PA',
    'EWLD.PA',
    'DCAM.PA',
    'WPEA.PA',
    'PSP5.PA',
    'ESE.PA',
    'PUST.PA',
    'PAEEM.PA',
    'PAASI.PA',
    'PTPXE.PA',
    'MSE.PA',
    'C40.PA',
    'RS2K.PA',
    'MEUD.PA',
    'IWDA.AS',
    'SXR8.XETRA',
    'VWCE.XETRA',
    'VWRL.AS',
  ]
    .map((symbol): [string, IsoDate] => [symbol, '2026-10-22'])
    .concat(
      [
        'EMIM.AS',
        'IPRP.AS',
        'EUNA.XETRA',
        'IEGA.AS',
        'IBGS.AS',
        'IEAC.AS',
        'XEON.XETRA',
        '4GLD.XETRA',
      ].map((symbol): [string, IsoDate] => [symbol, '2026-10-23'])
    )
)
const JUSTETF = 'justetf.com/fr'
const ISIN_BOTH = 'yahoo isin search + justetf.com/fr'
const STRUCTURAL = 'structural: not ≥ 75 % EU equities'

type FundSpec = {
  isin: string
  eodhd: string
  name: string
  calendar: MarketDataCalendar
  assetClass?: AssetClass
  distribution: 'accumulating' | 'distributing' | 'none'
  peaEligible: boolean
  peaSource: string
  isinSource?: string
  isBroadIndex: boolean
  note?: string
}

const fund = (wrapper: 'pea' | 'cto', spec: FundSpec): UniverseEntry => ({
  id: `isin:${spec.isin}`,
  name: spec.name,
  kind: 'etf',
  assetClass: spec.assetClass ?? 'equity',
  wrapper,
  isin: spec.isin,
  currency: 'EUR',
  calendar: spec.calendar,
  distribution: spec.distribution,
  indexBasis: null,
  isBroadIndex: spec.isBroadIndex,
  peaEligible: spec.peaEligible,
  tradable: true,
  providers: { eodhd: spec.eodhd },
  verified: {
    listing: CHECKED,
    eodhdSymbol: EODHD_VERIFIED[spec.eodhd] ?? null,
    isin: spec.isinSource ?? ISIN_BOTH,
    peaEligible: spec.peaSource,
    distribution: JUSTETF,
  },
  ...(spec.note ? { note: spec.note } : {}),
})

const pea = (
  spec: Omit<FundSpec, 'calendar' | 'peaEligible' | 'peaSource'> & { peaSource?: string }
) => fund('pea', { calendar: 'XPAR', peaEligible: true, peaSource: JUSTETF, ...spec })

const cto = (spec: FundSpec) => fund('cto', spec)

const index = (
  code: string,
  eodhd: string,
  name: string,
  currency: string,
  calendar: MarketDataCalendar,
  indexBasis: 'price' | 'total_return' | 'volatility',
  isBroadIndex = true
): UniverseEntry => ({
  id: `idx:${code}`,
  name,
  kind: 'index',
  assetClass: indexBasis === 'volatility' ? 'other' : 'equity',
  wrapper: 'research',
  isin: null,
  currency,
  calendar,
  // A price index pays its income out of the level and no dividend is
  // recorded for it: its closes understate total return.
  distribution:
    indexBasis === 'total_return'
      ? 'accumulating'
      : indexBasis === 'price'
        ? 'distributing'
        : 'none',
  indexBasis,
  isBroadIndex,
  peaEligible: null,
  tradable: false,
  providers: { eodhd },
  verified: {
    listing: CHECKED,
    eodhdSymbol: null,
    isin: null,
    peaEligible: null,
    distribution: 'index methodology',
  },
})

const crypto = (
  symbol: string,
  name: string,
  assetClass: 'crypto' | 'stablecoin',
  providers: UniverseEntry['providers'],
  note?: string
): UniverseEntry => ({
  id: `crypto:${symbol}`,
  name,
  kind: 'crypto',
  assetClass,
  wrapper: 'crypto',
  isin: null,
  currency: 'EUR',
  calendar: 'CRYPTO',
  distribution: 'none',
  indexBasis: null,
  isBroadIndex: false,
  peaEligible: false,
  tradable: true,
  providers,
  verified: {
    listing: CHECKED,
    eodhdSymbol: null,
    isin: null,
    peaEligible: STRUCTURAL,
    distribution: 'no income',
  },
  ...(note ? { note } : {}),
})

export const RESEARCH_UNIVERSE: readonly UniverseEntry[] = [
  // PEA — Euronext Paris, EUR.
  pea({
    isin: 'LU1681043599',
    eodhd: 'CW8.PA',
    name: 'Amundi MSCI World Swap UCITS ETF EUR Acc',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'LU2655993207',
    eodhd: 'EWLD.PA',
    name: 'Amundi MSCI World Swap UCITS ETF EUR Dist',
    distribution: 'distributing',
    isBroadIndex: true,
    peaSource: `${JUSTETF} + bourse.fortuneo.fr`,
    note: 'Ticker EWLD reassigned to this share class on 2024-03-15 (formerly Lyxor PEA Monde FR0011869353).',
  }),
  pea({
    isin: 'FR001400U5Q4',
    eodhd: 'DCAM.PA',
    name: 'Amundi PEA Monde (MSCI World) UCITS ETF',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'IE0002XZSHO1',
    eodhd: 'WPEA.PA',
    name: 'iShares MSCI World Swap PEA UCITS ETF EUR (Acc)',
    distribution: 'accumulating',
    isBroadIndex: true,
    peaSource: `${JUSTETF} + blackrock.com/fr`,
  }),
  pea({
    isin: 'FR0011871128',
    eodhd: 'PSP5.PA',
    name: 'Amundi PEA S&P 500 UCITS ETF Acc',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'FR0011550185',
    eodhd: 'ESE.PA',
    name: 'BNP Paribas Easy S&P 500 UCITS ETF EUR C',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'FR0011871110',
    eodhd: 'PUST.PA',
    name: 'Amundi PEA Nasdaq-100 UCITS ETF Acc',
    distribution: 'accumulating',
    isBroadIndex: false,
    note: 'Sector-concentrated index: not treated as broad.',
  }),
  pea({
    isin: 'FR0013412020',
    eodhd: 'PAEEM.PA',
    name: 'Amundi PEA Émergent (MSCI Emerging) ESG Transition UCITS ETF Acc',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'FR0013412012',
    eodhd: 'PAASI.PA',
    name: 'Amundi PEA Asie Émergente (MSCI Emerging Asia) Screened UCITS ETF Acc',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'FR0013411980',
    eodhd: 'PTPXE.PA',
    name: 'Amundi PEA Japon (TOPIX) UCITS ETF EUR Acc',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'FR0007054358',
    eodhd: 'MSE.PA',
    name: 'Amundi EURO STOXX 50 II UCITS ETF Acc',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'LU1681046931',
    eodhd: 'C40.PA',
    name: 'Amundi CAC 40 ESG UCITS ETF DR EUR (C)',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),
  pea({
    isin: 'LU1681038672',
    eodhd: 'RS2K.PA',
    name: 'Amundi Russell 2000 UCITS ETF EUR (C)',
    distribution: 'accumulating',
    isBroadIndex: true,
  }),

  // CTO — UCITS ETFs and an ETC, EUR listings.
  cto({
    isin: 'LU0908500753',
    eodhd: 'MEUD.PA',
    name: 'Amundi Core Stoxx Europe 600 UCITS ETF Acc',
    calendar: 'XPAR',
    distribution: 'accumulating',
    peaEligible: false,
    peaSource: 'bourse.fortuneo.fr (justETF silent)',
    isBroadIndex: true,
    note: 'Holds UK and Swiss stocks; not PEA-eligible per Fortuneo.',
  }),
  cto({
    isin: 'IE00B4L5Y983',
    eodhd: 'IWDA.AS',
    name: 'iShares Core MSCI World UCITS ETF USD (Acc)',
    calendar: 'XAMS',
    distribution: 'accumulating',
    peaEligible: false,
    peaSource: 'bourse.fortuneo.fr',
    isBroadIndex: true,
  }),
  cto({
    isin: 'IE00B5BMR087',
    eodhd: 'SXR8.XETRA',
    name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
    calendar: 'XETR',
    distribution: 'accumulating',
    peaEligible: false,
    peaSource: 'bourse.fortuneo.fr (CSPX listing, same ISIN)',
    isBroadIndex: true,
  }),
  cto({
    isin: 'IE00BK5BQT80',
    eodhd: 'VWCE.XETRA',
    name: 'Vanguard FTSE All-World UCITS ETF USD Accumulating',
    calendar: 'XETR',
    distribution: 'accumulating',
    peaEligible: false,
    peaSource: 'easybourse.com',
    isBroadIndex: true,
  }),
  cto({
    isin: 'IE00B3RBWM25',
    eodhd: 'VWRL.AS',
    name: 'Vanguard FTSE All-World UCITS ETF USD Distributing',
    calendar: 'XAMS',
    distribution: 'distributing',
    peaEligible: false,
    peaSource: 'bourse.fortuneo.fr',
    isBroadIndex: true,
  }),
  cto({
    isin: 'IE00BKM4GZ66',
    eodhd: 'EMIM.AS',
    name: 'iShares Core MSCI EM IMI UCITS ETF USD (Acc)',
    calendar: 'XAMS',
    distribution: 'accumulating',
    peaEligible: false,
    peaSource: 'bourse.fortuneo.fr',
    isBroadIndex: true,
  }),
  cto({
    isin: 'IE00B0M63284',
    eodhd: 'IPRP.AS',
    name: 'iShares European Property Yield UCITS ETF EUR (Dist)',
    calendar: 'XAMS',
    assetClass: 'real_estate',
    distribution: 'distributing',
    peaEligible: false,
    peaSource: 'bourse.fortuneo.fr',
    isBroadIndex: false,
  }),
  cto({
    isin: 'IE00BDBRDM35',
    eodhd: 'EUNA.XETRA',
    name: 'iShares Core Global Aggregate Bond UCITS ETF EUR Hedged (Acc)',
    calendar: 'XETR',
    assetClass: 'bond',
    distribution: 'accumulating',
    peaEligible: false,
    peaSource: STRUCTURAL,
    isBroadIndex: true,
  }),
  cto({
    isin: 'IE00B4WXJJ64',
    eodhd: 'IEGA.AS',
    name: 'iShares Core € Govt Bond UCITS ETF EUR (Dist)',
    calendar: 'XAMS',
    assetClass: 'bond',
    distribution: 'distributing',
    peaEligible: false,
    peaSource: STRUCTURAL,
    isBroadIndex: true,
  }),
  cto({
    isin: 'IE00B14X4Q57',
    eodhd: 'IBGS.AS',
    name: 'iShares € Govt Bond 1-3yr UCITS ETF EUR (Dist)',
    calendar: 'XAMS',
    assetClass: 'bond',
    distribution: 'distributing',
    peaEligible: false,
    peaSource: STRUCTURAL,
    isBroadIndex: true,
  }),
  cto({
    isin: 'IE00B3F81R35',
    eodhd: 'IEAC.AS',
    name: 'iShares Core € Corp Bond UCITS ETF EUR (Dist)',
    calendar: 'XAMS',
    assetClass: 'bond',
    distribution: 'distributing',
    peaEligible: false,
    peaSource: STRUCTURAL,
    isBroadIndex: true,
  }),
  cto({
    isin: 'LU0290358497',
    eodhd: 'XEON.XETRA',
    name: 'Xtrackers II EUR Overnight Rate Swap UCITS ETF 1C',
    calendar: 'XETR',
    assetClass: 'money_market',
    distribution: 'accumulating',
    peaEligible: false,
    peaSource: STRUCTURAL,
    isBroadIndex: false,
    note: '€STR money-market proxy (swap on the overnight rate).',
  }),
  cto({
    isin: 'DE000A0S9GB0',
    eodhd: '4GLD.XETRA',
    name: 'Xetra-Gold (physically backed gold ETC)',
    calendar: 'XETR',
    assetClass: 'other',
    distribution: 'none',
    peaEligible: false,
    peaSource: STRUCTURAL,
    isinSource: JUSTETF,
    isBroadIndex: false,
    note: 'ETC (exchange-traded commodity), modelled as kind etf. Amundi Physical Gold (GOLD.PA) was not used: its listing was observed quoted in USD.',
  }),

  // Research proxies — indices, never tradable.
  index('GSPC', 'GSPC.INDX', 'S&P 500 (price)', 'USD', 'XNYS', 'price'),
  index('SP500TR', 'SP500TR.INDX', 'S&P 500 Total Return', 'USD', 'XNYS', 'total_return'),
  index('STOXX50E', 'STOXX50E.INDX', 'EURO STOXX 50 (price)', 'EUR', 'XETR', 'price'),
  index('FCHI', 'FCHI.INDX', 'CAC 40 (price)', 'EUR', 'XPAR', 'price'),
  index(
    'GDAXI',
    'GDAXI.INDX',
    'DAX (performance index, dividends reinvested)',
    'EUR',
    'XETR',
    'total_return'
  ),
  index('N225', 'N225.INDX', 'Nikkei 225 (price)', 'JPY', 'XTKS', 'price'),
  index('VIX', 'VIX.INDX', 'Cboe Volatility Index', 'USD', 'XNYS', 'volatility', false),

  // Crypto — EUR spot, Binance primary, Kraken cross-check.
  crypto('BTC', 'Bitcoin', 'crypto', { binance: { symbol: 'BTCEUR' }, kraken: 'XBTEUR' }),
  crypto('ETH', 'Ether', 'crypto', { binance: { symbol: 'ETHEUR' }, kraken: 'ETHEUR' }),
  crypto('SOL', 'Solana', 'crypto', { binance: { symbol: 'SOLEUR' }, kraken: 'SOLEUR' }),
  crypto(
    'USDC',
    'USD Coin (in EUR)',
    'stablecoin',
    { binance: { symbol: 'EURUSDC', invert: true }, kraken: 'USDCEUR' },
    'Binance lists EUR/USDC only: bars are inverted.'
  ),
  crypto(
    'EURC',
    'Euro Coin (Circle)',
    'stablecoin',
    { kraken: 'EURCEUR' },
    'Not listed on Binance (exchangeInfo, 2026-10-21): Kraken only, last 720 days.'
  ),
]

/** The engine record of an entry; null if its calendar is unknown to the finance engine. */
export const toMarketInstrument = (entry: UniverseEntry): MarketInstrument | null => {
  if (!isEngineCalendar(entry.calendar)) return null
  return {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    assetClass: entry.assetClass,
    currency: entry.currency,
    calendar: entry.calendar,
    distribution: entry.distribution,
    isBroadIndex: entry.isBroadIndex,
    peaEligible: entry.peaEligible,
    listedFrom: null,
    tradable: entry.tradable,
  }
}

/**
 * EDGAR registrants followed for the knowledge graph: the largest MSCI World
 * constituents (US). Names as returned by the submissions API on 2026-10-21.
 */
export const SEC_WATCHLIST: readonly { cik: string; name: string }[] = [
  { cik: '0000320193', name: 'Apple Inc.' },
  { cik: '0000789019', name: 'MICROSOFT CORP' },
  { cik: '0001045810', name: 'NVIDIA CORP' },
  { cik: '0001018724', name: 'AMAZON COM INC' },
  { cik: '0001652044', name: 'Alphabet Inc.' },
  { cik: '0001326801', name: 'Meta Platforms, Inc.' },
  { cik: '0001730168', name: 'Broadcom Inc.' },
  { cik: '0001318605', name: 'Tesla, Inc.' },
]
