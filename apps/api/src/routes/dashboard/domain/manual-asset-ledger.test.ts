import { describe, expect, it } from 'bun:test'
import type { LedgerHoldingSnapshotInput } from '@finance-os/db/ledger'
import {
  type ManualAssetLedgerDeps,
  type ManualAssetLedgerSource,
  manualAssetLedgerAccountId,
  mirrorManualAssetToLedger,
  planManualAssetLedgerMirror,
} from './manual-asset-ledger'

const NOW = new Date('2026-12-04T10:00:00.000Z')

const ldds: ManualAssetLedgerSource = {
  assetId: 7,
  name: 'LDDS Boursorama',
  currency: 'eur',
  valuation: '12000.00',
  valuationAsOf: new Date('2026-12-01T00:00:00.000Z'),
  enabled: true,
  ledgerWrapper: 'LDDS',
}

describe('planManualAssetLedgerMirror', () => {
  it('maps a regulated savings account to one cash line in its ledger account', () => {
    const plan = planManualAssetLedgerMirror(ldds, NOW)
    expect(plan).toEqual({
      shared: true,
      account: {
        id: 'manual:7',
        wrapper: 'LDDS',
        displayName: 'LDDS Boursorama',
        currency: 'EUR',
        source: 'manual',
        sourceRef: 'asset:7',
        metadata: { manualAssetId: 7 },
      },
      // Same instrument as bank balances (worker `cashLine`): `cash:EUR`.
      instrument: { kind: 'cash', name: 'EUR cash', currency: 'EUR', source: 'manual' },
      line: { quantity: '12000.00', marketValue: '12000.00', marketValueCurrency: 'EUR' },
      includesCash: true,
      observedAt: new Date('2026-12-01T00:00:00.000Z'),
    })
  })

  it.each(['LIVRET_A', 'LEP', 'CURRENT', 'SAVINGS_OTHER'] as const)(
    'treats %s as cash',
    wrapper => {
      const plan = planManualAssetLedgerMirror({ ...ldds, ledgerWrapper: wrapper }, NOW)
      expect(plan.shared && plan.instrument.kind).toBe('cash')
    }
  )

  it.each(['PEA', 'PEA_PME', 'CTO', 'ASSURANCE_VIE', 'PER', 'CRYPTO'] as const)(
    'maps %s to one opaque line valued at the declared amount',
    wrapper => {
      const plan = planManualAssetLedgerMirror(
        { ...ldds, name: 'Contrat Linxea', ledgerWrapper: wrapper },
        NOW
      )
      if (!plan.shared) throw new Error('expected a shared plan')
      // Never invented holdings: an unclassified instrument the engine abstains on.
      expect(plan.instrument).toEqual({
        kind: 'other',
        name: 'Contrat Linxea',
        currency: 'EUR',
        source: 'manual',
        fallbackKey: 'asset:7',
      })
      expect(plan.line).toEqual({
        quantity: '1',
        marketValue: '12000.00',
        marketValueCurrency: 'EUR',
      })
      expect(plan.includesCash).toBe(false)
      expect(plan.account.wrapper).toBe(wrapper)
    }
  )

  it('shares nothing when not shared, hidden or without a known value', () => {
    expect(planManualAssetLedgerMirror({ ...ldds, ledgerWrapper: null }, NOW)).toEqual({
      shared: false,
    })
    expect(planManualAssetLedgerMirror({ ...ldds, enabled: false }, NOW)).toEqual({
      shared: false,
    })
    expect(planManualAssetLedgerMirror({ ...ldds, valuation: null }, NOW)).toEqual({
      shared: false,
    })
  })

  it('observes at now when the valuation date is missing or in the future', () => {
    const undated = planManualAssetLedgerMirror({ ...ldds, valuationAsOf: null }, NOW)
    const future = planManualAssetLedgerMirror(
      { ...ldds, valuationAsOf: new Date('2027-01-01T00:00:00.000Z') },
      NOW
    )
    expect(undated.shared && undated.observedAt).toEqual(NOW)
    expect(future.shared && future.observedAt).toEqual(NOW)
  })
})

type Latest = {
  snapshotId: number
  observedAt: Date
  includesCash: boolean
  lines: unknown[]
}

const fakeLedger = (options: { latest?: Latest; created?: boolean; fail?: boolean } = {}) => {
  const snapshots: LedgerHoldingSnapshotInput[] = []
  const declared: Array<Record<string, unknown>> = []
  const upserted: string[] = []
  let next = 100
  const ledger: ManualAssetLedgerDeps['ledger'] = {
    holdingsAsOf: async () => {
      if (options.fail) throw new Error('connection refused 12000 LDDS')
      return options.latest
        ? [{ accountId: 'manual:7', source: 'manual', ...options.latest }]
        : ([] as never[])
    },
    upsertAccount: async input => {
      upserted.push(input.id)
    },
    declareAccount: async input => {
      declared.push(input)
    },
    ensureInstrument: async input =>
      input.kind === 'cash' ? `cash:${input.currency}` : `prov:manual:${input.fallbackKey}`,
    recordHoldingSnapshot: async input => {
      snapshots.push(input)
      const created = snapshots.length > 1 ? true : (options.created ?? true)
      return { snapshotId: created ? (next += 1) : 1, created }
    },
  } as ManualAssetLedgerDeps['ledger']
  return { ledger, snapshots, declared, upserted }
}

describe('mirrorManualAssetToLedger', () => {
  it('records a complete snapshot available now and declares the wrapper', async () => {
    const fake = fakeLedger()
    const result = await mirrorManualAssetToLedger(
      { ledger: fake.ledger, now: () => NOW },
      { assetId: 7, asset: ldds }
    )
    expect(result).toBe('synced')
    expect(fake.upserted).toEqual(['manual:7'])
    expect(fake.declared).toEqual([{ id: 'manual:7', wrapper: 'LDDS', closedAt: null }])
    expect(fake.snapshots).toEqual([
      {
        accountId: manualAssetLedgerAccountId(7),
        observedAt: ldds.valuationAsOf as Date,
        availableAt: NOW,
        source: 'manual',
        isComplete: true,
        includesCash: true,
        lines: [
          {
            instrumentId: 'cash:EUR',
            quantity: '12000.00',
            marketValue: '12000.00',
            marketValueCurrency: 'EUR',
          },
        ],
      },
    ])
  })

  it('does not write anything for an asset never shared', async () => {
    const fake = fakeLedger()
    const result = await mirrorManualAssetToLedger(
      { ledger: fake.ledger, now: () => NOW },
      { assetId: 7, asset: { ...ldds, ledgerWrapper: null } }
    )
    expect(result).toBe('not_shared')
    expect(fake.snapshots).toEqual([])
    expect(fake.declared).toEqual([])
  })

  it('retires a shared asset with an empty complete snapshot and closes the account', async () => {
    const fake = fakeLedger({
      latest: {
        snapshotId: 5,
        observedAt: new Date('2026-12-01T00:00:00.000Z'),
        includesCash: true,
        lines: [{}],
      },
    })
    const result = await mirrorManualAssetToLedger(
      { ledger: fake.ledger, now: () => NOW },
      { assetId: 7, asset: null }
    )
    expect(result).toBe('not_shared')
    expect(fake.snapshots).toEqual([
      {
        accountId: 'manual:7',
        observedAt: NOW,
        availableAt: NOW,
        source: 'manual',
        isComplete: true,
        includesCash: true,
        lines: [],
      },
    ])
    expect(fake.declared).toEqual([{ id: 'manual:7', closedAt: '2026-12-04' }])
  })

  it('applies a value dated before the latest snapshot from now, never backdated', async () => {
    const fake = fakeLedger({
      latest: { snapshotId: 5, observedAt: NOW, includesCash: true, lines: [] },
    })
    const later = new Date(NOW.getTime() + 60_000)
    await mirrorManualAssetToLedger(
      { ledger: fake.ledger, now: () => later },
      { assetId: 7, asset: ldds }
    )
    expect(fake.snapshots.map(snapshot => snapshot.observedAt)).toEqual([later])
  })

  it('restates a value set back to an earlier one at the same instant', async () => {
    const fake = fakeLedger({
      latest: {
        snapshotId: 5,
        observedAt: ldds.valuationAsOf as Date,
        includesCash: true,
        lines: [{}],
      },
      created: false,
    })
    const result = await mirrorManualAssetToLedger(
      { ledger: fake.ledger, now: () => NOW },
      { assetId: 7, asset: ldds }
    )
    expect(result).toBe('synced')
    expect(fake.snapshots.map(snapshot => snapshot.observedAt)).toEqual([
      ldds.valuationAsOf as Date,
      NOW,
    ])
  })

  it('fails soft on a ledger error', async () => {
    const fake = fakeLedger({ fail: true })
    const result = await mirrorManualAssetToLedger(
      { ledger: fake.ledger, now: () => NOW },
      { assetId: 7, asset: ldds, requestId: 'req-1' }
    )
    expect(result).toBe('failed')
  })
})
