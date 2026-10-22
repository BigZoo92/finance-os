import { describe, expect, it } from 'bun:test'
import { sealPreregistration } from '@finance-os/finance-engine/evaluation'
import {
  buildMarketPreregistration,
  createGarchForecaster,
  type ResolvedPair,
} from '@finance-os/finance-engine/forecast-market'
import { runMarketGovernance } from './market-governance'

const H7 = { sessions: 7, label: '7d' as const }
const garch = createGarchForecaster()
const registeredAt = new Date('2026-10-21T18:00:00.000Z')

/** A pre-registration sealed before the gate had group-sequential looks. */
const legacy = () => {
  const sealed = buildMarketPreregistration({
    forecaster: garch,
    horizon: H7,
    universe: ['crypto:BTC'],
    registeredAt: registeredAt.toISOString(),
    challengerCount: 6,
  })
  const { hash: _hash, ...content } = sealed
  const { groupSequential: _looks, ...rule } = content.promotionRule
  return sealPreregistration({ ...content, promotionRule: rule })
}

const run = async (pairs: ResolvedPair[]) => {
  const old = legacy()
  const registered: Array<{ hash: string; preregistration: Record<string, unknown> }> = []
  const verdicts: Array<{ registrationHash: string }> = []
  await runMarketGovernance(
    {
      alpha: {
        listRegistrations: async () =>
          [
            {
              id: 1,
              modelId: garch.id,
              modelVersion: garch.version,
              kind: 'forecast',
              preregistration: old,
              hash: old.hash,
              registeredAt,
              recordedAt: registeredAt,
            },
          ] as never,
        registerExperiment: async (row: {
          hash: string
          preregistration: Record<string, unknown>
        }) => {
          registered.push(row)
          return { created: true }
        },
        recordVerdict: async (row: { registrationHash: string }) => void verdicts.push(row),
        latestVerdicts: async () => [],
        resolvedMarketPairs: async () => pairs,
      },
      research: { modelStatus: async () => null, recordModelStatus: async () => undefined },
    } as never,
    {
      now: new Date('2026-10-22T18:00:00.000Z'),
      catalog: [
        { forecaster: garch, kind: 'challenger', initialStatus: 'shadow', horizons: ['7d'] },
      ],
      universe: { listed: [], crypto: ['crypto:BTC'] },
    }
  )
  return { old, registered, verdicts }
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

describe('market governance amendments', () => {
  it('amends a registration sealed without looks while none of its evidence has resolved', async () => {
    const { old, registered, verdicts } = await run([])
    expect(registered).toHaveLength(1)
    expect(registered[0]?.preregistration.amends).toBe(old.hash)
    // The gate is then evaluated on the amended registration.
    expect(verdicts[0]?.registrationHash).toBe(registered[0]?.hash)
  })

  it('never amends once prospective evidence of the original has resolved', async () => {
    const { old, registered, verdicts } = await run([pair('2026-10-22T08:00:00.000Z')])
    expect(registered).toEqual([])
    expect(verdicts[0]?.registrationHash).toBe(old.hash)
  })
})
