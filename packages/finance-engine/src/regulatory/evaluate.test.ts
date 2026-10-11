import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  assessRegulatoryStatus,
  evaluateRegulatoryStatus,
  type RegisterContent,
  type VenueDefinition,
} from './evaluate'
import {
  parseAmfCryptoRegisters,
  parseEsmaCaspRegister,
  parseEsmaEmtRegister,
  type ParsedRegister,
} from './registers'

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

const CHECKED_AT = new Date('2026-10-10T06:00:00Z')
const NOW = new Date('2026-10-10T09:00:00Z')
const EIGHT_DAYS_LATER = new Date('2026-10-18T07:00:00Z')

const amf = parseAmfCryptoRegisters(fixture('amf-psan-casp.excerpt.csv'))
const parsed: ParsedRegister[] = [
  parseEsmaCaspRegister(fixture('esma-casps.excerpt.csv')),
  parseEsmaEmtRegister(fixture('esma-emtwp.excerpt.csv')),
  amf.whitelist,
  amf.struckOff,
]

const contents = (checkedAt: (register: string) => Date = () => CHECKED_AT): RegisterContent[] =>
  parsed.map((register, index) => ({
    register: register.register,
    snapshotId: index + 1,
    lastCheckedAt: checkedAt(register.register),
    entries: register.entries,
  }))

const VENUES: VenueDefinition[] = [
  {
    id: 'binance_fr',
    name: 'Binance France',
    registerMatchers: [
      { register: 'amf_psan_struck_off', nationalId: 'E2022-037' },
      { register: 'amf_casp_whitelist', nameIncludes: 'Binance' },
      { register: 'esma_casp_interim', nameIncludes: 'Binance' },
    ],
  },
  {
    id: 'trade_republic',
    name: 'Trade Republic',
    registerMatchers: [
      { register: 'esma_casp_interim', lei: '5299009IFX1XTKDY4568' },
      { register: 'amf_casp_whitelist', lei: '5299009IFX1XTKDY4568' },
    ],
  },
  {
    id: 'ibkr_ie',
    name: 'Interactive Brokers Ireland',
    registerMatchers: [
      { register: 'esma_casp_interim', lei: '5493001B9LDFCQUY9273' },
      { register: 'amf_casp_whitelist', lei: '5493001B9LDFCQUY9273' },
    ],
  },
  {
    id: 'coinhouse_fr',
    name: 'Coinhouse',
    registerMatchers: [
      { register: 'amf_casp_whitelist', nameIncludes: 'Coinhouse SAS' },
      { register: 'esma_casp_interim', lei: '969500E5GFHK2RKF8251' },
      { register: 'amf_psan_struck_off', nameIncludes: 'Coinhouse SAS' },
    ],
  },
  {
    id: 'decubate_nl',
    name: 'Decubate',
    registerMatchers: [{ register: 'esma_casp_interim', lei: '894500ZVOL3A9LO8LN34' }],
  },
  {
    id: 'unlisted_exchange',
    name: 'Unlisted Exchange',
    registerMatchers: [
      { register: 'esma_casp_interim', nameIncludes: 'Unlisted Exchange' },
      { register: 'amf_casp_whitelist', nameIncludes: 'Unlisted Exchange' },
    ],
  },
]

const venueOf = (status: ReturnType<typeof evaluateRegulatoryStatus>, id: string) =>
  status.venues.find(venue => venue.id === id)

const tokenOf = (status: ReturnType<typeof evaluateRegulatoryStatus>, symbol: string) =>
  status.tokens.find(token => token.symbol === symbol)

describe('evaluateRegulatoryStatus with fresh registers', () => {
  const status = evaluateRegulatoryStatus({
    now: NOW,
    venues: VENUES,
    registers: contents(),
    stablecoins: ['usdt', 'USDC', 'EURC', 'USDC'],
  })

  it('reports Binance France struck off by the AMF', () => {
    expect(venueOf(status, 'binance_fr')).toEqual({
      id: 'binance_fr',
      name: 'Binance France',
      authorization: 'struck_off',
      evidence: 'radiée du registre AMF le 2026-07-02',
    })
  })

  it('reports Trade Republic and Interactive Brokers Ireland as authorised', () => {
    expect(venueOf(status, 'trade_republic')).toMatchObject({
      authorization: 'authorized',
      evidence: 'agréée MiCA depuis le 2025-04-28, liste blanche AMF vérifiée le 2026-10-10',
    })
    expect(venueOf(status, 'ibkr_ie')?.authorization).toBe('authorized')
  })

  it('lets a current authorisation prevail over a lapsed registration', () => {
    expect(venueOf(status, 'coinhouse_fr')?.authorization).toBe('authorized')
  })

  it('reads a withdrawn ESMA authorisation as struck off and an absence as not listed', () => {
    expect(venueOf(status, 'decubate_nl')).toMatchObject({
      authorization: 'struck_off',
      evidence: 'autorisation MiCA retirée le 2026-03-26 (registre ESMA)',
    })
    expect(venueOf(status, 'unlisted_exchange')).toMatchObject({
      authorization: 'not_listed',
      evidence: 'absente des registres des CASP (AMF, ESMA) vérifiés le 2026-10-10',
    })
  })

  it('classifies each held stablecoin once, from the EMT register', () => {
    expect(status.tokens.map(token => token.symbol)).toEqual(['EURC', 'USDC', 'USDT'])
    expect(tokenOf(status, 'USDT')).toEqual({
      symbol: 'USDT',
      status: 'not_authorized',
      evidence: 'absent du registre ESMA des EMT vérifié le 2026-10-10',
    })
    expect(tokenOf(status, 'USDC')).toEqual({
      symbol: 'USDC',
      status: 'authorized_emt',
      evidence:
        'EMT autorisé émis par Circle Internet Financial Europe SAS (ACPR), registre ESMA vérifié le 2026-10-10',
    })
    expect(tokenOf(status, 'EURC')?.status).toBe('authorized_emt')
  })

  it('returns exactly the decision engine shape', () => {
    for (const venue of status.venues) {
      expect(Object.keys(venue).sort()).toEqual(['authorization', 'evidence', 'id', 'name'])
    }
    for (const token of status.tokens) {
      expect(Object.keys(token).sort()).toEqual(['evidence', 'status', 'symbol'])
    }
  })
})

describe('evaluateRegulatoryStatus with stale or missing registers', () => {
  it('turns every status unknown once the registers are older than 7 days', () => {
    const status = evaluateRegulatoryStatus({
      now: EIGHT_DAYS_LATER,
      venues: VENUES,
      registers: contents(),
      stablecoins: ['USDT', 'USDC'],
    })
    expect(status.venues.every(venue => venue.authorization === 'unknown')).toBe(true)
    expect(venueOf(status, 'trade_republic')?.evidence).toBe(
      'registre AMF des CASP non vérifié depuis le 2026-10-10 (plus de 7 jours)'
    )
    expect(status.tokens.every(token => token.status === 'unknown')).toBe(true)

    const assessment = assessRegulatoryStatus({
      now: EIGHT_DAYS_LATER,
      venues: VENUES,
      registers: contents(),
      stablecoins: ['USDT'],
    })
    expect(assessment.venues.find(venue => venue.id === 'ibkr_ie')?.reason).toBe('register_stale')
    expect(assessment.tokens[0]?.reason).toBe('register_stale')
    expect(assessment.registers.map(register => [register.register, register.status])).toEqual([
      ['amf_casp_whitelist', 'stale'],
      ['esma_casp_interim', 'stale'],
      ['amf_psan_struck_off', 'stale'],
      ['esma_emt', 'stale'],
    ])
  })

  it('keeps fresh evidence when only the ESMA register is stale', () => {
    const status = evaluateRegulatoryStatus({
      now: EIGHT_DAYS_LATER,
      venues: VENUES,
      registers: contents(register =>
        register.startsWith('esma_') ? CHECKED_AT : new Date('2026-10-17T06:00:00Z')
      ),
      stablecoins: ['USDT'],
    })
    // A fresh, dated striking-off stands; a fresh AMF white list still authorises.
    expect(venueOf(status, 'binance_fr')?.authorization).toBe('struck_off')
    expect(venueOf(status, 'trade_republic')?.authorization).toBe('authorized')
    // Absence cannot be concluded while one authorisation register is stale.
    expect(venueOf(status, 'unlisted_exchange')?.authorization).toBe('unknown')
    expect(tokenOf(status, 'USDT')?.status).toBe('unknown')
  })

  it('is unknown without the register or without any matcher', () => {
    const assessment = assessRegulatoryStatus({
      now: NOW,
      venues: [...VENUES, { id: 'no_matcher', name: 'No matcher', registerMatchers: [] }],
      registers: contents().filter(content => content.register !== 'esma_emt'),
      stablecoins: ['USDC'],
    })
    expect(assessment.tokens[0]).toMatchObject({
      status: 'unknown',
      reason: 'register_missing',
      evidence: 'registre ESMA des EMT jamais vérifié',
    })
    expect(assessment.venues.find(venue => venue.id === 'no_matcher')).toMatchObject({
      authorization: 'unknown',
      reason: 'no_register_matcher',
    })
  })

  it('matches any LEI the AMF export gives an entity', () => {
    // Real anomaly of the 2026-10-08 export: one Coinbase Luxembourg service
    // row carries a LEI ending in AAC12 instead of AAC11.
    const status = evaluateRegulatoryStatus({
      now: NOW,
      venues: [
        {
          id: 'coinbase_lu',
          name: 'Coinbase',
          registerMatchers: [{ register: 'amf_casp_whitelist', lei: '984500F14CA4571AAC11' }],
        },
      ],
      registers: [
        {
          register: 'amf_casp_whitelist',
          snapshotId: 9,
          lastCheckedAt: CHECKED_AT,
          entries: [
            {
              entityName: 'COINBASE LUXEMBOURG S.A.',
              lei: '984500F14CA4571AAC12',
              nationalId: null,
              country: 'LU',
              status: 'authorized',
              services: ['placing'],
              tokenName: null,
              tokenSymbol: null,
              raw: {
                leis: ['984500F14CA4571AAC12', '984500F14CA4571AAC11'],
                date_debut_autorisation: '2025-06-20',
              },
            },
          ],
        },
      ],
      stablecoins: [],
    })
    expect(venueOf(status, 'coinbase_lu')?.authorization).toBe('authorized')
  })

  it('records the deciding snapshot and the matched entry as evidence', () => {
    const assessment = assessRegulatoryStatus({
      now: NOW,
      venues: VENUES,
      registers: contents(),
      stablecoins: [],
    })
    const binance = assessment.venues.find(venue => venue.id === 'binance_fr')
    expect(binance?.decidedBy).toEqual([{ register: 'amf_psan_struck_off', snapshotId: 4 }])
    expect(
      binance?.sources.find(source => source.register === 'amf_psan_struck_off')?.matches
    ).toEqual([
      {
        entityName: 'BINANCE France SAS',
        lei: null,
        nationalId: 'E2022-037',
        country: 'FR',
        status: 'struck_off',
        authority: null,
        since: '2022-05-04',
        until: '2026-07-02',
      },
    ])
    // No stablecoin held: the EMT register is not a dependency.
    expect(assessment.registers.map(register => register.register)).not.toContain('esma_emt')
  })
})
