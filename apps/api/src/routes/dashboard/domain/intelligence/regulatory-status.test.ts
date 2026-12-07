import { describe, expect, it } from 'bun:test'
import { createDecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository, type LedgerDb } from '@finance-os/db/ledger'
import type { RegisterName } from '@finance-os/finance-engine/regulatory'
import { createRegulatoryStatusEvaluator } from './regulatory-status'

// Compile-time check: the real repositories fit the evaluator's dependencies.
const _wireWithRepositories = (db: LedgerDb) =>
  createRegulatoryStatusEvaluator({
    decision: createDecisionRepository(db),
    ledger: createLedgerRepository(db),
  })

const CHECKED_AT = new Date('2026-10-10T06:00:00Z')
const KNOWN_AT = new Date('2026-10-10T09:00:00Z')
const CREATED = new Date('2026-10-01T00:00:00Z')

// Register rows as the worker stores them (values from the 2026-10-10 registers).
const entry = (
  snapshotId: number,
  fields: { entityName: string; status: string; raw: Record<string, unknown> } & Partial<{
    lei: string
    nationalId: string
    tokenSymbol: string
  }>
) => ({
  id: snapshotId * 100,
  snapshotId,
  entityName: fields.entityName,
  entityNameNormalized: fields.entityName.toLowerCase(),
  lei: fields.lei ?? null,
  nationalId: fields.nationalId ?? null,
  country: null,
  status: fields.status,
  services: null,
  tokenName: null,
  tokenSymbol: fields.tokenSymbol ?? null,
  raw: fields.raw,
})

const REGISTERS: Partial<Record<RegisterName, ReturnType<typeof entry>[]>> = {
  esma_casp_interim: [
    entry(1, {
      entityName: 'Trade Republic Bank GmbH',
      lei: '5299009IFX1XTKDY4568',
      status: 'authorized',
      raw: {
        ae_competentAuthority: 'Federal Financial Supervisory Authority (BaFin)',
        ac_authorisationNotificationDate: '28/04/2025',
        ac_authorisationEndDate: '',
      },
    }),
  ],
  esma_emt: [
    entry(2, {
      entityName: 'Circle Internet Financial Europe SAS',
      lei: '969500OYUDADGZKCR583',
      status: 'authorized',
      tokenSymbol: 'USDC',
      raw: {
        ae_competentAuthority: 'Autorité de Contrôle Prudentiel et de Resolution (ACPR)',
        ac_authorisationEndDate: '',
        wp_url: 'https://www.circle.com/fr/legal/mica-usdc-whitepaper',
        wp_comments: '',
      },
    }),
  ],
  amf_casp_whitelist: [
    entry(3, {
      entityName: 'TRADE REPUBLIC BANK GMBH',
      lei: '5299009IFX1XTKDY4568',
      status: 'authorized',
      raw: { date_debut_autorisation: '2025-04-28', date_fin_autorisation: '' },
    }),
  ],
  amf_psan_struck_off: [
    entry(4, {
      entityName: 'BINANCE France SAS',
      nationalId: 'E2022-037',
      status: 'struck_off',
      raw: { date_debut_autorisation: '2022-05-04', date_fin_autorisation: '2026-07-02' },
    }),
  ],
}

const venueRow = (
  id: string,
  name: string,
  registerMatchers: Array<{
    register: RegisterName
    lei?: string
    nationalId?: string
    nameIncludes?: string
  }>
) => ({
  id,
  name,
  kind: 'crypto_platform' as const,
  country: null,
  lei: null,
  registerMatchers,
  requiresCryptoAuthorization: true,
  createdAt: CREATED,
  updatedAt: CREATED,
})

const VENUES = [
  venueRow('binance_fr', 'Binance France', [
    { register: 'amf_psan_struck_off', nationalId: 'E2022-037' },
    { register: 'amf_casp_whitelist', nameIncludes: 'Binance' },
    { register: 'esma_casp_interim', nameIncludes: 'Binance' },
  ]),
  venueRow('trade_republic', 'Trade Republic', [
    { register: 'esma_casp_interim', lei: '5299009IFX1XTKDY4568' },
    { register: 'amf_casp_whitelist', lei: '5299009IFX1XTKDY4568' },
  ]),
]

const instrumentRow = (id: string, kind: 'crypto' | 'stablecoin') => ({
  id,
  kind,
  name: id,
  currency: null,
  isin: null,
  issuerLei: null,
  country: null,
  peaEligible: null,
  peaEligibilitySource: null,
  metadata: null,
  createdAt: CREATED,
  updatedAt: CREATED,
})

const INSTRUMENTS = [
  instrumentRow('crypto:BTC', 'crypto'),
  instrumentRow('crypto:USDT', 'stablecoin'),
  instrumentRow('crypto:USDC', 'stablecoin'),
]

const setup = (options: { checkedAt?: Date; withRegisters?: boolean } = {}) => {
  const registerReads: Array<{ register: RegisterName; knownAt: Date }> = []
  const evaluate = createRegulatoryStatusEvaluator({
    decision: {
      listVenues: async () => VENUES,
      registerAsOf: async input => {
        registerReads.push(input)
        const entries = REGISTERS[input.register]
        if (options.withRegisters === false || !entries) return null
        return {
          snapshotId: entries[0]?.snapshotId ?? 0,
          lastCheckedAt: options.checkedAt ?? CHECKED_AT,
          entries,
        }
      },
    },
    ledger: {
      getInstruments: async ids => INSTRUMENTS.filter(instrument => ids.includes(instrument.id)),
    },
  })
  return { evaluate, registerReads }
}

describe('createRegulatoryStatusEvaluator', () => {
  it('evaluates the requested venues and held stablecoins from fresh registers', async () => {
    const { evaluate, registerReads } = setup()
    const status = await evaluate({
      knownAt: KNOWN_AT,
      venueIds: ['binance_fr', 'trade_republic', 'not_in_table'],
      symbols: ['BTC', 'usdt', 'USDC'],
    })
    expect(status.venues).toEqual([
      {
        id: 'binance_fr',
        name: 'Binance France',
        authorization: 'struck_off',
        evidence: 'radiée du registre AMF le 2026-07-02',
      },
      {
        id: 'trade_republic',
        name: 'Trade Republic',
        authorization: 'authorized',
        evidence: 'agréée MiCA depuis le 2025-04-28, liste blanche AMF vérifiée le 2026-10-10',
      },
    ])
    // BTC is not an e-money token: it gets no EMT status at all.
    expect(status.tokens).toEqual([
      {
        symbol: 'USDC',
        status: 'authorized_emt',
        evidence:
          'EMT autorisé émis par Circle Internet Financial Europe SAS (ACPR), registre ESMA vérifié le 2026-10-10',
      },
      {
        symbol: 'USDT',
        status: 'not_authorized',
        evidence: 'absent du registre ESMA des EMT vérifié le 2026-10-10',
      },
    ])
    expect(registerReads.every(read => read.knownAt === KNOWN_AT)).toBe(true)
  })

  it('never reports authorized from stale or missing registers', async () => {
    for (const options of [
      { checkedAt: new Date('2026-10-02T06:00:00Z') },
      { withRegisters: false },
    ]) {
      const status = await setup(options).evaluate({
        knownAt: KNOWN_AT,
        venueIds: ['binance_fr', 'trade_republic'],
        symbols: ['USDT', 'USDC'],
      })
      expect(status.venues.map(venue => venue.authorization)).toEqual(['unknown', 'unknown'])
      expect(status.tokens.map(token => token.status)).toEqual(['unknown', 'unknown'])
    }
  })

  it('reads only the registers the request depends on', async () => {
    const venuesOnly = setup()
    await venuesOnly.evaluate({ knownAt: KNOWN_AT, venueIds: ['trade_republic'], symbols: ['BTC'] })
    expect(venuesOnly.registerReads.map(read => read.register).sort()).toEqual([
      'amf_casp_whitelist',
      'esma_casp_interim',
    ])

    const nothing = setup()
    expect(await nothing.evaluate({ knownAt: KNOWN_AT, venueIds: [], symbols: ['BTC'] })).toEqual({
      venues: [],
      tokens: [],
    })
    expect(nothing.registerReads).toEqual([])
  })
})
