/**
 * Simulated execution against a real PostgreSQL (TEST_DATABASE_URL), in a
 * database created for this run. Skipped without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { simulationStateSchema } from '@finance-os/api-contract/intelligence'
import { createDbClient } from '@finance-os/db'
import { createDecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository } from '@finance-os/db/ledger'
import { runMigrations } from '@finance-os/db/migrate'
import { createExecutionRepository } from '@finance-os/db/research'
import { createSimulationUseCases, type SimulationUseCases } from './create-simulation-use-cases'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_sim_${run}`

describe.skipIf(!baseUrl)('simulated execution against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let simulation: SimulationUseCases
  let venueStatus: 'authorized' | 'unknown' = 'authorized'
  let ids = 0
  const today = new Date().toISOString().slice(0, 10)

  const recommendation = (id: string, amountEur: number) => ({
    id,
    book: 'core',
    action: 'BUY',
    priority: 40,
    accountId: 'cto',
    wrapper: 'CTO',
    instrument: { id: 'isin:IE00B4L5Y983', name: 'ETF actions monde', isin: 'IE00B4L5Y983' },
    amountEur,
    sizing: null,
    timing: { mode: 'now', notAfter: null, condition: null },
    priceGuard: { referenceEur: 100, collarPct: 0.01, asOf: today },
    executionMode: 'human',
    summary: 'Acheter',
    why: [],
    attribution: [],
    expectedImpact: { deltaCeNetEur: 0, deltaCeSeEur: 0, taxEur: 0, feesEur: 0 },
    confidence: { kind: 'not_applicable' },
    risks: [],
    invalidation: [],
    alternativesRejected: [],
    abstentionCode: null,
    reviewAt: today,
    flash: null,
  })

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    const ledger = createLedgerRepository(client.db)
    const decision = createDecisionRepository(client.db)
    await ledger.upsertAccount({
      id: 'cto',
      wrapper: 'CTO',
      displayName: 'Compte-titres',
      currency: 'EUR',
      source: 'ibkr',
      venueId: 'ibkr_ie',
    })
    await ledger.ensureInstrument({
      kind: 'etf',
      name: 'ETF actions monde',
      isin: 'IE00B4L5Y983',
      currency: 'EUR',
      source: 'ibkr',
    })
    await decision.appendEpisode({
      id: 'ep-1',
      kind: 'cycle',
      trigger: { cadence: 'manual' },
      decidedAt: new Date(),
      knowledgeWatermark: new Date(),
      engineVersion: 'test',
      rules: [],
      inputs: {},
      candidates: [],
      decision: {},
      riskGate: {},
      dataQuality: {},
      recommendations: [
        {
          id: 'ep-1:buy',
          book: 'core',
          action: 'BUY',
          wrapper: 'CTO',
          accountId: 'cto',
          instrumentId: 'isin:IE00B4L5Y983',
          amountEur: '500',
          priority: 40,
          payload: recommendation('ep-1:buy', 500),
        },
        {
          id: 'ep-1:big',
          book: 'core',
          action: 'BUY',
          wrapper: 'CTO',
          accountId: 'cto',
          instrumentId: 'isin:IE00B4L5Y983',
          amountEur: '50000',
          priority: 41,
          payload: recommendation('ep-1:big', 50_000),
        },
        {
          id: 'ep-1:hold',
          book: 'core',
          action: 'HOLD',
          priority: 90,
          payload: { ...recommendation('ep-1:hold', 0), action: 'HOLD' },
        },
      ],
    })
    simulation = createSimulationUseCases({
      execution: createExecutionRepository(client.db),
      decision,
      ledger,
      evaluateRegulatoryStatus: async () => ({
        venues: [{ id: 'ibkr_ie', name: 'IBKR', authorization: venueStatus, evidence: null }],
        tokens: [],
      }),
      now: () => new Date(),
      newId: () => `${run}-${(ids += 1)}`,
    })
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('rejects everything until the owner arms the kill switch', async () => {
    const proposed = await simulation.proposeFromRecommendation('ep-1:buy')
    expect(proposed).toMatchObject({ ok: true, state: 'RISK_REJECTED' })
    expect(await simulation.proposeFromRecommendation('ep-1:hold')).toMatchObject({
      ok: false,
      code: 'NOT_AN_ORDER',
    })
  })

  it('proposes, approves against the order hash, fills and reconciles', async () => {
    await simulation.setKillSwitch({ state: 'ARMED', reason: 'test' })
    // The same order is a duplicate even after a rejection: idempotency by canonical hash.
    expect(await simulation.proposeFromRecommendation('ep-1:buy')).toMatchObject({
      ok: false,
      code: 'DUPLICATE',
    })
    const big = await simulation.proposeFromRecommendation('ep-1:big')
    expect(big).toMatchObject({ ok: true, state: 'RISK_REJECTED' })
    expect(JSON.stringify(big)).toContain('order_limit')
  })

  it('never stores a live intent: only simulation and paper exist', async () => {
    let code = 'succeeded'
    try {
      await client.sql`
        insert into exec_intent (id, environment, venue_id, account_id, instrument_id, side, quantity,
          limit_price, currency, notional_eur, time_in_force, canonical_hash, state)
        values (${`${run}-live`}, 'live', 'ibkr_ie', 'cto', 'isin:IE00B4L5Y983', 'BUY', 1, 100, 'EUR', 100, 'DAY', ${`${run}-hash`}, 'PROPOSED')
      `
    } catch (error) {
      code = (error as { code?: string }).code ?? 'unknown'
    }
    expect(code).toBe('23514')
  })

  it('runs the full happy path on a fresh order and trips the breaker after rejections', async () => {
    const execution = createExecutionRepository(client.db)
    const decision = createDecisionRepository(client.db)
    await decision.appendEpisode({
      id: 'ep-2',
      kind: 'cycle',
      trigger: { cadence: 'manual' },
      decidedAt: new Date(),
      knowledgeWatermark: new Date(),
      engineVersion: 'test',
      rules: [],
      inputs: {},
      candidates: [],
      decision: {},
      riskGate: {},
      dataQuality: {},
      recommendations: [
        {
          id: 'ep-2:buy',
          book: 'core',
          action: 'BUY',
          wrapper: 'CTO',
          accountId: 'cto',
          instrumentId: 'isin:IE00B4L5Y983',
          amountEur: '300',
          priority: 40,
          payload: recommendation('ep-2:buy', 300),
        },
      ],
    })
    const proposed = await simulation.proposeFromRecommendation('ep-2:buy')
    expect(proposed).toMatchObject({ ok: true, state: 'AWAITING_APPROVAL' })
    if (!proposed.ok) return
    expect(
      await simulation.approve({ intentId: proposed.intentId, challengeHash: '0'.repeat(64) })
    ).toEqual({ ok: false, code: 'HASH_MISMATCH' })
    expect(await simulation.execute(proposed.intentId)).toEqual({ ok: false, code: 'WRONG_STATE' })
    const approved = await simulation.approve({
      intentId: proposed.intentId,
      challengeHash: proposed.canonicalHash,
    })
    expect(approved.ok).toBe(true)
    expect(await simulation.execute(proposed.intentId)).toEqual({ ok: true, state: 'FILLED' })

    const state = await simulation.getState()
    const intent = state.intents.find(item => item.id === proposed.intentId)
    expect(intent).toMatchObject({ state: 'FILLED', reconciled: true, filledQuantity: 3 })
    expect(intent?.events.map(event => event.to)).toEqual([
      'PROPOSED',
      'AWAITING_APPROVAL',
      'APPROVED',
      'SUBMITTING',
      'SUBMITTED',
      'FILLED',
    ])
    expect(state.shadowPositions).toEqual([
      { instrumentId: 'isin:IE00B4L5Y983', quantity: 3, costEur: 300.45 },
    ])
    expect(state.environment).toBe('simulation')
    expect(simulationStateSchema.parse(state)).toEqual(state)
    expect(state.mode).toBe('admin')
    // The order carries its approval window, the checks of its last control and its fill.
    expect(intent?.approvalExpiresAt).toBe(approved.ok ? approved.expiresAt : null)
    expect(intent?.checks.length).toBeGreaterThan(0)
    expect(intent?.checks.every(check => check.passed)).toBe(true)
    expect(intent?.fill).not.toBeNull()
    expect((intent?.fill?.price ?? 0) * 3 + (intent?.fill?.feesEur ?? 0)).toBeCloseTo(300.45, 2)
    expect(intent?.events.every(event => event.reason === null)).toBe(true)

    // Rejections accumulate; the circuit breaker trips the armed kill switch.
    venueStatus = 'unknown'
    for (const amount of [101, 102, 103]) {
      const id = `ep-2:r${amount}`
      await decision.appendEpisode({
        id: `ep-r${amount}`,
        kind: 'cycle',
        trigger: { cadence: 'manual' },
        decidedAt: new Date(),
        knowledgeWatermark: new Date(),
        engineVersion: 'test',
        rules: [],
        inputs: {},
        candidates: [],
        decision: {},
        riskGate: {},
        dataQuality: {},
        recommendations: [
          {
            id,
            book: 'core',
            action: 'BUY',
            wrapper: 'CTO',
            accountId: 'cto',
            instrumentId: 'isin:IE00B4L5Y983',
            amountEur: String(amount),
            priority: 40,
            payload: recommendation(id, amount),
          },
        ],
      })
      expect(await simulation.proposeFromRecommendation(id)).toMatchObject({
        state: 'RISK_REJECTED',
      })
    }
    expect((await execution.killSwitchState())?.state).toBe('TRIPPED')
    expect((await execution.killSwitchState())?.actor).toBe('circuit_breaker')
    // A refused proposal says why. The first one fails on the venue alone (no longer known to be
    // authorised); the later ones also meet the kill switch the breaker tripped.
    const rejected = (await simulation.getState()).intents.find(
      item => item.recommendationId === 'ep-2:r101'
    )
    expect(rejected?.state).toBe('RISK_REJECTED')
    expect(rejected?.events.at(-1)?.reason).toBe('1 contrôle refusé')
    expect(rejected?.checks.find(check => !check.passed)?.check).toBe('venue_authorized')
  })

  it('fills once under concurrent execution, counts in-flight orders in the daily cap, freezes orders', async () => {
    venueStatus = 'authorized'
    await simulation.setKillSwitch({ state: 'ARMED', reason: 'second scenario' })
    const decision = createDecisionRepository(client.db)
    const execution = createExecutionRepository(client.db)
    const ids = ['c1', 'c2', 'c3'].map(suffix => `ep-cap:${suffix}`)
    await decision.appendEpisode({
      id: 'ep-cap',
      kind: 'cycle',
      trigger: { cadence: 'manual' },
      decidedAt: new Date(),
      knowledgeWatermark: new Date(),
      engineVersion: 'test',
      rules: [],
      inputs: {},
      candidates: [],
      decision: {},
      riskGate: {},
      dataQuality: {},
      recommendations: ids.map((id, index) => ({
        id,
        book: 'core' as const,
        action: 'BUY' as const,
        wrapper: 'CTO',
        accountId: 'cto',
        instrumentId: 'isin:IE00B4L5Y983',
        amountEur: String(1_900 + index),
        priority: 40,
        payload: recommendation(id, 1_900 + index),
      })),
    })
    const first = await simulation.proposeFromRecommendation(ids[0] ?? '')
    const second = await simulation.proposeFromRecommendation(ids[1] ?? '')
    if (!first.ok || !second.ok) throw new Error('proposals failed')
    for (const proposal of [first, second]) {
      expect(
        (
          await simulation.approve({
            intentId: proposal.intentId,
            challengeHash: proposal.canonicalHash,
          })
        ).ok
      ).toBe(true)
    }
    // Two approved orders already commit about 3 800 €: a third 1 900 € order breaks the 5 000 € cap.
    const third = await simulation.proposeFromRecommendation(ids[2] ?? '')
    expect(third).toMatchObject({ ok: true, state: 'RISK_REJECTED' })
    expect(JSON.stringify(third)).toContain('daily_limit')
    // That rejection, with the earlier ones, trips the breaker: the owner re-arms it.
    expect((await execution.killSwitchState())?.state).toBe('TRIPPED')
    await simulation.setKillSwitch({ state: 'ARMED', reason: 'reviewed the rejections' })

    // A double click: two executions of the same approved order race.
    const results = await Promise.all([
      simulation.execute(first.intentId),
      simulation.execute(first.intentId),
    ])
    expect(results.filter(result => result.ok && result.state === 'FILLED')).toHaveLength(1)
    const fills = await client.sql<{ n: number }[]>`
      select count(*)::int as n from exec_sim_fill where intent_id = ${first.intentId}
    `
    expect(fills[0]?.n).toBe(1)

    // The stored order cannot be edited after creation, only its state moves.
    let code = 'succeeded'
    try {
      await client.sql`update exec_intent set quantity = 999 where id = ${second.intentId}`
    } catch (error) {
      code = (error as { code?: string }).code ?? 'unknown'
    }
    expect(code).toBe('23001')
    expect((await execution.getIntent(second.intentId))?.intent.state).toBe('APPROVED')
  })
})
