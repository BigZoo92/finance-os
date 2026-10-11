/**
 * Idempotent seed of the decision layer's reference data
 * (docs/finance-os-intelligence/02 RG-02, RG-04, RG-10, DA-10, EX-09):
 * - the venues checked against the crypto-asset registers, with their
 *   register matchers (LEIs and AMF numbers as published on 2026-10-10);
 * - the dated non-tax rules: regulated savings rates and caps, PEA caps, the
 *   ECB deposit facility rate and the ESMA stablecoin transition deadline.
 *   Tax rules (`fr.tax.*`) are seeded elsewhere.
 *
 * Re-running is a no-op in content: `upsertVenue` rewrites the same values
 * and `recordRule` appends a version only when a rule's material content
 * changes (a changed value, validity or source).
 *
 * Run: DATABASE_URL=… bun packages/db/src/seeds/intelligence-seeds.ts
 */
import { createDbClient } from '../client'
import { createDecisionRepository, type RuleInput, type VenueInput } from '../decision/repository'
import type { LedgerDb } from '../ledger/repository'

const VERIFIED_AT = new Date('2026-10-10T08:00:00Z')
const VERIFIED = { retrievedAt: VERIFIED_AT, verifiedAt: VERIFIED_AT, approvedBy: 'seed' } as const

/** Matched by LEI in both registers, and in the struck-off list should the authorisation end. */
const byLei = (lei: string): VenueInput['registerMatchers'] => [
  { register: 'esma_casp_interim', lei },
  { register: 'amf_casp_whitelist', lei },
  { register: 'amf_psan_struck_off', lei },
]

const platform = (
  id: string,
  name: string,
  country: string,
  lei: string,
  kind: VenueInput['kind'] = 'crypto_platform'
): VenueInput => ({
  id,
  name,
  kind,
  country,
  lei,
  registerMatchers: byLei(lei),
  requiresCryptoAuthorization: true,
})

export const INTELLIGENCE_VENUES: readonly VenueInput[] = [
  {
    id: 'binance_fr',
    name: 'Binance France',
    kind: 'crypto_platform',
    country: 'FR',
    lei: null,
    // Struck off the AMF PSAN register on 2026-07-02 (E2022-037, EX-09); any
    // later Binance entity in the CASP registers is reported by name.
    registerMatchers: [
      { register: 'amf_psan_struck_off', nationalId: 'E2022-037' },
      { register: 'amf_casp_whitelist', nameIncludes: 'Binance' },
      { register: 'esma_casp_interim', nameIncludes: 'Binance' },
    ],
    requiresCryptoAuthorization: true,
  },
  platform('trade_republic', 'Trade Republic', 'DE', '5299009IFX1XTKDY4568', 'broker'),
  platform('ibkr_ie', 'Interactive Brokers Ireland', 'IE', '5493001B9LDFCQUY9273', 'broker'),
  platform('coinbase_lu', 'Coinbase', 'LU', '984500F14CA4571AAC11'),
  platform('kraken_ie', 'Kraken', 'IE', '254900641D8KNHUZYX24'),
  platform('bitstamp_lu', 'Bitstamp', 'LU', '549300XIBGTJ0PLIEO72'),
  {
    ...platform('bitpanda_at', 'Bitpanda', 'AT', '5493007WZ7IFULIL8G21'),
    // The AMF export gives Bitpanda GmbH another LEI than the ESMA register.
    registerMatchers: [
      { register: 'esma_casp_interim', lei: '5493007WZ7IFULIL8G21' },
      { register: 'amf_casp_whitelist', lei: '98450086582EV2FFC109' },
      { register: 'amf_psan_struck_off', lei: '98450086582EV2FFC109' },
    ],
  },
  platform('revolut_cy', 'Revolut', 'CY', '549300ET4IUR6RCZOL84'),
  platform('gemini_mt', 'Gemini', 'MT', '2138002QAMX8PPKSO715'),
  platform('coinhouse_fr', 'Coinhouse', 'FR', '969500E5GFHK2RKF8251'),
  platform('deskoin_fr', 'Deskoin', 'FR', '969500QH6WD4FO79B261'),
  platform('paymium_fr', 'Paymium', 'FR', '969500D241WXU9J7MI33'),
]

const SERVICE_PUBLIC = 'https://www.service-public.gouv.fr/particuliers/vosdroits'
/**
 * Caps are seeded as in force from the « Vérifié le » date of the official
 * page that states them: the legal effective dates (2013, 2012, 2023, 2014,
 * 2019) were only confirmed by secondary sources, so they are not claimed.
 */
const SERVICE_PUBLIC_SAVINGS_VERIFIED_ON = '2026-08-01'
const SERVICE_PUBLIC_PEA_VERIFIED_ON = '2026-05-22'
/** Rates are fixed by arrêté until 2027-01-31: verified through the next revision. */
const RATE_TTL_DAYS = 120
/** Caps change by law: yearly verification. */
const CAP_TTL_DAYS = 365
/** The ECB rate can move at every monetary policy meeting (about six weeks). */
const ECB_TTL_DAYS = 45
/** Weekly until the January 2027 deadline (02 §12). */
const ESMA_TTL_DAYS = 7

export const INTELLIGENCE_RULES: readonly RuleInput[] = [
  {
    ruleKey: 'fr.savings.livret_a.rate',
    jurisdiction: 'FR',
    domain: 'rate',
    value: { rate: 0.017 },
    validFrom: '2026-08-01',
    validTo: '2027-01-31',
    timeAxis: 'effective_date',
    adoptedAt: '2026-07-28',
    effectiveAt: '2026-08-01',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2365`,
    verbatimQuote: "Le taux d'intérêt annuel du livret A est de 1,7 %.",
    ttlDays: RATE_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'fr.savings.ldds.rate',
    jurisdiction: 'FR',
    domain: 'rate',
    value: { rate: 0.017 },
    validFrom: '2026-08-01',
    validTo: '2027-01-31',
    timeAxis: 'effective_date',
    adoptedAt: '2026-07-28',
    effectiveAt: '2026-08-01',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2368`,
    verbatimQuote: "Le taux d'intérêt annuel est de 1,7 %",
    ttlDays: RATE_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'fr.savings.lep.rate',
    jurisdiction: 'FR',
    domain: 'rate',
    value: { rate: 0.025 },
    validFrom: '2026-08-01',
    validTo: '2027-01-31',
    timeAxis: 'effective_date',
    adoptedAt: '2026-07-29',
    effectiveAt: '2026-08-01',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2367`,
    verbatimQuote: "Le taux d'intérêt du LEP est de 2,50 %.",
    ttlDays: RATE_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'fr.savings.livret_a.cap',
    jurisdiction: 'FR',
    domain: 'cap',
    value: { amount: 22950 },
    validFrom: SERVICE_PUBLIC_SAVINGS_VERIFIED_ON,
    timeAxis: 'effective_date',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2365`,
    verbatimQuote: "Le montant maximum d'épargne inscrit sur le livret A est de 22 950 €.",
    ttlDays: CAP_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'fr.savings.ldds.cap',
    jurisdiction: 'FR',
    domain: 'cap',
    value: { amount: 12000 },
    validFrom: SERVICE_PUBLIC_SAVINGS_VERIFIED_ON,
    timeAxis: 'effective_date',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2368`,
    verbatimQuote: 'Le plafond du LDDS est de 12 000 €.',
    ttlDays: CAP_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'fr.savings.lep.cap',
    jurisdiction: 'FR',
    domain: 'cap',
    value: { amount: 10000 },
    validFrom: SERVICE_PUBLIC_SAVINGS_VERIFIED_ON,
    timeAxis: 'effective_date',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2367`,
    verbatimQuote: 'Le plafond des versements sur le LEP est fixé à 10 000 €.',
    ttlDays: CAP_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'fr.pea.cap',
    jurisdiction: 'FR',
    domain: 'cap',
    value: { amount: 150000 },
    validFrom: SERVICE_PUBLIC_PEA_VERIFIED_ON,
    timeAxis: 'effective_date',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2385`,
    verbatimQuote: 'Le plafond des versements sur le PEA bancaire est de 150 000 €.',
    ttlDays: CAP_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'fr.pea_pme.combined_cap',
    jurisdiction: 'FR',
    domain: 'cap',
    value: { amount: 225000 },
    applicability: { plans: ['PEA', 'PEA_PME'], peaCapStillApplies: 150000 },
    validFrom: SERVICE_PUBLIC_PEA_VERIFIED_ON,
    timeAxis: 'effective_date',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2385`,
    verbatimQuote:
      'la somme totale versée sur ces 2 plans par un même titulaire ne peut pas dépasser 225 000 €',
    ttlDays: CAP_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'fr.savings.regulated_rates.next_revision',
    jurisdiction: 'FR',
    domain: 'calendar',
    value: { date: '2027-02-01' },
    applicability: {
      products: ['LIVRET_A', 'LDDS', 'LEP'],
      dateDerivation:
        'Lendemain de la fin de validité des taux : les arrêtés des 28 et 29 juillet 2026 les fixent du 2026-08-01 au 2027-01-31.',
    },
    validFrom: '2026-08-01',
    validTo: '2027-02-01',
    timeAxis: 'calendar_date',
    status: 'active',
    sourceUrl: `${SERVICE_PUBLIC}/F2365`,
    ttlDays: RATE_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'eu.esma.stablecoin_transition',
    jurisdiction: 'EU',
    domain: 'calendar',
    value: { date: '2027-01-08' },
    applicability: {
      document: 'ESMA75-113276571-1742',
      scope: 'services on non-MiCA-compliant asset-referenced and e-money tokens',
      servicesStillAllowed: ['liquidation', 'conversion', 'withdrawal', 'transfer', 'safekeeping'],
      dateDerivation:
        'Date dérivée : publication du 2026-10-08 + 3 mois ; l’avis fixe « no later than three months after the publication of the opinion » sans date calendaire.',
    },
    validFrom: '2026-10-08',
    timeAxis: 'calendar_date',
    adoptedAt: '2026-10-08',
    effectiveAt: '2026-10-08',
    status: 'active',
    sourceUrl: 'https://www.esma.europa.eu/node/235756',
    verbatimQuote: 'no later than three months after the publication of the opinion.',
    publishedAt: '2026-10-08',
    ttlDays: ESMA_TTL_DAYS,
    ...VERIFIED,
  },
  {
    ruleKey: 'ecb.deposit_facility.rate',
    jurisdiction: 'EA',
    domain: 'rate',
    value: { rate: 0.025 },
    validFrom: '2026-09-16',
    timeAxis: 'effective_date',
    effectiveAt: '2026-09-16',
    status: 'active',
    sourceUrl:
      'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/key_ecb_interest_rates/html/index.en.html',
    ttlDays: ECB_TTL_DAYS,
    ...VERIFIED,
  },
]

export type IntelligenceSeedResult = {
  venues: string[]
  rulesCreated: string[]
  rulesUnchanged: string[]
}

export const seedIntelligence = async (db: LedgerDb): Promise<IntelligenceSeedResult> => {
  const repository = createDecisionRepository(db)
  for (const venue of INTELLIGENCE_VENUES) {
    await repository.upsertVenue(venue)
  }
  const result: IntelligenceSeedResult = {
    venues: INTELLIGENCE_VENUES.map(venue => venue.id),
    rulesCreated: [],
    rulesUnchanged: [],
  }
  for (const rule of INTELLIGENCE_RULES) {
    const { created } = await repository.recordRule(rule)
    if (created) {
      result.rulesCreated.push(rule.ruleKey)
    } else {
      result.rulesUnchanged.push(rule.ruleKey)
    }
  }
  return result
}

const runCli = async () => {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('DATABASE_URL is required.')
    process.exit(1)
  }
  const client = createDbClient(databaseUrl)
  try {
    console.log(JSON.stringify(await seedIntelligence(client.db), null, 2))
  } finally {
    await client.close()
  }
}

// Bun sets import.meta.main for the entry file only; importing the seed in a test does not run it.
if ((import.meta as unknown as { main?: boolean }).main) {
  runCli().catch((error: unknown) => {
    console.error(
      `intelligence seed failed: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(1)
  })
}
