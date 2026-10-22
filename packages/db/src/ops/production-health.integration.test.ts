/**
 * Production health facts read from a real PostgreSQL, in a database created
 * for this run. Skipped without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { createDecisionRepository } from '../decision/repository'
import { createMarketDataRepository } from '../market-data/repository'
import { runMigrations } from '../migrate'
import { createResearchRepository } from '../research/repository'
import {
  createProductionHealthRepository,
  evaluateProductionHealth,
  M0_MODEL_ID,
  MARKET_RETURNS_FAMILY,
} from './production-health'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `h${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_health_${run}`

describe.skipIf(!baseUrl)('production health facts against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('reports an empty plane as unknown or critical, never as healthy', async () => {
    const now = new Date()
    const facts = await createProductionHealthRepository(client.db).collectFacts(now)
    expect(facts.marketData).toEqual([])
    expect(facts.backups).toEqual({
      lastBackupAt: null,
      lastVerifyAt: null,
      lastVerifyPassed: null,
    })
    const report = evaluateProductionHealth({ facts, projector: { state: 'disabled' }, now })
    const byId = Object.fromEntries(report.checks.map(check => [check.id, check.status]))
    expect(byId).toMatchObject({
      market_data_freshness: 'unknown',
      decision_cycle: 'critical',
      backup_age: 'critical',
      restore_verification_age: 'critical',
    })
    expect(report.status).toBe('critical')
  })

  it('reads freshness, forecasts, calibration, cycles, dead letters and backup runs', async () => {
    const now = new Date()
    const day = (offset: number) =>
      new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10)
    const market = createMarketDataRepository(client.db)
    await market.upsertInstruments([
      {
        id: `${run}:etf`,
        name: 'ETF',
        marketKind: 'etf',
        ledgerKind: 'etf',
        assetClass: 'equity',
        currency: 'EUR',
        isin: null,
        calendar: 'CRYPTO',
        distribution: 'accumulating',
        isBroadIndex: true,
        peaEligible: true,
        tradable: true,
        listedFrom: null,
        providerSymbols: {},
      },
    ])
    await market.recordBars([
      {
        instrumentId: `${run}:etf`,
        session: day(-6),
        open: 1,
        high: 1,
        low: 1,
        close: 1,
        volume: 1,
        currency: 'EUR',
        priceBasis: 'raw',
        source: 'test',
        availableAt: new Date(now.getTime() - 5 * 86_400_000).toISOString(),
      },
    ])

    const research = createResearchRepository(client.db)
    const forecast = (id: string, resolvesAt: Date, issuedAt: Date) =>
      research.issueForecast({
        id,
        family: MARKET_RETURNS_FAMILY as never,
        target: { instrumentId: `${run}:etf` },
        horizonDays: 21,
        issuedAt,
        knowledgeWatermark: issuedAt,
        resolvesAt,
        distribution: { kind: 'quantiles', levels: [], values: [] } as never,
        modelId: M0_MODEL_ID,
        modelVersion: '1',
        resolutionRule: { source: 'test', method: 'test', resolvableAt: 'test' },
        status: 'issued',
        abstentionCode: null,
      })
    await forecast(`${run}-today`, new Date(now.getTime() + 30 * 86_400_000), now)
    await forecast(
      `${run}-overdue`,
      new Date(now.getTime() - 10 * 86_400_000),
      new Date(now.getTime() - 40 * 86_400_000)
    )
    await forecast(
      `${run}-resolved`,
      new Date(now.getTime() - 2 * 86_400_000),
      new Date(now.getTime() - 30 * 86_400_000)
    )
    await research.recordResolution({
      forecastId: `${run}-resolved`,
      resolvedAt: now,
      outcome: { value: 0.01 },
      scores: { crps: 0.01, inside90: 1 },
      resolverVersion: 'test',
    })

    const decision = createDecisionRepository(client.db)
    await decision.appendEpisode({
      id: `${run}-cycle`,
      kind: 'cycle',
      trigger: {},
      // The cycle stamps decidedAt when it starts; recorded_at minus decided_at is its duration.
      decidedAt: new Date(Date.now() - 5_000),
      knowledgeWatermark: new Date(now.getTime() - 3_600_000),
      engineVersion: 'test',
      rules: [],
      inputs: {},
      candidates: [],
      decision: {},
      riskGate: {},
      dataQuality: {},
      recommendations: [
        { id: `${run}-r1`, book: 'core', action: 'ABSTAIN', priority: 1, payload: {} },
        { id: `${run}-r2`, book: 'core', action: 'HOLD', priority: 2, payload: {} },
      ],
    })
    const dead = await decision.enqueueNotification({
      channel: 'discord_system',
      privacyLevel: 'P0',
      idempotencyKey: `${run}-dead`,
      payload: { text: 'test' },
    })
    await decision.markNotificationFailed({
      id: dead.id ?? 0,
      errorCode: 'HTTP_404',
      now,
      maxAttempts: 0,
    })

    await client.sql`
      insert into ops_backup_run (kind, passed, dump_file, detail, completed_at)
      values ('backup', true, 'finance_os.dump', '{}', ${new Date(now.getTime() - 2 * 3_600_000).toISOString()}),
             ('verify', false, 'finance_os.dump', '{}', ${new Date(now.getTime() - 3_600_000).toISOString()})
    `

    const facts = await createProductionHealthRepository(client.db).collectFacts(now)
    expect(facts.marketData).toEqual([
      { instrumentId: `${run}:etf`, calendar: 'CRYPTO', lastSession: day(-6) },
    ])
    expect(facts.forecasts.issuedToday).toBe(1)
    expect(facts.forecasts.overdueResolutions).toBe(1)
    expect(facts.calibration).toEqual({ resolved: 1, inside90: 1 })
    expect(facts.decisionCycles.recommendations).toBe(2)
    expect(facts.decisionCycles.abstentions).toBe(1)
    expect(facts.decisionCycles.durationsMs).toHaveLength(1)
    expect(facts.notifications.deadLetters).toBe(1)
    expect(facts.backups.lastVerifyPassed).toBe(false)
    expect(facts.backups.lastBackupAt).not.toBeNull()

    const report = evaluateProductionHealth({
      facts,
      projector: { state: 'disabled' },
      now,
    })
    const byId = Object.fromEntries(report.checks.map(check => [check.id, check.status]))
    expect(byId).toMatchObject({
      market_data_freshness: 'critical',
      forecast_resolution_backlog: 'warning',
      decision_cycle: 'ok',
      notification_dead_letters: 'warning',
      backup_age: 'ok',
      restore_verification_age: 'critical',
    })
    // Backup runs are evidence: append-only.
    let refused = ''
    try {
      await client.sql`delete from ops_backup_run`
    } catch (error) {
      refused = error instanceof Error ? error.message : String(error)
    }
    expect(refused).toContain('append-only')
  })
})
