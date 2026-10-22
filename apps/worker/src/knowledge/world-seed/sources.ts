/**
 * Dated sources of the world seed. Every seeded statement names one of them;
 * its `availableAt` is when the source was public (a publication instant, the
 * GLEIF golden-copy instant, or for a page without a date the instant it was
 * retrieved, an upper bound). A date-only publication is dated at the end of
 * the publisher's day, so the seed never claims a fact earlier than it was
 * public.
 */

export type SeedSourceId =
  | 'gleif-golden-copy'
  | 'sec-company-tickers'
  | 'eia-hormuz-2025'
  | 'eia-red-sea-2023'
  | 'eia-malacca-2017'
  | 'xetra-gold-issuer'
  | 'research-universe'
  | 'iso-standards'
  | 'regulators'

export type SeedSource = {
  readonly id: SeedSourceId
  readonly title: string
  readonly url: string
  readonly publisher: string
  /** When the content was public (see above). */
  readonly availableAt: string
  readonly retrievedAt: string
  readonly licence: string
  /** Same publisher = same group: corroboration needs different groups. */
  readonly independenceGroup: string
  readonly sourceKind: 'register' | 'document' | 'curated'
}

const RETRIEVED = '2026-10-21T21:15:00.000Z'

export const SEED_SOURCES: Readonly<Record<SeedSourceId, SeedSource>> = {
  'gleif-golden-copy': {
    id: 'gleif-golden-copy',
    title:
      'GLEIF LEI records API, golden copy of 2026-10-21 08:00 UTC (filter[isin], fund-manager, legal name)',
    url: 'https://api.gleif.org/api/v1/lei-records',
    publisher: 'Global Legal Entity Identifier Foundation',
    availableAt: '2026-10-21T08:00:00.000Z',
    retrievedAt: RETRIEVED,
    licence: 'CC0 1.0 (GLEIF LEI data terms of use)',
    independenceGroup: 'gleif.org',
    sourceKind: 'register',
  },
  'sec-company-tickers': {
    id: 'sec-company-tickers',
    title: 'SEC EDGAR company tickers file (CIK, ticker, name)',
    url: 'https://www.sec.gov/files/company_tickers.json',
    publisher: 'U.S. Securities and Exchange Commission',
    availableAt: RETRIEVED,
    retrievedAt: RETRIEVED,
    licence: 'U.S. government work, public domain',
    independenceGroup: 'sec.gov',
    sourceKind: 'register',
  },
  'eia-hormuz-2025': {
    id: 'eia-hormuz-2025',
    title:
      'EIA Today in Energy: Amid regional conflict, the Strait of Hormuz remains critical oil chokepoint',
    url: 'https://www.eia.gov/todayinenergy/detail.php?id=65504',
    publisher: 'U.S. Energy Information Administration',
    // Published 2025-06-16 (date only): end of that day in Washington (EDT).
    availableAt: '2025-06-17T03:59:59.000Z',
    retrievedAt: RETRIEVED,
    licence: 'U.S. government work, public domain',
    independenceGroup: 'eia.gov',
    sourceKind: 'document',
  },
  'eia-red-sea-2023': {
    id: 'eia-red-sea-2023',
    title:
      'EIA Today in Energy: Red Sea chokepoints are critical for international oil and natural gas flows',
    url: 'https://www.eia.gov/todayinenergy/detail.php?id=61025',
    publisher: 'U.S. Energy Information Administration',
    // Published 2023-12-04 (date only): end of that day in Washington (EST).
    availableAt: '2023-12-05T04:59:59.000Z',
    retrievedAt: RETRIEVED,
    licence: 'U.S. government work, public domain',
    independenceGroup: 'eia.gov',
    sourceKind: 'document',
  },
  'eia-malacca-2017': {
    id: 'eia-malacca-2017',
    title:
      'EIA Today in Energy: The Strait of Malacca, a key oil trade chokepoint, links the Indian and Pacific Oceans',
    url: 'https://www.eia.gov/todayinenergy/detail.php?id=32452',
    publisher: 'U.S. Energy Information Administration',
    // Published 2017-08-11 (date only): end of that day in Washington (EDT).
    availableAt: '2017-08-12T03:59:59.000Z',
    retrievedAt: RETRIEVED,
    licence: 'U.S. government work, public domain',
    independenceGroup: 'eia.gov',
    sourceKind: 'document',
  },
  'xetra-gold-issuer': {
    id: 'xetra-gold-issuer',
    title: 'Xetra-Gold product page of the issuer, Deutsche Börse Commodities GmbH (undated page)',
    url: 'https://www.xetra-gold.com/en/',
    publisher: 'Deutsche Börse Commodities GmbH',
    availableAt: RETRIEVED,
    retrievedAt: RETRIEVED,
    licence: 'issuer website, quoted for provenance only',
    independenceGroup: 'xetra-gold.com',
    sourceKind: 'document',
  },
  'research-universe': {
    id: 'research-universe',
    title:
      'Finance-OS curated research universe (packages/market-data/src/universe.ts, commit 0406144)',
    url: 'repo:packages/market-data/src/universe.ts',
    publisher: 'Finance-OS curation (listings, ISINs, PEA eligibility verified 2026-10-21)',
    // Commit time of the curation: the facts were verified before it.
    availableAt: '2026-10-21T20:33:56.000Z',
    retrievedAt: '2026-10-21T20:33:56.000Z',
    licence: 'own curation; no provider price kept',
    independenceGroup: 'finance-os-curation',
    sourceKind: 'curated',
  },
  'iso-standards': {
    id: 'iso-standards',
    title:
      'ISO 3166-1 alpha-2 country codes, ISO 4217 currency codes, ISO 10383 market identifier codes, ISO 6166 ISIN prefix rule',
    url: 'https://www.iso20022.org/market-identifier-codes',
    publisher: 'ISO (MIC registration authority: SWIFT)',
    availableAt: RETRIEVED,
    retrievedAt: RETRIEVED,
    licence: 'code lists, facts',
    independenceGroup: 'iso',
    sourceKind: 'curated',
  },
  regulators: {
    id: 'regulators',
    title: 'Financial supervisors named by their official websites',
    url: 'repo:apps/worker/src/knowledge/world-seed/data.ts',
    publisher: 'Finance-OS curation',
    availableAt: RETRIEVED,
    retrievedAt: RETRIEVED,
    licence: 'names and official URLs, facts',
    independenceGroup: 'finance-os-curation',
    sourceKind: 'curated',
  },
}
