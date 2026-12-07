import type { VintageQuality } from '@finance-os/finance-engine/market'
import type { MarketDataSource } from './errors'

/**
 * Requirements matrix (AF-03): every data need of the decision stack, its
 * ranked provider candidates and an explicit verdict. Reachability, payload
 * shapes and publication rules were checked from this environment on
 * 2026-10-21; licence verdicts follow the research scan of the same day
 * (docs/finance-os-intelligence/alphafabric/02_RESEARCH.md, Δ1–Δ3). Licence
 * lines paraphrase the providers' terms and are not legal advice. A need
 * without an acceptable source says so: a gap stays visible instead of being
 * filled by a feed whose terms forbid the use.
 */

/**
 * How trustworthy the release instant of a record is: the engine's
 * {@link VintageQuality} plus two cases specific to market data.
 */
export type PitQuality =
  | VintageQuality
  /** The provider stamps the instant itself (EDGAR acceptance, kline close). */
  | 'exact_timestamp'
  /** Instant from a documented publication schedule; values are not revised. */
  | 'schedule_rule'
  | 'not_applicable'

export type CandidateStatus =
  /** Adapter exists, needs no paid key, and was run against the live provider. */
  | {
      kind: 'implemented'
      source: MarketDataSource | 'external-investments' | 'powens' | 'news-ingestion'
      module: string
    }
  /** Adapter exists and is tested on recorded payloads; it runs only with a paid key. */
  | { kind: 'configurable_paid'; source: 'eodhd'; env: 'EODHD_API_KEY'; reason: string }
  /** The provider's terms forbid the automated collection or storage this need implies. */
  | { kind: 'not_permitted'; reason: string }
  /** Free, permitted and feasible, not built yet. */
  | { kind: 'not_implemented'; reason: string }
  /** Unreachable from this environment, or a cost far beyond a household budget. */
  | { kind: 'unavailable'; reason: string }

export type ProviderCandidate = {
  provider: string
  licence: string
  cost: string
  pitQuality: PitQuality
  /** Expected delay between the world event and the record being fetchable. */
  freshness: string
  status: CandidateStatus
}

export type DataNeed =
  | 'total_return_prices'
  | 'ohlcv'
  | 'bid_ask_or_cost_proxy'
  | 'fx'
  | 'corporate_actions'
  | 'pit_fundamentals'
  | 'earnings_calendar'
  | 'analyst_revisions'
  | 'macro_vintages'
  | 'rates_yields'
  | 'indices'
  | 'crypto_spot'
  | 'platform_data'
  | 'primary_filings'
  | 'timestamped_news'

export type Requirement = {
  need: DataNeed
  description: string
  /** Candidates, best first. */
  candidates: readonly ProviderCandidate[]
  /**
   * `covered`: a free implemented source; `paid_key`: covered once
   * EODHD_API_KEY is configured (manual import meanwhile); `partial`: part of
   * the need only; `none`: nothing acceptable.
   */
  coverage: 'covered' | 'paid_key' | 'partial' | 'none'
  /** What remains missing, said plainly. */
  gap: string | null
}

const ECB_TERMS = 'ECB statistics reuse policy: free reuse with source attribution'
const BINANCE_TERMS = 'Binance Terms of Use: public market data, no redistribution of raw data'
const KRAKEN_TERMS = 'Kraken public API: free, no redistribution'
const SEC_TERMS = 'US government public data; fair access: declared User-Agent, ≤ 10 requests/s'
const EODHD_TERMS =
  'EODHD personal plan: automated retrieval and private storage allowed; no redistribution'
const EODHD_COST = 'about 200 EUR/year (All-World EOD, 2026-10-21 research scan)'
const MANUAL_TERMS = 'owner-downloaded file, under the terms of its own source (issuer, broker)'
const YAHOO_NOT_PERMITTED: CandidateStatus = {
  kind: 'not_permitted',
  reason:
    'Yahoo Terms forbid automated collection "for any purpose without express prior permission" and building a database (research scan Δ1)',
}
const FRED_NOT_PERMITTED: CandidateStatus = {
  kind: 'not_permitted',
  reason:
    'FRED/ALFRED API terms (2024-06-18) forbid storing, caching or archiving the data and ML training (research scan Δ2)',
}

const implemented = (source: MarketDataSource, module: string): CandidateStatus => ({
  kind: 'implemented',
  source,
  module: `packages/market-data/src/${module}`,
})

const eodhd = (reason: string): CandidateStatus => ({
  kind: 'configurable_paid',
  source: 'eodhd',
  env: 'EODHD_API_KEY',
  reason,
})

const manualCsv = (pitQuality: PitQuality, freshness: string): ProviderCandidate => ({
  provider: 'manual_csv (owner download: issuer NAV history, broker export)',
  licence: MANUAL_TERMS,
  cost: 'free, manual',
  pitQuality,
  freshness,
  status: implemented('manual_csv', 'manual-import.ts'),
})

export const REQUIREMENTS: readonly Requirement[] = [
  {
    need: 'total_return_prices',
    description:
      'Daily total return of every universe ETF/ETC, rebuilt at the cutoff from raw closes, splits and dividends (AF-02)',
    candidates: [
      {
        provider: 'eodhd',
        licence: EODHD_TERMS,
        cost: EODHD_COST,
        pitQuality: 'schedule_rule',
        freshness: 'D+0 evening',
        status: eodhd(
          'raw OHLC + splits + dividends with declaration dates; adapter tested on recorded payloads, no key in this environment'
        ),
      },
      manualCsv('schedule_rule', 'when the owner imports'),
      {
        provider: 'yahoo_chart',
        licence: 'Yahoo Terms of Service',
        cost: 'free',
        pitQuality: 'schedule_rule',
        freshness: 'D+0',
        status: YAHOO_NOT_PERMITTED,
      },
      {
        provider: 'stooq',
        licence: 'terms unclear',
        cost: 'free',
        pitQuality: 'schedule_rule',
        freshness: 'D+0',
        status: { kind: 'unavailable', reason: 'HTTP 403 from this environment (2026-10-21)' },
      },
    ],
    coverage: 'paid_key',
    gap: 'Without EODHD_API_KEY no listed-fund price is collected automatically: only owner-imported CSVs. Upstream corrections are not versioned by the provider.',
  },
  {
    need: 'ohlcv',
    description:
      'Daily open/high/low/close/volume for cost proxies, regimes and data-quality checks',
    candidates: [
      {
        provider: 'eodhd',
        licence: EODHD_TERMS,
        cost: EODHD_COST,
        pitQuality: 'schedule_rule',
        freshness: 'D+0 evening',
        status: eodhd('raw OHLC, split-adjusted volume'),
      },
      {
        provider: 'binance_public',
        licence: BINANCE_TERMS,
        cost: 'free',
        pitQuality: 'exact_timestamp',
        freshness: 'kline close + 1 min (00:01 UTC)',
        status: implemented('binance_public', 'providers/binance-public.ts'),
      },
      {
        provider: 'yahoo_chart',
        licence: 'Yahoo Terms of Service',
        cost: 'free',
        pitQuality: 'schedule_rule',
        freshness: 'D+0',
        status: YAHOO_NOT_PERMITTED,
      },
    ],
    coverage: 'paid_key',
    gap: 'Listed-fund OHLCV needs the EODHD key; crypto is covered by Binance.',
  },
  {
    need: 'bid_ask_or_cost_proxy',
    description: 'Spread or transaction-cost estimate per instrument for the cost model',
    candidates: [
      {
        provider: 'OHLC spread estimator (Abdi–Ranaldo 2017, Corwin–Schultz 2012) on EODHD bars',
        licence: EODHD_TERMS,
        cost: EODHD_COST,
        pitQuality: 'schedule_rule',
        freshness: 'D+0',
        status: {
          kind: 'not_implemented',
          reason: 'derivable from OHLC; the estimator belongs to the finance-engine cost model',
        },
      },
      {
        provider: 'binance_public bookTicker',
        licence: BINANCE_TERMS,
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: 'live, no history',
        status: {
          kind: 'not_implemented',
          reason: 'current quote only: history accrues only from the day Finance-OS polls it',
        },
      },
      {
        provider: 'Deutsche Börse Xetra liquidity / ETF spread statistics',
        licence: 'public download, reuse terms unverified',
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: 'monthly',
        status: {
          kind: 'not_implemented',
          reason: 'monthly aggregate per product, PDF/XLS formats; terms to check first',
        },
      },
      {
        provider: 'historical quotes (LSEG Tick History, Bloomberg)',
        licence: 'commercial',
        cost: 'thousands EUR/year',
        pitQuality: 'exact_timestamp',
        freshness: 'tick',
        status: { kind: 'unavailable', reason: 'cost far beyond a household budget' },
      },
    ],
    coverage: 'none',
    gap: 'No acceptable source of historical bid/ask for EU ETFs: costs must be modelled (fixed bps per product class or an OHLC estimator) and labelled as such.',
  },
  {
    need: 'fx',
    description: 'Daily EUR cross rates to value USD/JPY/GBP/CHF instruments',
    candidates: [
      {
        provider: 'ecb',
        licence: ECB_TERMS,
        cost: 'free',
        pitQuality: 'schedule_rule',
        freshness: 'D+0 ~16:00 CET (TARGET days)',
        status: implemented('ecb', 'providers/ecb.ts'),
      },
      {
        provider: 'fred (H.10)',
        licence: 'FRED API terms',
        cost: 'free',
        pitQuality: 'assumed_lag',
        freshness: 'weekly release',
        status: FRED_NOT_PERMITTED,
      },
    ],
    coverage: 'covered',
    gap: 'Reference rates are a 14:10 CET fixing, not a tradeable close: intraday mismatch with US closes.',
  },
  {
    need: 'corporate_actions',
    description: 'Dividends, splits and delistings with their own availableAt',
    candidates: [
      {
        provider: 'eodhd',
        licence: EODHD_TERMS,
        cost: EODHD_COST,
        pitQuality: 'true_vintage',
        freshness: 'declaration date provided',
        status: eodhd('dividends with declaration dates (unadjusted amounts), splits'),
      },
      manualCsv('assumed_lag', 'when the owner imports (declaration date optional)'),
      {
        provider: 'yahoo_chart',
        licence: 'Yahoo Terms of Service',
        cost: 'free',
        pitQuality: 'assumed_lag',
        freshness: 'ex-date',
        status: YAHOO_NOT_PERMITTED,
      },
    ],
    coverage: 'paid_key',
    gap: 'No free delisting feed: a fund closure is only seen when bars stop. Dividends paid in another currency than the listing are rejected, not converted.',
  },
  {
    need: 'pit_fundamentals',
    description:
      'As-filed company fundamentals (look-through and knowledge graph; the household holds funds)',
    candidates: [
      {
        provider: 'sec_edgar XBRL companyfacts',
        licence: SEC_TERMS,
        cost: 'free',
        pitQuality: 'true_vintage',
        freshness: 'filing acceptance',
        status: {
          kind: 'not_implemented',
          reason: 'each fact carries its filing date and accession; US issuers only',
        },
      },
      {
        provider: 'filings.xbrl.org (ESEF)',
        licence: 'XBRL International open data',
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: 'days after filing',
        status: { kind: 'not_implemented', reason: 'EU annual reports only, uneven coverage' },
      },
      {
        provider: 'eodhd fundamentals',
        licence: EODHD_TERMS,
        cost: 'higher plan',
        pitQuality: 'first_seen',
        freshness: 'restated values',
        status: {
          kind: 'unavailable',
          reason: 'restated, not as-filed: not point-in-time; not in the EOD plan',
        },
      },
    ],
    coverage: 'none',
    gap: 'No point-in-time fundamentals implemented; for EU issuers no free as-filed source with full coverage exists.',
  },
  {
    need: 'earnings_calendar',
    description: 'Earnings release instants of look-through constituents',
    candidates: [
      {
        provider: 'sec_edgar 8-K item 2.02 acceptance',
        licence: SEC_TERMS,
        cost: 'free',
        pitQuality: 'exact_timestamp',
        freshness: 'at release (ex post)',
        status: implemented('sec_edgar', 'providers/sec-edgar.ts'),
      },
      {
        provider: 'eodhd earnings calendar',
        licence: EODHD_TERMS,
        cost: 'higher plan',
        pitQuality: 'first_seen',
        freshness: 'forward',
        status: { kind: 'unavailable', reason: 'not in the EOD plan' },
      },
      {
        provider: 'Yahoo / Nasdaq earnings pages',
        licence: 'website terms',
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: 'forward',
        status: {
          kind: 'not_permitted',
          reason: 'HTML scraping of pages whose terms forbid automated collection',
        },
      },
    ],
    coverage: 'partial',
    gap: 'No acceptable forward earnings calendar; only ex-post US release instants from EDGAR.',
  },
  {
    need: 'analyst_revisions',
    description: 'Consensus estimate revisions',
    candidates: [
      {
        provider: 'LSEG I/B/E/S, FactSet, S&P Capital IQ',
        licence: 'commercial',
        cost: 'thousands EUR/year',
        pitQuality: 'true_vintage',
        freshness: 'daily',
        status: { kind: 'unavailable', reason: 'cost far beyond a household budget' },
      },
      {
        provider: 'Yahoo quoteSummary earningsTrend',
        licence: 'Yahoo Terms of Service',
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: 'snapshot',
        status: YAHOO_NOT_PERMITTED,
      },
    ],
    coverage: 'none',
    gap: 'No acceptable source: any revision signal is out of scope.',
  },
  {
    need: 'macro_vintages',
    description: 'Macro series as known at each date (true vintages)',
    candidates: [
      {
        provider: 'ECB real-time database (RTD dataflow)',
        licence: ECB_TERMS,
        cost: 'free',
        pitQuality: 'true_vintage',
        freshness: 'per release',
        status: {
          kind: 'not_implemented',
          reason: 'euro-area vintages in the ECB portal; mapping not built',
        },
      },
      {
        provider: 'ecb (HICP, latest revised)',
        licence: ECB_TERMS,
        cost: 'free',
        pitQuality: 'assumed_lag',
        freshness: 'monthly',
        status: implemented('ecb', 'providers/ecb.ts'),
      },
      {
        provider: 'BLS / BEA public APIs (US CPI, payrolls)',
        licence: 'US government public data',
        cost: 'free (key optional)',
        pitQuality: 'assumed_lag',
        freshness: 'release day',
        status: {
          kind: 'not_implemented',
          reason: 'US macro not yet needed by the euro household',
        },
      },
      {
        provider: 'fred / ALFRED',
        licence: 'FRED API terms',
        cost: 'free with key',
        pitQuality: 'true_vintage',
        freshness: 'release day',
        status: FRED_NOT_PERMITTED,
      },
    ],
    coverage: 'partial',
    gap: 'Only euro-area HICP, latest revised with an assumed lag (revision bias); no true vintage source is wired.',
  },
  {
    need: 'rates_yields',
    description: '€STR, euro AAA curve, US Treasuries, credit spreads',
    candidates: [
      {
        provider: 'ecb (€STR, AAA spot curve 1–30Y)',
        licence: ECB_TERMS,
        cost: 'free',
        pitQuality: 'schedule_rule',
        freshness: '€STR T+1 09:00 CET, curve T+1 12:00 CET',
        status: implemented('ecb', 'providers/ecb.ts'),
      },
      {
        provider: 'US Treasury daily par yield curve (home.treasury.gov)',
        licence: 'US government public data',
        cost: 'free',
        pitQuality: 'schedule_rule',
        freshness: 'D+0 evening',
        status: { kind: 'not_implemented', reason: 'public domain; reachability not yet checked' },
      },
      {
        provider: 'fred (DGS*, T10Y2Y, ICE BofA OAS)',
        licence: 'FRED API terms; ICE BofA: personal use',
        cost: 'free',
        pitQuality: 'assumed_lag',
        freshness: 'T+1',
        status: FRED_NOT_PERMITTED,
      },
    ],
    coverage: 'partial',
    gap: 'Euro rates covered; US Treasuries and credit spreads (ICE BofA OAS) have no permitted source wired.',
  },
  {
    need: 'indices',
    description: 'Long-history index levels as research proxies',
    candidates: [
      {
        provider: 'eodhd (INDX)',
        licence: EODHD_TERMS,
        cost: EODHD_COST,
        pitQuality: 'schedule_rule',
        freshness: 'D+0 evening',
        status: eodhd('index symbols unverified until a keyed run'),
      },
      {
        provider: 'MSCI end-of-day index levels',
        licence: 'MSCI terms: no automated retrieval or storage without licence',
        cost: 'licence',
        pitQuality: 'schedule_rule',
        freshness: 'D+1',
        status: { kind: 'not_permitted', reason: 'licence forbids automated use' },
      },
      {
        provider: 'yahoo_chart',
        licence: 'Yahoo Terms of Service',
        cost: 'free',
        pitQuality: 'schedule_rule',
        freshness: 'D+0',
        status: YAHOO_NOT_PERMITTED,
      },
    ],
    coverage: 'paid_key',
    gap: 'No free permitted index history; price indices carry no dividends.',
  },
  {
    need: 'crypto_spot',
    description: 'Daily EUR prices of BTC, ETH, SOL and stablecoins',
    candidates: [
      {
        provider: 'binance_public',
        licence: BINANCE_TERMS,
        cost: 'free',
        pitQuality: 'exact_timestamp',
        freshness: '00:01 UTC',
        status: implemented('binance_public', 'providers/binance-public.ts'),
      },
      {
        provider: 'kraken_public (cross-check, EURC)',
        licence: KRAKEN_TERMS,
        cost: 'free',
        pitQuality: 'exact_timestamp',
        freshness: '00:01 UTC, last 720 days',
        status: implemented('kraken_public', 'providers/kraken-public.ts'),
      },
    ],
    coverage: 'covered',
    gap: 'EURC has no Binance market: Kraken only, about two years.',
  },
  {
    need: 'platform_data',
    description: 'Holdings, trades, fees and cash at the household platforms',
    candidates: [
      {
        provider: 'IBKR Flex + Binance signed read-only GET allowlist',
        licence: 'account owner data',
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: 'per sync (trades carry execution timestamps)',
        status: {
          kind: 'implemented',
          source: 'external-investments',
          module: 'packages/external-investments',
        },
      },
      {
        provider: 'Powens bank aggregation',
        licence: 'Powens contract',
        cost: 'existing subscription',
        pitQuality: 'first_seen',
        freshness: 'per sync',
        status: { kind: 'implemented', source: 'powens', module: 'packages/powens' },
      },
    ],
    coverage: 'covered',
    gap: null,
  },
  {
    need: 'primary_filings',
    description: 'Primary-source filings with exact public instants (knowledge graph evidence)',
    candidates: [
      {
        provider: 'sec_edgar submissions',
        licence: SEC_TERMS,
        cost: 'free',
        pitQuality: 'exact_timestamp',
        freshness: 'acceptance (corrected JSON clock)',
        status: implemented('sec_edgar', 'providers/sec-edgar.ts'),
      },
      {
        provider: 'AMF BDIF (France)',
        licence: 'AMF open data',
        cost: 'free',
        pitQuality: 'exact_timestamp',
        freshness: 'publication',
        status: { kind: 'not_implemented', reason: 'reachable; adapter not built' },
      },
      {
        provider: 'ESMA registers',
        licence: 'ESMA open data',
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: 'daily',
        status: { kind: 'not_implemented', reason: 'reachable; adapter not built' },
      },
    ],
    coverage: 'partial',
    gap: 'US filings only; French/EU primary filings not wired.',
  },
  {
    need: 'timestamped_news',
    description: 'News with publication instants for the claim pipeline',
    candidates: [
      {
        provider: 'existing news ingestion (ECB/Fed RSS, SEC, HN, Bluesky, X)',
        licence: 'per source',
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: 'per refresh',
        status: {
          kind: 'implemented',
          source: 'news-ingestion',
          module: 'apps/api/src/routes/dashboard/services/providers',
        },
      },
      {
        provider: 'gdelt',
        licence: 'GDELT open data',
        cost: 'free',
        pitQuality: 'first_seen',
        freshness: '15 min',
        status: { kind: 'unavailable', reason: 'HTTP 429 from this environment (2026-10-21)' },
      },
    ],
    coverage: 'partial',
    gap: 'News timestamps are publisher-declared or first-seen, never verified; the news_article table is mutable (claim matrix §3).',
  },
]

export const requirementFor = (need: DataNeed) => {
  const requirement = REQUIREMENTS.find(row => row.need === need)
  if (!requirement) throw new RangeError(`unknown data need: ${need}`)
  return requirement
}
