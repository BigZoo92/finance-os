import { describe, expect, it } from 'bun:test'
import { sealPreregistration, type Preregistration } from '@finance-os/finance-engine/evaluation'
import {
  buildMarketPreregistration,
  createGarchForecaster,
  createHarForecaster,
  legacyMarketPromotionRule,
  REFERENCE_MODEL,
  SHORT_HISTORY_MODEL,
  type ResolvedPair,
} from '@finance-os/finance-engine/forecast-market'
import { leakageKey, runMarketGovernance } from './market-governance'

const H7 = { sessions: 7, label: '7d' as const }
const garch = createGarchForecaster()
const har = createHarForecaster()
const registeredAt = new Date('2026-10-21T18:00:00.000Z')
const NOW = new Date('2026-10-23T18:00:00.000Z')

/** A pre-registration of the superseded rule (α split by challenger count, DM-HLN looks). */
const legacy = (at = registeredAt, amends?: string) => {
  const sealed = buildMarketPreregistration({
    forecaster: garch,
    horizon: H7,
    universe: ['crypto:BTC'],
    registeredAt: at.toISOString(),
    ledgerSlot: 1,
  })
  const { hash: _hash, ...content } = sealed
  return sealPreregistration({
    ...content,
    promotionRule: legacyMarketPromotionRule(6, H7),
    ...(amends ? { amends } : {}),
  })
}

const row = (sealed: Preregistration, at: Date, forecaster = garch) => ({
  id: 1,
  modelId: forecaster.id,
  modelVersion: forecaster.version,
  kind: 'forecast',
  preregistration: sealed,
  hash: sealed.hash,
  registeredAt: at,
  recordedAt: at,
})

const run = async (input: {
  rows: ReturnType<typeof row>[]
  pairs?: ResolvedPair[]
  catalog?: Array<{ forecaster: typeof garch; horizons?: Array<'7d' | '30d' | '90d' | '365d'> }>
  leakingModels?: ReadonlySet<string>
}) => {
  const registered: Array<{ hash: string; preregistration: Record<string, unknown> }> = []
  const verdicts: Array<{ registrationHash: string; verdict: string; checks: unknown[] }> = []
  const statuses: Array<{ toStatus: string; reason: string }> = []
  await runMarketGovernance(
    {
      alpha: {
        listRegistrations: async () => input.rows as never,
        registerExperiment: async (registration: {
          hash: string
          preregistration: Record<string, unknown>
        }) => {
          registered.push(registration)
          return { created: true }
        },
        recordVerdict: async (verdict: {
          registrationHash: string
          verdict: string
          checks: unknown[]
        }) => void verdicts.push(verdict),
        latestVerdicts: async () => [],
        resolvedMarketPairs: async () => input.pairs ?? [],
      },
      research: {
        modelStatus: async () => null,
        recordModelStatus: async (status: { toStatus: string; reason: string }) =>
          void statuses.push(status),
      },
    } as never,
    {
      now: NOW,
      catalog: (input.catalog ?? [{ forecaster: garch, horizons: ['7d'] }]).map(entry => ({
        forecaster: entry.forecaster,
        kind: 'challenger' as const,
        initialStatus: 'shadow' as const,
        ...(entry.horizons ? { horizons: entry.horizons } : {}),
      })),
      universe: { listed: [], crypto: ['crypto:BTC'] },
      ...(input.leakingModels ? { leakingModels: input.leakingModels } : {}),
    }
  )
  return { registered, verdicts, statuses }
}

const pair = (issuedAt: string): ResolvedPair => ({
  issuedAt,
  resolvedAt: '2026-10-29T18:00:00.000Z',
  instrumentId: 'crypto:BTC',
  crpsModel: 0.04,
  crpsReference: 0.05,
  referenceStdev: 0.05,
  probabilityModel: 0.5,
  probabilityReference: 0.5,
  positive: true,
})

const ruleOf = (registration: { preregistration: Record<string, unknown> } | undefined) =>
  ((registration?.preregistration ?? {}) as unknown as Preregistration).promotionRule

describe('market governance under the family-wise ledger', () => {
  it('re-amends a registration of the superseded rule before data, to its ledger slot', async () => {
    const old = legacy()
    const { registered, verdicts } = await run({ rows: [row(old, registeredAt)] })
    expect(registered).toHaveLength(1)
    expect(registered[0]?.preregistration.amends).toBe(old.hash)
    const rule = ruleOf(registered[0])
    expect(rule.familyWise?.slot).toBe(1)
    expect(rule.anytimeValid).toBeDefined()
    expect(rule.groupSequential).toBeUndefined()
    expect(rule.alpha).toBeLessThan(old.promotionRule.alpha)
    // The gate is then evaluated on the amended registration.
    expect(verdicts[0]?.registrationHash).toBe(registered[0]?.hash)
  })

  it('never amends once evidence of the chain has resolved, even before the latest amendment', async () => {
    const original = legacy()
    const amendedAt = new Date('2026-10-22T18:00:00.000Z')
    const amendment = legacy(amendedAt, original.hash)
    // Issued after the original, before its amendment, and resolved: evidence was seen.
    const { registered, verdicts } = await run({
      rows: [row(original, registeredAt), row(amendment, amendedAt)],
      pairs: [pair('2026-10-22T08:00:00.000Z')],
    })
    expect(registered).toEqual([])
    expect(verdicts[0]?.registrationHash).toBe(amendment.hash)
  })

  it('moves a registered model absent from the catalog to the ledger too, without judging it', async () => {
    const { hash: _hash, ...content } = legacy()
    const orphan = sealPreregistration({
      ...content,
      model: { id: har.id, version: har.version },
    })
    const { registered, verdicts } = await run({
      rows: [row(orphan, registeredAt, har)],
      catalog: [],
    })
    expect(registered).toHaveLength(1)
    expect(registered[0]?.preregistration.amends).toBe(orphan.hash)
    expect(ruleOf(registered[0]).familyWise?.slot).toBe(1)
    expect(verdicts).toEqual([])
  })

  it('gives new registrations fresh slots, the horizons with the most evidence first', async () => {
    const { registered } = await run({
      rows: [],
      catalog: [
        { forecaster: garch, horizons: ['365d', '7d'] },
        { forecaster: har, horizons: ['30d'] },
      ],
    })
    const slots = registered.map(registration => ({
      metric: (registration.preregistration as { metric: { name: string } }).metric.name,
      slot: ruleOf(registration).familyWise?.slot,
    }))
    expect(slots).toEqual([
      { metric: 'crps_scaled_by_reference_sd@7d', slot: 1 },
      { metric: 'crps_scaled_by_reference_sd@30d', slot: 2 },
      { metric: 'crps_scaled_by_reference_sd@365d', slot: 3 },
    ])
  })

  it('rejects the gates of a leaking model, and of every model when the reference leaks', async () => {
    const current = buildMarketPreregistration({
      forecaster: garch,
      horizon: H7,
      universe: ['crypto:BTC'],
      registeredAt: registeredAt.toISOString(),
      ledgerSlot: 1,
    })
    const leaky = await run({
      rows: [row(current, registeredAt)],
      leakingModels: new Set([leakageKey(garch.id, garch.version)]),
    })
    expect(leaky.registered).toEqual([])
    expect(leaky.verdicts[0]?.verdict).toBe('REJECT')
    expect(
      ((leaky.verdicts[0]?.checks ?? []) as Array<{ id: string; passed: boolean }>).find(
        check => check.id === 'no_pit_leakage'
      )?.passed
    ).toBe(false)
    expect(leaky.statuses[0]?.toStatus).toBe('rejected')
    const reference = await run({
      rows: [row(current, registeredAt)],
      leakingModels: new Set([leakageKey(REFERENCE_MODEL.id, REFERENCE_MODEL.version)]),
    })
    expect(reference.verdicts[0]?.verdict).toBe('REJECT')
    // The short-history reference shares the panel pipeline: its leak taints every gate too.
    const shortReference = await run({
      rows: [row(current, registeredAt)],
      leakingModels: new Set([leakageKey(SHORT_HISTORY_MODEL.id, SHORT_HISTORY_MODEL.version)]),
    })
    expect(shortReference.verdicts[0]?.verdict).toBe('REJECT')
    const honest = await run({ rows: [row(current, registeredAt)], leakingModels: new Set() })
    expect(honest.verdicts[0]?.verdict).toBe('CONTINUE')
  })
})
