/**
 * Research registry, graph journal and simulation-only execution records
 * against a real PostgreSQL (TEST_DATABASE_URL); skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import {
  createExecutionRepository,
  createGraphJournalRepository,
  createResearchRepository,
  type ExecutionRepository,
  type GraphJournalRepository,
  type ResearchRepository,
} from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe.skipIf(!databaseUrl)('research, graph journal and execution records', () => {
  let client: ReturnType<typeof createDbClient>
  let research: ResearchRepository
  let graph: GraphJournalRepository
  let execution: ExecutionRepository

  beforeAll(async () => {
    if (!databaseUrl) return
    await runMigrations({ databaseUrl })
    client = createDbClient(databaseUrl)
    research = createResearchRepository(client.db)
    graph = createGraphJournalRepository(client.db)
    execution = createExecutionRepository(client.db)
  })

  afterAll(async () => {
    await client?.close()
  })

  it('registers forecasts before their outcome and resolves them once', async () => {
    const base = {
      family: 'household_flows' as const,
      target: { kind: 'essential_spend', month: '2026-11' },
      horizonDays: 30,
      issuedAt: new Date('2026-10-31T07:00:00Z'),
      knowledgeWatermark: new Date('2026-10-31T06:00:00Z'),
      resolvesAt: new Date('2026-12-01T00:00:00Z'),
      distribution: {
        kind: 'quantiles' as const,
        levels: [0.1, 0.5, 0.9],
        values: [2100, 2350, 2600],
      },
      modelId: `flows-seasonal-${run}`,
      modelVersion: '1',
      resolutionRule: {
        source: 'ledger',
        method: 'sum essential outflows',
        resolvableAt: '2026-12-01',
      },
      status: 'issued' as const,
    }
    await expect(
      research.issueForecast({ ...base, id: `${run}-bad`, resolvesAt: base.issuedAt })
    ).rejects.toThrow('issued before it resolves')
    await expect(
      research.issueForecast({
        ...base,
        id: `${run}-bad2`,
        knowledgeWatermark: new Date('2026-11-01T00:00:00Z'),
      })
    ).rejects.toThrow('knowledge watermark')

    const issued = await research.issueForecast({ ...base, id: `${run}-f1` })
    expect(issued.created).toBe(true)
    expect((await research.issueForecast({ ...base, id: `${run}-f1` })).created).toBe(false)

    const before = await research.dueForResolution({
      now: new Date('2026-11-15T00:00:00Z'),
      limit: 1000,
    })
    expect(before.some(row => row.id === `${run}-f1`)).toBe(false)
    const due = await research.dueForResolution({
      now: new Date('2026-12-02T00:00:00Z'),
      limit: 5000,
    })
    expect(due.some(row => row.id === `${run}-f1`)).toBe(true)

    const resolution = {
      forecastId: `${run}-f1`,
      resolvedAt: new Date('2026-12-02T00:00:00Z'),
      outcome: { value: 2420 },
      scores: { crps: 61.2 },
      resolverVersion: 'flows-resolver-1',
    }
    expect((await research.recordResolution(resolution)).created).toBe(true)
    expect((await research.recordResolution(resolution)).created).toBe(false)
    const resolved = await research.resolvedForecasts({
      family: 'household_flows',
      modelId: base.modelId,
    })
    expect(resolved.map(row => [row.id, row.scores])).toEqual([[`${run}-f1`, { crps: 61.2 }]])
  })

  it('keeps the model status history and counts every trial', async () => {
    const modelId = `vol-har-${run}`
    expect(
      (
        await research.registerModel({
          modelId,
          version: '1',
          family: 'realized_volatility',
          kind: 'challenger',
          hypothesis: 'HAR beats the implied-volatility reference in QLIKE',
          preRegistration: {
            minEffect: 0.02,
            scoreRule: 'qlike',
            alpha: 0.05,
            maxDurationDays: 540,
          },
          registeredAt: new Date('2026-10-10T00:00:00Z'),
          initialStatus: 'proposed',
        })
      ).created
    ).toBe(true)
    await research.recordModelStatus({
      modelId,
      version: '1',
      toStatus: 'shadow',
      evidence: { dsr: 0.97, pbo: 0.1 },
      reason: 'offline gates passed',
      decidedAt: new Date('2026-10-11T00:00:00Z'),
    })
    expect((await research.modelStatus({ modelId, version: '1' }))?.status).toBe('shadow')
    const listed = (await research.listModels()).find(model => model.modelId === modelId)
    expect(listed?.history.map(event => [event.fromStatus, event.toStatus])).toEqual([
      [null, 'proposed'],
      ['proposed', 'shadow'],
    ])

    for (let index = 0; index < 3; index++) {
      await research.recordTrial({
        modelId,
        version: '1',
        kind: 'backtest',
        parameters: { window: 20 + index },
        dataWindow: { from: '2015-01-01', to: '2025-12-31' },
        metrics: { sharpe: 0.4 },
        startedAt: new Date('2026-10-10T00:00:00Z'),
        finishedAt: new Date('2026-10-10T00:01:00Z'),
      })
    }
    expect(await research.countTrials(`vol-har-${run}`)).toBe(3)
  })

  it('versions theses and replays the lab as known at a watermark', async () => {
    const thesisId = `usdc-${run}`
    const thesis = {
      thesisId,
      book: 'core' as const,
      subject: { token: 'USDC' },
      claim: 'USDC remains an authorized EMT held on an authorized CASP',
      assumptions: ['ESMA EMT register lists USDC'],
      invalidation: [{ kind: 'token_authorized', symbol: 'USDC' }],
      catalysts: [{ date: '2027-01-08', label: 'ESMA transition deadline' }],
      evidenceFor: [],
      evidenceAgainst: [],
      reviewBy: '2027-01-31',
      origin: 'rule' as const,
    }
    expect(await research.recordThesis({ ...thesis, status: 'ACTIVE' })).toBe(1)
    const beforeChange = new Date()
    await pause(25)
    expect(await research.recordThesis({ ...thesis, status: 'WEAKENED' })).toBe(2)

    const status = async (knownAt: Date) =>
      (await research.thesesAsOf({ knownAt, book: 'core' })).find(row => row.thesisId === thesisId)
        ?.status
    expect(await status(beforeChange)).toBe('ACTIVE')
    expect(await status(new Date())).toBe('WEAKENED')

    expect(
      (
        await research.recordOpportunity({
          id: `${run}-o1`,
          detectedAt: new Date('2026-10-10T08:00:00Z'),
          knowledgeWatermark: new Date('2026-10-10T07:00:00Z'),
          scanner: 'graph-second-order',
          subject: { country: 'TW' },
          rationale: { paths: 3 },
          disposition: 'discarded',
          forecastIds: [],
        })
      ).created
    ).toBe(true)
  })

  it('journals graph statements, retractions and an ordered changelog', async () => {
    const episodeId = `${run}-ep1`
    await graph.recordEpisode({
      id: episodeId,
      sourceKind: 'register',
      sourceRef: 'amf_psan_struck_off',
      title: 'AMF struck-off PSAN list',
      availableAt: new Date('2026-07-10T00:00:00Z'),
      firstSeenAt: new Date('2026-10-10T00:00:00Z'),
      independenceGroup: 'amf',
      partition: 'household',
    })
    const statement = {
      subjectType: 'Venue',
      subjectId: `binance-fr-${run}`,
      predicate: 'AUTHORIZED_FOR',
      objectType: 'Regulation',
      objectId: 'MiCA',
      validFrom: '2022-05-04',
      status: 'AUTHORITATIVE_FACT' as const,
      partition: 'household' as const,
      episodeId,
      method: 'registry' as const,
    }
    const first = await graph.assert(statement)
    expect(first.created).toBe(true)
    expect((await graph.assert(statement)).created).toBe(false)
    const beforeRetraction = new Date()
    await pause(25)
    const retracted = await graph.assert({
      ...statement,
      validTo: '2026-07-02',
      status: 'RETRACTED',
    })
    expect(retracted).toEqual({ key: first.key, version: 2, created: true })

    const statusAt = async (knownAt: Date) =>
      (await graph.assertionsAsOf({ knownAt, partition: 'household' })).find(
        row => row.assertionKey === first.key
      )?.status
    expect(await statusAt(beforeRetraction)).toBe('AUTHORITATIVE_FACT')
    expect(await statusAt(new Date())).toBe('RETRACTED')

    const changelog = await graph.changelogSince({ afterId: 0, limit: 100_000 })
    const mine = changelog.filter(row => row.assertionKey === first.key)
    expect(mine.map(row => row.version)).toEqual([1, 2])
    expect(mine[1]?.supersedesId).toBe(mine[0]?.id)
  })

  it('keeps execution records in simulation and transitions intents optimistically', async () => {
    const intent = {
      id: `${run}-i1`,
      venueId: 'ibkr_ie',
      accountId: 'ibkr:U1',
      instrumentId: 'isin:IE00B4L5Y983',
      side: 'BUY' as const,
      quantity: '3',
      limitPrice: '100.5',
      currency: 'EUR',
      notionalEur: '301.5',
      timeInForce: 'DAY' as const,
      canonicalHash: `${run}-hash`,
    }
    expect((await execution.createIntent(intent)).created).toBe(true)
    expect((await execution.createIntent({ ...intent, id: `${run}-i2` })).created).toBe(false)
    expect(
      await execution.transitionIntent({
        id: intent.id,
        from: 'PROPOSED',
        to: 'AWAITING_APPROVAL',
        detail: {},
      })
    ).toBe(true)
    expect(
      await execution.transitionIntent({
        id: intent.id,
        from: 'PROPOSED',
        to: 'APPROVED',
        detail: {},
      })
    ).toBe(false)

    let code = ''
    try {
      await client.sql`
        insert into exec_intent (id, environment, venue_id, account_id, instrument_id, side, quantity,
          limit_price, currency, notional_eur, time_in_force, canonical_hash, state)
        values (${`${run}-live`}, 'live', 'ibkr_ie', 'ibkr:U1', 'isin:IE00B4L5Y983', 'BUY', 1, 1, 'EUR', 1,
          'DAY', ${`${run}-live-hash`}, 'PROPOSED')
      `
    } catch (error) {
      code = (error as { code?: string }).code ?? ''
    }
    expect(code).toBe('23514')

    await execution.recordKillSwitch({ state: 'TRIPPED', reason: `drill ${run}`, actor: 'owner' })
    expect((await execution.killSwitchState())?.state).toBe('TRIPPED')
    await execution.recordKillSwitch({
      state: 'ARMED',
      reason: `drill ${run} done`,
      actor: 'owner',
    })
    expect((await execution.killSwitchState())?.state).toBe('ARMED')
  })
})
