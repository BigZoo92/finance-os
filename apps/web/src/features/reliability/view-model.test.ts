import { describe, expect, it } from 'vitest'
import type { ReliabilityResponse } from './types'
import { createReliabilityViewModel, formatAge, providerStateView } from './view-model'

const base: ReliabilityResponse = {
  mode: 'demo',
  generatedAt: '2026-12-01T08:00:00.000Z',
  discordMode: 'dry_run',
  repair: { enabled: false, mode: 'A', autoMerge: false },
  killSwitches: { global: false, scopes: [{ scope: 'enedis', source: 'db', reason: null }] },
  providers: [
    {
      provider: 'powens',
      label: 'Powens',
      domain: 'finance',
      state: 'healthy',
      stateSince: null,
      freshnessMinutes: 95,
      delayedAfterMinutes: 2160,
      lastRunAt: null,
      lastErrorClass: null,
      consecutiveFailures: 0,
      retryRequestedAt: null,
    },
    {
      provider: 'enedis',
      label: 'Enedis',
      domain: 'home',
      state: 'broken',
      stateSince: null,
      freshnessMinutes: 3000,
      delayedAfterMinutes: 3240,
      lastRunAt: null,
      lastErrorClass: 'schema_change',
      consecutiveFailures: 2,
      retryRequestedAt: null,
    },
  ],
  runs: [],
  incidents: [
    {
      id: 1,
      provider: 'enedis',
      category: 'schema_change',
      severity: 'P1',
      status: 'escalated',
      repairable: true,
      occurrences: 2,
      fingerprint: 'abc',
      firstSeenAt: '',
      lastSeenAt: '',
      recoveredAt: null,
    },
    {
      id: 2,
      provider: 'riot',
      category: 'rate_limit',
      severity: 'P2',
      status: 'recovered',
      repairable: false,
      occurrences: 1,
      fingerprint: 'def',
      firstSeenAt: '',
      lastSeenAt: '',
      recoveredAt: '',
    },
  ],
  repairs: [],
  notices: [],
}

describe('reliability view model', () => {
  it('summarizes states and labels demo data', () => {
    const model = createReliabilityViewModel(base)!
    expect(model.isDemo).toBe(true)
    expect(model.summary).toBe('1 intégration à surveiller.')
    expect(model.discordLabel).toBe('Discord en simulation')
    expect(model.activeIncidents.map(i => i.id)).toEqual([1])
    expect(model.providers[1]).toMatchObject({
      stopped: true,
      error: 'Schéma modifié',
      age: 'il y a 2 j',
    })
  })

  it('maps every state to a label and tone, unknown included', () => {
    expect(providerStateView('broken')).toEqual({ label: 'En panne', tone: 'negative' })
    expect(providerStateView('unknown').tone).toBe('neutral')
    expect(formatAge(null)).toBeNull()
    expect(formatAge(5)).toBe('il y a 5 min')
  })

  it('uses French copy without middle dot, em dash or semicolon', () => {
    const model = createReliabilityViewModel({
      ...base,
      mode: 'admin',
      repair: { enabled: true, mode: 'A', autoMerge: false },
    })!
    for (const text of [
      model.summary,
      model.discordLabel,
      model.repairLabel,
      model.autoMergeLabel,
    ]) {
      expect(text).not.toMatch(/[·—;]/)
    }
  })
})
