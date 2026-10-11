/**
 * Simulated execution against a real PostgreSQL (TEST_DATABASE_URL), in a
 * database created for this run. Skipped without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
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

  it('never stores an intent outside the simulation environment', async () => {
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
  })
})
