/**
 * Content of the world seed. Every value here was read from the source it
 * names (`sources.ts`) on 2026-10-21; nothing is estimated. What could not be
 * verified is absent, with the reason:
 *
 * - Fund managers: only for the 13 universe ISINs that GLEIF's ISIN-to-LEI
 *   mapping knows (golden copy 2026-10-21). The 13 others have no mapping
 *   (GLEIF documents that only "early mover" numbering agencies contribute);
 *   their issuer is left unknown rather than guessed from a brand name.
 * - Index look-through weights: none. The official factsheets that publish
 *   country and sector weights (MSCI, S&P Dow Jones Indices, STOXX, FTSE
 *   Russell, and the ETF issuers that reproduce them) forbid reproducing or
 *   storing their data without a licence, so no weight is seeded. The graph
 *   still carries every fund's tracked index, and look-through works on any
 *   weight later added from a licence-clean source.
 */

export const COUNTRIES: ReadonlyArray<{ code: string; name: string }> = [
  { code: 'FR', name: 'France' },
  { code: 'LU', name: 'Luxembourg' },
  { code: 'IE', name: 'Ireland' },
  { code: 'DE', name: 'Germany' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'US', name: 'United States' },
  { code: 'JP', name: 'Japan' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'IT', name: 'Italy' },
]

export const CURRENCIES: ReadonlyArray<{ code: string; name: string }> = [
  { code: 'EUR', name: 'Euro' },
  { code: 'USD', name: 'US Dollar' },
  { code: 'JPY', name: 'Yen' },
]

export const REGULATORS: ReadonlyArray<{
  id: string
  acronym: string
  name: string
  /** ISO country, or `EU` for a Union body. */
  jurisdiction: string
  url: string
}> = [
  {
    id: 'regulator:AMF',
    acronym: 'AMF',
    name: 'Autorité des marchés financiers',
    jurisdiction: 'FR',
    url: 'https://www.amf-france.org',
  },
  {
    id: 'regulator:ACPR',
    acronym: 'ACPR',
    name: 'Autorité de contrôle prudentiel et de résolution',
    jurisdiction: 'FR',
    url: 'https://acpr.banque-france.fr',
  },
  {
    id: 'regulator:ESMA',
    acronym: 'ESMA',
    name: 'European Securities and Markets Authority',
    jurisdiction: 'EU',
    url: 'https://www.esma.europa.eu',
  },
  {
    id: 'regulator:ECB',
    acronym: 'ECB',
    name: 'European Central Bank',
    jurisdiction: 'EU',
    url: 'https://www.ecb.europa.eu',
  },
  {
    id: 'regulator:SEC',
    acronym: 'SEC',
    name: 'U.S. Securities and Exchange Commission',
    jurisdiction: 'US',
    url: 'https://www.sec.gov',
  },
  {
    id: 'regulator:FCA',
    acronym: 'FCA',
    name: 'Financial Conduct Authority',
    jurisdiction: 'GB',
    url: 'https://www.fca.org.uk',
  },
  {
    id: 'regulator:BaFin',
    acronym: 'BaFin',
    name: 'Bundesanstalt für Finanzdienstleistungsaufsicht',
    jurisdiction: 'DE',
    url: 'https://www.bafin.de',
  },
  {
    id: 'regulator:CONSOB',
    acronym: 'CONSOB',
    name: 'Commissione Nazionale per le Società e la Borsa',
    jurisdiction: 'IT',
    url: 'https://www.consob.it',
  },
  {
    id: 'regulator:CBI',
    acronym: 'CBI',
    name: 'Central Bank of Ireland',
    jurisdiction: 'IE',
    url: 'https://www.centralbank.ie',
  },
  {
    id: 'regulator:CSSF',
    acronym: 'CSSF',
    name: 'Commission de Surveillance du Secteur Financier',
    jurisdiction: 'LU',
    url: 'https://www.cssf.lu',
  },
]

/** Exchanges of the universe's listings (ISO 10383 operating MICs) and their country. */
export const VENUES: ReadonlyArray<{ mic: string; name: string; country: string }> = [
  { mic: 'XPAR', name: 'Euronext Paris', country: 'FR' },
  { mic: 'XAMS', name: 'Euronext Amsterdam', country: 'NL' },
  { mic: 'XETR', name: 'Xetra (Deutsche Börse)', country: 'DE' },
]

/** Fund managers and ETC issuers, from GLEIF's `fund-manager` relationship of each mapped ISIN. */
export const FUND_MANAGERS: ReadonlyArray<{
  lei: string
  name: string
  jurisdiction: string
  lastUpdate: string
}> = [
  {
    lei: 'DQ2T0MMUTO0IPF9G9Z35',
    name: 'AMUNDI ASSET MANAGEMENT',
    jurisdiction: 'FR',
    lastUpdate: '2026-10-09T20:13:26Z',
  },
  {
    lei: 'W51AX6427FJZJFPF8H34',
    name: 'BNP PARIBAS ASSET MANAGEMENT EUROPE',
    jurisdiction: 'FR',
    lastUpdate: '2026-02-18T21:09:16Z',
  },
  {
    lei: '5493004330BCAPB3GT42',
    name: 'BLACKROCK ASSET MANAGEMENT IRELAND LIMITED',
    jurisdiction: 'IE',
    lastUpdate: '2026-10-13T07:32:12Z',
  },
  {
    lei: '549300PF53NS4QZ3OH06',
    name: 'VANGUARD GROUP (IRELAND) LIMITED',
    jurisdiction: 'IE',
    lastUpdate: '2026-05-23T09:43:29Z',
  },
  {
    lei: '529900NOE80ZSJXIXI20',
    name: 'Deutsche Börse Commodities GmbH',
    jurisdiction: 'DE',
    lastUpdate: '2026-05-23T06:05:27Z',
  },
]

/**
 * GLEIF ISIN-to-LEI mapping of the universe (`filter[isin]`): the LEI the ISIN
 * belongs to (a fund, an umbrella, or the issuer itself for an ETC) and the
 * manager GLEIF relates it to. Absent ISINs had no mapping on 2026-10-21.
 */
export const GLEIF_ISIN_MAPPINGS: ReadonlyArray<{
  isin: string
  lei: string
  legalName: string
  jurisdiction: string
  category: 'FUND' | 'GENERAL'
  /** The fund manager; null when the ISIN maps to the issuer itself. */
  managerLei: string | null
}> = [
  {
    isin: 'FR001400U5Q4',
    lei: '969500102WKXMCKVTY25',
    legalName: 'AMUNDI PEA MONDE (MSCI WORLD) UCITS ETF',
    jurisdiction: 'FR',
    category: 'FUND',
    managerLei: 'DQ2T0MMUTO0IPF9G9Z35',
  },
  {
    isin: 'FR0011871128',
    lei: '969500YN7BOW09R4DK71',
    legalName: 'AMUNDI PEA S&P 500 UCITS ETF',
    jurisdiction: 'FR',
    category: 'FUND',
    managerLei: 'DQ2T0MMUTO0IPF9G9Z35',
  },
  {
    isin: 'FR0011550185',
    lei: '969500M16QGQY5B5T207',
    legalName: 'BNP PARIBAS EASY S&P 500 UCITS ETF',
    jurisdiction: 'FR',
    category: 'FUND',
    managerLei: 'W51AX6427FJZJFPF8H34',
  },
  {
    isin: 'FR0011871110',
    lei: '969500L603JJVEZZ0318',
    legalName: 'AMUNDI PEA NASDAQ-100 UCITS ETF',
    jurisdiction: 'FR',
    category: 'FUND',
    managerLei: 'DQ2T0MMUTO0IPF9G9Z35',
  },
  {
    isin: 'FR0013412020',
    lei: '9695006GJ9V2W80TZM57',
    legalName: 'AMUNDI PEA EMERGENT (MSCI EMERGING) ESG TRANSITION UCITS ETF',
    jurisdiction: 'FR',
    category: 'FUND',
    managerLei: 'DQ2T0MMUTO0IPF9G9Z35',
  },
  {
    isin: 'FR0013412012',
    lei: '969500TZHWHYR6S63285',
    legalName: 'AMUNDI PEA ASIE EMERGENTE (MSCI EMERGING ASIA) SCREENED UCITS ETF',
    jurisdiction: 'FR',
    category: 'FUND',
    managerLei: 'DQ2T0MMUTO0IPF9G9Z35',
  },
  {
    isin: 'FR0013411980',
    lei: '9695003TJC7WM5PQJD81',
    legalName: 'AMUNDI PEA JAPON (TOPIX) UCITS ETF',
    jurisdiction: 'FR',
    category: 'FUND',
    managerLei: 'DQ2T0MMUTO0IPF9G9Z35',
  },
  {
    isin: 'FR0007054358',
    lei: '969500E6V09ZKCLMR398',
    legalName: 'AMUNDI EURO STOXX 50 II UCITS ETF',
    jurisdiction: 'FR',
    category: 'FUND',
    managerLei: 'DQ2T0MMUTO0IPF9G9Z35',
  },
  {
    isin: 'IE00B5BMR087',
    lei: '549300Q7FFITMZ2PFZ28',
    legalName: 'ISHARES VII PUBLIC LIMITED COMPANY',
    jurisdiction: 'IE',
    category: 'FUND',
    managerLei: '5493004330BCAPB3GT42',
  },
  {
    isin: 'IE00B3RBWM25',
    lei: '549300SMY5FJN8ZOIC50',
    legalName: 'Vanguard Funds plc',
    jurisdiction: 'IE',
    category: 'FUND',
    managerLei: '549300PF53NS4QZ3OH06',
  },
  {
    isin: 'IE00B4WXJJ64',
    lei: '549300PZLRJB7M8H1057',
    legalName: 'ISHARES III PUBLIC LIMITED COMPANY',
    jurisdiction: 'IE',
    category: 'FUND',
    managerLei: '5493004330BCAPB3GT42',
  },
  {
    isin: 'IE00B3F81R35',
    lei: '549300PZLRJB7M8H1057',
    legalName: 'ISHARES III PUBLIC LIMITED COMPANY',
    jurisdiction: 'IE',
    category: 'FUND',
    managerLei: '5493004330BCAPB3GT42',
  },
  {
    isin: 'DE000A0S9GB0',
    lei: '529900NOE80ZSJXIXI20',
    legalName: 'Deutsche Börse Commodities GmbH',
    jurisdiction: 'DE',
    category: 'GENERAL',
    managerLei: null,
  },
]

/**
 * SEC registrants of `SEC_WATCHLIST`: primary ticker from the SEC tickers file
 * (2026-10-21), LEI from the GLEIF record whose legal name is the
 * registrant's, in a US jurisdiction and ISSUED (unique on 2026-10-21; GLEIF
 * holds no CIK, so the link is by exact legal name).
 */
export const REGISTRANTS: ReadonlyArray<{
  cik: string
  ticker: string
  lei: string
  gleifLegalName: string
  gleifJurisdiction: string
}> = [
  {
    cik: '0000320193',
    ticker: 'AAPL',
    lei: 'HWUPKR0MPOU8FGXBT394',
    gleifLegalName: 'Apple Inc.',
    gleifJurisdiction: 'US-CA',
  },
  {
    cik: '0000789019',
    ticker: 'MSFT',
    lei: 'INR2EJN1ERAN0W5ZP974',
    gleifLegalName: 'MICROSOFT CORPORATION',
    gleifJurisdiction: 'US-WA',
  },
  {
    cik: '0001045810',
    ticker: 'NVDA',
    lei: '549300S4KLFTLO7GSQ80',
    gleifLegalName: 'NVIDIA CORPORATION',
    gleifJurisdiction: 'US-DE',
  },
  {
    cik: '0001018724',
    ticker: 'AMZN',
    lei: 'ZXTILKJKG63JELOEG630',
    gleifLegalName: 'AMAZON.COM, INC.',
    gleifJurisdiction: 'US-DE',
  },
  {
    cik: '0001652044',
    ticker: 'GOOGL',
    lei: '5493006MHB84DD0ZWV18',
    gleifLegalName: 'ALPHABET INC.',
    gleifJurisdiction: 'US-DE',
  },
  {
    cik: '0001326801',
    ticker: 'META',
    lei: 'BQ4BKCS1HXDV9HN80Z93',
    gleifLegalName: 'META PLATFORMS, INC.',
    gleifJurisdiction: 'US-DE',
  },
  {
    cik: '0001730168',
    ticker: 'AVGO',
    lei: '549300WV6GIDOZJTV909',
    gleifLegalName: 'BROADCOM INC.',
    gleifJurisdiction: 'US-DE',
  },
  {
    cik: '0001318605',
    ticker: 'TSLA',
    lei: '54930043XZGB27CTOV49',
    gleifLegalName: 'TESLA, INC.',
    gleifJurisdiction: 'US-TX',
  },
]

/** Indices named by the universe's funds, and the research-proxy ids of the universe that are their levels. */
export const INDICES: ReadonlyArray<{ id: string; name: string; universeIds: readonly string[] }> =
  [
    { id: 'index:msci-world', name: 'MSCI World', universeIds: [] },
    { id: 'index:sp500', name: 'S&P 500', universeIds: ['idx:GSPC', 'idx:SP500TR'] },
    { id: 'index:nasdaq-100', name: 'Nasdaq-100', universeIds: [] },
    { id: 'index:topix', name: 'TOPIX', universeIds: [] },
    { id: 'index:euro-stoxx-50', name: 'EURO STOXX 50', universeIds: ['idx:STOXX50E'] },
    { id: 'index:russell-2000', name: 'Russell 2000', universeIds: [] },
    { id: 'index:stoxx-europe-600', name: 'STOXX Europe 600', universeIds: [] },
    { id: 'index:ftse-all-world', name: 'FTSE All-World', universeIds: [] },
    { id: 'index:msci-em-imi', name: 'MSCI Emerging Markets IMI', universeIds: [] },
    { id: 'index:cac-40', name: 'CAC 40', universeIds: ['idx:FCHI'] },
    { id: 'index:dax', name: 'DAX', universeIds: ['idx:GDAXI'] },
    { id: 'index:nikkei-225', name: 'Nikkei 225', universeIds: ['idx:N225'] },
    { id: 'index:vix', name: 'Cboe Volatility Index', universeIds: ['idx:VIX'] },
  ]

/**
 * Index tracked by each fund whose official share-class name (universe,
 * checked against justETF and the issuer on 2026-10-21) names it. Funds
 * tracking a variant the name does not identify exactly (ESG, screened,
 * property-yield, bond aggregates, the overnight-rate swap) are left out.
 */
export const TRACKED_INDEX_BY_ISIN: Readonly<Record<string, string>> = {
  LU1681043599: 'index:msci-world',
  LU2655993207: 'index:msci-world',
  FR001400U5Q4: 'index:msci-world',
  IE0002XZSHO1: 'index:msci-world',
  IE00B4L5Y983: 'index:msci-world',
  FR0011871128: 'index:sp500',
  FR0011550185: 'index:sp500',
  IE00B5BMR087: 'index:sp500',
  FR0011871110: 'index:nasdaq-100',
  FR0013411980: 'index:topix',
  FR0007054358: 'index:euro-stoxx-50',
  LU1681038672: 'index:russell-2000',
  LU0908500753: 'index:stoxx-europe-600',
  IE00BK5BQT80: 'index:ftse-all-world',
  IE00B3RBWM25: 'index:ftse-all-world',
  IE00BKM4GZ66: 'index:msci-em-imi',
}

export const COMMODITIES: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'commodity:petroleum-liquids', name: 'Crude oil and petroleum liquids' },
  { id: 'commodity:lng', name: 'Liquefied natural gas' },
  { id: 'commodity:gold', name: 'Gold' },
]

export const CHOKEPOINTS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'chokepoint:strait-of-hormuz', name: 'Strait of Hormuz' },
  {
    id: 'chokepoint:red-sea-routes',
    name: 'Red Sea routes (Suez Canal, SUMED pipeline, Bab el-Mandeb)',
  },
  { id: 'chokepoint:strait-of-malacca', name: 'Strait of Malacca' },
]

/**
 * Commodity transit shares, quoted from EIA. `basis` says what the share is
 * of: EIA states them against different totals, and they are never mixed.
 */
export const TRANSITS: ReadonlyArray<{
  commodity: string
  chokepoint: string
  share: number
  basis: string
  period: string
  statedAs: string
  source: 'eia-hormuz-2025' | 'eia-red-sea-2023' | 'eia-malacca-2017'
  quote: string
}> = [
  {
    commodity: 'commodity:petroleum-liquids',
    chokepoint: 'chokepoint:strait-of-hormuz',
    share: 0.2,
    basis: 'global petroleum liquids consumption',
    period: '2024',
    statedAs: 'about 20%',
    source: 'eia-hormuz-2025',
    quote:
      'In 2024, oil flow through the strait averaged 20 million barrels per day (b/d), or the equivalent of about 20% of global petroleum liquids consumption.',
  },
  {
    commodity: 'commodity:lng',
    chokepoint: 'chokepoint:strait-of-hormuz',
    share: 0.2,
    basis: 'global liquefied natural gas trade',
    period: '2024',
    statedAs: 'around one-fifth',
    source: 'eia-hormuz-2025',
    quote:
      'In addition, around one-fifth of global liquefied natural gas trade also transited the Strait of Hormuz in 2024, primarily from Qatar.',
  },
  {
    commodity: 'commodity:petroleum-liquids',
    chokepoint: 'chokepoint:red-sea-routes',
    share: 0.12,
    basis: 'total seaborne-traded oil',
    period: '2023-H1',
    statedAs: 'about 12%',
    source: 'eia-red-sea-2023',
    quote:
      'Total oil shipments via these routes accounted for about 12% of total seaborne-traded oil in the first half of 2023, and liquefied natural gas (LNG) shipments accounted for about 8% of worldwide LNG trade.',
  },
  {
    commodity: 'commodity:lng',
    chokepoint: 'chokepoint:red-sea-routes',
    share: 0.08,
    basis: 'worldwide LNG trade',
    period: '2023-H1',
    statedAs: 'about 8%',
    source: 'eia-red-sea-2023',
    quote:
      'Total oil shipments via these routes accounted for about 12% of total seaborne-traded oil in the first half of 2023, and liquefied natural gas (LNG) shipments accounted for about 8% of worldwide LNG trade.',
  },
  {
    commodity: 'commodity:petroleum-liquids',
    chokepoint: 'chokepoint:strait-of-malacca',
    share: 0.33,
    basis: 'petroleum and other liquids moved on maritime routes',
    period: '2015',
    statedAs: 'nearly one-third',
    source: 'eia-malacca-2017',
    quote:
      'Nearly one-third of the 61% of total global petroleum and other liquids production that moved on maritime routes in 2015 transited the Strait of Malacca',
  },
]

/** Physically backed commodity products: full exposure, stated by the issuer. */
export const COMMODITY_PRODUCTS: ReadonlyArray<{
  isin: string
  commodity: string
  quote: string
}> = [
  {
    isin: 'DE000A0S9GB0',
    commodity: 'commodity:gold',
    quote: 'Xetra-Gold certifies the right to delivery of gold bars at any time.',
  },
]
