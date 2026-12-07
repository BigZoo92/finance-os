import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  detectRegulatoryStateChanges,
  type DetectRegulatoryChangesInput,
  type RuleState,
  type StateChangeDraft,
} from './detect'
import {
  assessRegulatoryStatus,
  toRegulatoryStatus,
  type RegisterContent,
  type VenueDefinition,
} from './evaluate'
import {
  parseAmfCryptoRegisters,
  parseEsmaCaspRegister,
  parseEsmaEmtRegister,
  type RegisterEntryDraft,
} from './registers'

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

const CHECKED_AT = new Date('2026-10-10T06:00:00Z')
const NOW = new Date('2026-10-10T09:00:00Z')

const amf = parseAmfCryptoRegisters(fixture('amf-psan-casp.excerpt.csv'))
const casps = parseEsmaCaspRegister(fixture('esma-casps.excerpt.csv'))
const emt = parseEsmaEmtRegister(fixture('esma-emtwp.excerpt.csv'))

const registers = (
  options: {
    checkedAt?: Date
    esmaCasps?: { snapshotId: number; extra: RegisterEntryDraft[] }
  } = {}
): RegisterContent[] => {
  const lastCheckedAt = options.checkedAt ?? CHECKED_AT
  return [
    {
      register: 'esma_casp_interim',
      snapshotId: options.esmaCasps?.snapshotId ?? 1,
      lastCheckedAt,
      entries: [...casps.entries, ...(options.esmaCasps?.extra ?? [])],
    },
    { register: 'esma_emt', snapshotId: 2, lastCheckedAt, entries: emt.entries },
    {
      register: 'amf_casp_whitelist',
      snapshotId: 3,
      lastCheckedAt,
      entries: amf.whitelist.entries,
    },
    {
      register: 'amf_psan_struck_off',
      snapshotId: 4,
      lastCheckedAt,
      entries: amf.struckOff.entries,
    },
  ]
}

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
]

const LEDGER = {
  accounts: [
    { id: 'acc-binance', venueId: 'binance_fr', wrapper: 'CRYPTO' },
    { id: 'acc-tr-pea', venueId: 'trade_republic', wrapper: 'PEA' },
    { id: 'acc-ibkr', venueId: 'ibkr_ie', wrapper: 'CTO' },
    { id: 'acc-livret', venueId: null, wrapper: 'LIVRET_A' },
  ],
  holdings: [
    { accountId: 'acc-binance', instrumentId: 'crypto:USDT' },
    { accountId: 'acc-binance', instrumentId: 'crypto:USDC' },
    { accountId: 'acc-binance', instrumentId: 'crypto:BTC' },
    { accountId: 'acc-tr-pea', instrumentId: 'isin:IE00B4L5Y983' },
    { accountId: 'acc-livret', instrumentId: 'cash:EUR' },
  ],
}

const assess = (now: Date, contents: RegisterContent[]) =>
  assessRegulatoryStatus({
    now,
    venues: VENUES,
    registers: contents,
    stablecoins: ['USDT', 'USDC'],
  })

const detect = (
  input: Pick<DetectRegulatoryChangesInput, 'now' | 'previous' | 'current'> & {
    rules?: RuleState[]
  }
) => detectRegulatoryStateChanges({ ...LEDGER, rules: [], ...input })

const keys = (changes: readonly StateChangeDraft[]) => changes.map(change => change.dedupeKey)

describe('detectRegulatoryStateChanges', () => {
  const first = assess(NOW, registers())
  const firstChanges = detect({ now: NOW, previous: null, current: first })

  it('records every verified status on the first run, propagated to the ledger', () => {
    expect(keys(firstChanges)).toEqual([
      'VENUE_AUTHORIZATION_CHANGED:venue:binance_fr:none->struck_off:amf_psan_struck_off#4',
      'VENUE_AUTHORIZATION_CHANGED:venue:ibkr_ie:none->authorized:amf_casp_whitelist#3',
      'VENUE_AUTHORIZATION_CHANGED:venue:trade_republic:none->authorized:amf_casp_whitelist#3',
      'STABLECOIN_STATUS_CHANGED:token:USDC:none->authorized_emt:esma_emt#2',
      'STABLECOIN_STATUS_CHANGED:token:USDT:none->not_authorized:esma_emt#2',
    ])
    const binance = firstChanges[0]
    expect(binance).toMatchObject({
      subjectType: 'venue',
      subjectId: 'binance_fr',
      before: null,
      detectedAt: NOW,
      sourceRef: 'amf_psan_struck_off#4',
      affected: {
        accountIds: ['acc-binance'],
        instrumentIds: ['crypto:BTC', 'crypto:USDC', 'crypto:USDT'],
      },
    })
    expect(binance?.after).toMatchObject({
      authorization: 'struck_off',
      evidence: 'radiée du registre AMF le 2026-07-02',
      baseline: true,
    })
    expect(firstChanges[4]?.affected).toEqual({
      accountIds: ['acc-binance'],
      instrumentIds: ['crypto:USDT'],
    })
  })

  it('records nothing new when the status did not move', () => {
    const second = detect({
      now: new Date('2026-10-11T09:00:00Z'),
      previous: toRegulatoryStatus(first),
      current: assess(new Date('2026-10-11T09:00:00Z'), registers()),
    })
    expect(second).toEqual([])
  })

  it('records a re-authorisation and a new striking-off as new changes', () => {
    // Synthetic entry (not from the fixtures): Binance authorised in a later ESMA snapshot.
    const authorizedBinance: RegisterEntryDraft = {
      entityName: 'Binance Example CASP Ltd',
      lei: null,
      nationalId: null,
      country: 'MT',
      status: 'authorized',
      services: ['custody'],
      tokenName: null,
      tokenSymbol: null,
      raw: { ac_authorisationNotificationDate: '01/11/2026' },
    }
    const later = new Date('2026-11-02T09:00:00Z')
    const reauthorized = assess(
      later,
      registers({ checkedAt: later, esmaCasps: { snapshotId: 10, extra: [authorizedBinance] } })
    )
    const reauthorization = detect({
      now: later,
      previous: toRegulatoryStatus(first),
      current: reauthorized,
    })
    expect(keys(reauthorization)).toEqual([
      'VENUE_AUTHORIZATION_CHANGED:venue:binance_fr:struck_off->authorized:esma_casp_interim#10',
    ])
    expect(reauthorization[0]?.before).toEqual({ authorization: 'struck_off' })

    const evenLater = new Date('2026-12-01T09:00:00Z')
    const struckAgain = detect({
      now: evenLater,
      previous: toRegulatoryStatus(reauthorized),
      current: assess(
        evenLater,
        registers({ checkedAt: evenLater, esmaCasps: { snapshotId: 11, extra: [] } })
      ),
    })
    expect(keys(struckAgain)).toEqual([
      'VENUE_AUTHORIZATION_CHANGED:venue:binance_fr:authorized->struck_off:amf_psan_struck_off#4',
    ])
    expect(keys(struckAgain)).not.toContain(keys(firstChanges)[0])
  })

  it('reports stale registers once per episode instead of flipping statuses to unknown', () => {
    const stale = new Date('2026-10-18T07:00:00Z')
    const changes = detect({
      now: stale,
      previous: toRegulatoryStatus(first),
      current: assess(stale, registers()),
    })
    expect(changes.every(change => change.kind === 'REGISTER_STALE')).toBe(true)
    expect(keys(changes)).toEqual([
      'REGISTER_STALE:register:amf_casp_whitelist:2026-10-10T06:00:00.000Z',
      'REGISTER_STALE:register:esma_casp_interim:2026-10-10T06:00:00.000Z',
      'REGISTER_STALE:register:amf_psan_struck_off:2026-10-10T06:00:00.000Z',
      'REGISTER_STALE:register:esma_emt:2026-10-10T06:00:00.000Z',
    ])
    expect(changes[0]?.affected.accountIds).toEqual(['acc-binance', 'acc-ibkr', 'acc-tr-pea'])
    expect(changes[2]?.affected.accountIds).toEqual(['acc-binance'])
    expect(changes[3]?.affected).toEqual({
      accountIds: ['acc-binance'],
      instrumentIds: ['crypto:USDC', 'crypto:USDT'],
    })
    expect(changes[3]?.after).toMatchObject({ status: 'stale', ageDays: 8, ttlDays: 7 })

    // The next day the same episode yields the same keys: nothing new to record.
    const nextDay = new Date('2026-10-19T07:00:00Z')
    expect(
      keys(
        detect({
          now: nextDay,
          previous: toRegulatoryStatus(first),
          current: assess(nextDay, registers()),
        })
      )
    ).toEqual(keys(changes))
  })

  it('flags expired rules and deadlines within 30 days, with their accounts', () => {
    const rules: RuleState[] = [
      {
        ruleKey: 'fr.savings.livret_a.rate',
        version: 1,
        domain: 'rate',
        value: { rate: 0.017 },
        sourceUrl: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2365',
        verifiedAt: new Date('2026-08-01T00:00:00Z'),
        stale: true,
      },
      {
        ruleKey: 'eu.esma.stablecoin_transition',
        version: 1,
        domain: 'calendar',
        value: { date: '2027-01-08' },
        sourceUrl: 'https://www.esma.europa.eu/node/235756',
        verifiedAt: new Date('2026-12-15T00:00:00Z'),
        stale: false,
      },
      {
        ruleKey: 'fr.savings.regulated_rates.next_revision',
        version: 1,
        domain: 'calendar',
        value: { date: '2027-02-01' },
        sourceUrl: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2365',
        verifiedAt: new Date('2026-12-15T00:00:00Z'),
        stale: false,
      },
    ]
    const december = new Date('2026-12-20T09:00:00Z')
    const changes = detect({
      now: december,
      previous: toRegulatoryStatus(first),
      current: assess(december, registers({ checkedAt: december })),
      rules,
    })
    expect(keys(changes)).toEqual([
      'RULE_EXPIRED:rule:fr.savings.livret_a.rate:v1:2026-08-01T00:00:00.000Z',
      'DEADLINE_APPROACHING:deadline:eu.esma.stablecoin_transition:2027-01-08',
    ])
    expect(changes[0]?.affected).toEqual({
      accountIds: ['acc-livret'],
      instrumentIds: ['cash:EUR'],
    })
    expect(changes[1]).toMatchObject({
      subjectType: 'deadline',
      after: { date: '2027-01-08', daysRemaining: 19 },
      affected: { accountIds: ['acc-binance'], instrumentIds: ['crypto:USDT'] },
    })

    // Ninety days ahead is outside the window.
    expect(
      detect({
        now: NOW,
        previous: toRegulatoryStatus(first),
        current: first,
        rules: rules.slice(1),
      })
    ).toEqual([])
  })

  it('is deterministic, with unique keys', () => {
    const again = detect({ now: NOW, previous: null, current: assess(NOW, registers()) })
    expect(again).toEqual(firstChanges)
    expect(new Set(keys(firstChanges)).size).toBe(firstChanges.length)
  })
})
