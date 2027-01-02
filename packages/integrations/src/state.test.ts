import { describe, expect, it } from 'bun:test'
import type { IncidentCategory } from '@finance-os/provider-runtime/run-report'
import { createIntegrationRegistry } from './providers'
import { applyFreshness, applyRun, type ProviderStateSnapshot, type RunReport } from './state'

const registry = createIntegrationRegistry()
const powens = registry.policyOf('powens')!
const enedis = registry.policyOf('enedis')!
const t0 = new Date('2026-12-01T00:00:00.000Z')
const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000)

const run = (
  minute: number,
  outcome: RunReport['outcome'],
  errorClass?: IncidentCategory
): RunReport => ({
  provider: 'powens',
  operation: 'sync',
  outcome,
  ...(errorClass ? { errorClass } : {}),
  durationMs: 10,
  requestId: `req-${minute}`,
  at: at(minute),
})

const replay = (runs: ReadonlyArray<RunReport>, policy = powens) => {
  let state: ProviderStateSnapshot | null = null
  const states: string[] = []
  for (const item of runs) {
    state = applyRun(state, item, policy).next
    states.push(state.state)
  }
  return { state: state!, states }
}

describe('provider state hysteresis', () => {
  it('keeps a healthy provider healthy after one transient failure', () => {
    const { states } = replay([run(0, 'success'), run(1, 'failure', 'network')])
    expect(states).toEqual(['healthy', 'healthy'])
  })

  it('degrades then goes unavailable only after the configured streak', () => {
    const { states } = replay([
      run(0, 'failure', 'provider_downtime'),
      run(1, 'failure', 'provider_downtime'),
      run(2, 'failure', 'provider_downtime'),
      run(3, 'failure', 'provider_downtime'),
    ])
    expect(states).toEqual(['healthy', 'degraded', 'degraded', 'unavailable'])
  })

  it('never marks a provider unavailable for rate limits', () => {
    const runs = Array.from({ length: 6 }, (_, index) => run(index, 'failure', 'rate_limit'))
    expect(replay(runs).state.state).toBe('degraded')
  })

  it('needs repeated identical code defects before broken', () => {
    const { states } = replay([
      run(0, 'failure', 'schema_change'),
      run(1, 'failure', 'schema_change'),
    ])
    expect(states).toEqual(['degraded', 'broken'])
    const mixed = replay([run(0, 'failure', 'schema_change'), run(1, 'failure', 'parsing_bug')])
    expect(mixed.state.state).toBe('degraded')
  })

  it('asks for owner action at once on expired auth or revoked consent', () => {
    expect(replay([run(0, 'failure', 'auth_expired')]).state.state).toBe('auth_required')
    expect(replay([run(0, 'failure', 'invalid_config')]).state.state).toBe('auth_required')
  })

  it('recovers from a sticky state only after enough successes', () => {
    const { states } = replay([
      run(0, 'failure', 'schema_change'),
      run(1, 'failure', 'schema_change'),
      run(2, 'success'),
      run(3, 'success'),
    ])
    expect(states).toEqual(['degraded', 'broken', 'degraded', 'healthy'])
  })

  it('goes back to healthy at once from a transient degradation', () => {
    const { states } = replay([
      run(0, 'failure', 'network'),
      run(1, 'failure', 'network'),
      run(2, 'success'),
    ])
    expect(states).toEqual(['healthy', 'degraded', 'healthy'])
  })

  it('marks a skipped run for missing configuration as disabled without counting a failure', () => {
    const step = applyRun(null, { ...run(0, 'skipped'), skipReason: 'not_configured' }, powens)
    expect(step.next.state).toBe('disabled')
    expect(step.next.consecutiveFailures).toBe(0)
  })

  it('reports a transition only when the state changes', () => {
    const first = applyRun(null, run(0, 'success'), powens)
    expect(first.transition).toEqual({ from: null, to: 'healthy' })
    expect(applyRun(first.next, run(1, 'success'), powens).transition).toBeNull()
  })
})

describe('freshness', () => {
  it('uses per-provider budgets: a day-old Enedis feed is on time, Powens is late after 36 h', () => {
    const fresh = applyRun(null, { ...run(0, 'success'), provider: 'enedis' }, enedis).next
    expect(applyFreshness(fresh, enedis, at(30 * 60)).next.state).toBe('healthy')
    expect(applyFreshness(fresh, enedis, at(55 * 60)).next.state).toBe('delayed')
    const sync = applyRun(null, run(0, 'success'), powens).next
    expect(applyFreshness(sync, powens, at(37 * 60)).transition).toEqual({
      from: 'healthy',
      to: 'delayed',
    })
  })

  it('leaves on-demand providers alone', () => {
    const discord = registry.policyOf('discord')!
    const state = applyRun(null, { ...run(0, 'success'), provider: 'discord' }, discord).next
    expect(applyFreshness(state, discord, at(100_000)).transition).toBeNull()
  })
})
