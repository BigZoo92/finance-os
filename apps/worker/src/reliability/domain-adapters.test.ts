import { describe, expect, it } from 'bun:test'
import { HOME_PROVIDER_ERROR_CODES } from '@finance-os/home/provider'
import type { SyncRunSummary } from '@finance-os/home/sync'
import { createIntegrationRegistry, INCIDENT_CATEGORIES } from '@finance-os/integrations'
import type { RiftNormalizerSummary } from '../rift/normalizer'
import {
  chessTickRunReports,
  type CollectorRunReport,
  collectorRunReport,
  createCollectorRunAdapter,
  HOME_ERROR_CATEGORY,
  homeRunReport,
  riftNormalizerRunReport,
} from './domain-adapters'

const registry = createIntegrationRegistry()

const homeSummary = (overrides: Partial<SyncRunSummary> = {}): SyncRunSummary => ({
  trigger: 'daily',
  requestId: 'wrk-home-1',
  status: 'succeeded',
  startedAt: '2026-12-07T06:00:00.000Z',
  finishedAt: '2026-12-07T06:00:02.500Z',
  rangeStart: '2026-12-01',
  rangeEnd: '2026-12-06',
  requestCount: 1,
  daysInserted: 3,
  daysCorrected: 1,
  curveIntervalsUpserted: 0,
  latestDay: '2026-12-06',
  missingRecentDays: [],
  errorCode: null,
  backfillCompleted: true,
  ...overrides,
})

describe('homeRunReport (Enedis)', () => {
  it('maps every Conso API error code to an incident category', () => {
    for (const code of HOME_PROVIDER_ERROR_CODES) {
      expect(INCIDENT_CATEGORIES).toContain(HOME_ERROR_CATEGORY[code])
    }
    expect(HOME_ERROR_CATEGORY.ConsentRevoked).toBe('revoked_consent')
    expect(HOME_ERROR_CATEGORY.SchemaChanged).toBe('schema_change')
  })

  it('reports a successful run with duration, request id and day count', () => {
    const run = homeRunReport(homeSummary())
    expect(run).toEqual({
      provider: 'enedis',
      operation: 'daily-consumption',
      outcome: 'success',
      durationMs: 2500,
      requestId: 'wrk-home-1',
      itemCount: 4,
    })
    expect(registry.policyOf(run.provider)).toBeDefined()
  })

  it('treats a partial run with a transient cause as a success', () => {
    const run = homeRunReport(homeSummary({ status: 'partial', errorCode: 'NotYetPublished' }))
    expect(run.outcome).toBe('success')
  })

  it('keeps a partial run with an owner or code cause as a failure', () => {
    expect(
      homeRunReport(homeSummary({ status: 'partial', errorCode: 'SchemaChanged' }))
    ).toMatchObject({ outcome: 'failure', errorClass: 'schema_change' })
    expect(
      homeRunReport(homeSummary({ status: 'failed', errorCode: 'ConsentExpired' }))
    ).toMatchObject({ outcome: 'failure', errorClass: 'auth_expired' })
  })

  it('maps a failed run without a code to provider downtime and a skipped run to skipped', () => {
    expect(homeRunReport(homeSummary({ status: 'failed' }))).toMatchObject({
      outcome: 'failure',
      errorClass: 'provider_downtime',
    })
    expect(homeRunReport(homeSummary({ status: 'skipped' })).outcome).toBe('skipped')
    expect(homeRunReport(homeSummary({ requestId: null })).requestId).toBe('n/a')
  })
})

const riftSummary = (overrides: Partial<RiftNormalizerSummary> = {}): RiftNormalizerSummary => ({
  fetched: 3,
  processed: 3,
  issues: 0,
  failed: 0,
  byKind: {},
  issueReasons: {},
  ...overrides,
})

describe('riftNormalizerRunReport (riot)', () => {
  const ok = (summary: RiftNormalizerSummary) =>
    riftNormalizerRunReport({ status: 'ok', summary, durationMs: 40 }, 'wrk-rift-1')

  it('does not report an idle pass', () => {
    expect(ok(riftSummary({ fetched: 0, processed: 0 }))).toBeNull()
  })

  it('reports a clean pass and ignores upstream error documents', () => {
    expect(ok(riftSummary({ issues: 1, issueReasons: { upstream_status: 1 } }))).toEqual({
      provider: 'riot',
      operation: 'normalize',
      outcome: 'success',
      durationMs: 40,
      requestId: 'wrk-rift-1',
      itemCount: 3,
    })
  })

  it('classifies payload drift as a schema change and missing mappings as a mapping bug', () => {
    expect(ok(riftSummary({ issueReasons: { invalid_payload: 1, unsupported: 1 } }))).toMatchObject(
      { outcome: 'failure', errorClass: 'schema_change' }
    )
    expect(ok(riftSummary({ issueReasons: { missing_key: 2 } }))).toMatchObject({
      outcome: 'failure',
      errorClass: 'mapping_bug',
    })
  })

  it('treats storage failures as transient', () => {
    expect(ok(riftSummary({ failed: 1, processed: 2 }))).toMatchObject({
      outcome: 'failure',
      errorClass: 'network',
    })
    expect(
      riftNormalizerRunReport(
        { status: 'error', operation: 'fetchBatch', durationMs: 5 },
        'wrk-rift-2'
      )
    ).toMatchObject({ outcome: 'failure', errorClass: 'network', requestId: 'wrk-rift-2' })
  })
})

describe('chessTickRunReports (chesscom)', () => {
  const tick = (result: {
    documents?: number
    failedDocuments?: number
    analyses?: string[]
    failures?: string[]
  }) =>
    chessTickRunReports(
      {
        status: 'ok',
        durationMs: 900,
        result: {
          normalized: {
            documents: result.documents ?? 0,
            games: 2,
            skipped: 0,
            failedDocuments: result.failedDocuments ?? 0,
          },
          analyses: result.analyses ?? [],
          failures: result.failures ?? [],
        },
      },
      'wrk-chess-1'
    )

  it('reports nothing for an idle tick', () => {
    expect(tick({})).toEqual([])
  })

  it('reports normalization and analysis successes separately', () => {
    expect(tick({ documents: 1, analyses: ['done', 'done', 'cancelled'] })).toEqual([
      {
        provider: 'chesscom',
        durationMs: 900,
        requestId: 'wrk-chess-1',
        operation: 'normalize',
        outcome: 'success',
        itemCount: 2,
      },
      {
        provider: 'chesscom',
        durationMs: 900,
        requestId: 'wrk-chess-1',
        operation: 'analysis',
        outcome: 'success',
        itemCount: 2,
      },
    ])
  })

  it('maps chess-core failure codes to categories', () => {
    const analysis = (code: string) =>
      tick({ analyses: ['failed'], failures: [code] }).find(run => run.operation === 'analysis')
    expect(analysis('CHESS_CORE_SPAWN')?.errorClass).toBe('invalid_config')
    expect(analysis('CHESS_CORE_TIMEOUT')?.errorClass).toBe('provider_downtime')
    expect(analysis('CHESS_CORE_EXIT')?.errorClass).toBe('application_regression')
    expect(analysis('CHESS_CORE_EMPTY_OUTPUT')?.errorClass).toBe('parsing_bug')
    expect(analysis('CHESS_CORE_UNKNOWN')?.errorClass).toBe('application_regression')
  })

  it('reports a set-aside archive as a parsing failure', () => {
    expect(tick({ documents: 2, failedDocuments: 1 })).toEqual([
      {
        provider: 'chesscom',
        durationMs: 900,
        requestId: 'wrk-chess-1',
        operation: 'normalize',
        outcome: 'failure',
        errorClass: 'parsing_bug',
      },
    ])
  })

  it('reports a failed tick (chess-core cannot start) as a configuration failure', () => {
    expect(chessTickRunReports({ status: 'error', durationMs: 3 }, 'wrk-chess-2')).toEqual([
      {
        provider: 'chesscom',
        durationMs: 3,
        requestId: 'wrk-chess-2',
        operation: 'normalize',
        outcome: 'failure',
        errorClass: 'invalid_config',
      },
    ])
  })
})

const collectorReport = (overrides: Partial<CollectorRunReport> = {}): CollectorRunReport => ({
  runId: 'r1',
  status: 'ok',
  startedAt: '2026-12-07T05:00:00Z',
  finishedAt: '2026-12-07T05:00:30Z',
  inserted: 4,
  errors: {},
  ...overrides,
})

describe('collectorRunReport', () => {
  it('maps an ok run to a success at the run timestamp', () => {
    expect(collectorRunReport('chesscom', collectorReport())).toEqual({
      provider: 'chesscom',
      operation: 'collect',
      outcome: 'success',
      durationMs: 30_000,
      requestId: 'collector-r1',
      at: new Date('2026-12-07T05:00:30Z'),
      itemCount: 4,
    })
  })

  it('reports Data Dragon under riot with its own operation', () => {
    expect(collectorRunReport('ddragon', collectorReport())).toMatchObject({
      provider: 'riot',
      operation: 'collect-ddragon',
    })
  })

  it('classifies error codes by precedence and ignores missing resources', () => {
    const errorClass = (errors: Record<string, number>, status = 'partial') =>
      collectorRunReport('riot', collectorReport({ status, errors }))
    expect(errorClass({ network: 2, unauthorized: 1 })?.errorClass).toBe('auth_expired')
    expect(errorClass({ http_503: 1, invalid_json: 1 })?.errorClass).toBe('schema_change')
    expect(errorClass({ budget_exhausted: 1 })?.errorClass).toBe('rate_limit')
    expect(errorClass({ http_502: 3 })?.errorClass).toBe('provider_downtime')
    expect(errorClass({ store: 1 }, 'failed')?.errorClass).toBe('network')
    expect(errorClass({ not_found: 2 })?.outcome).toBe('success')
    expect(errorClass({}, 'failed')).toMatchObject({
      outcome: 'failure',
      errorClass: 'provider_downtime',
    })
  })

  it('skips runs that were skipped or have no timestamp', () => {
    expect(collectorRunReport('riot', collectorReport({ status: 'skipped' }))).toBeNull()
    expect(collectorRunReport('riot', { status: 'ok' })).toBeNull()
  })
})

describe('createCollectorRunAdapter', () => {
  const setup = () => {
    let rows: { provider: string; report: CollectorRunReport }[] = []
    const recorded: unknown[] = []
    const logs: unknown[] = []
    let fail = false
    const adapter = createCollectorRunAdapter({
      readLastRuns: async () => {
        if (fail) throw new Error('relation "ingest_cursor" does not exist')
        return rows
      },
      recordRun: async run => {
        recorded.push(run)
      },
      log: event => logs.push(event),
    })
    return {
      adapter,
      recorded,
      logs,
      setRows: (next: typeof rows) => {
        rows = next
      },
      setFail: (value: boolean) => {
        fail = value
      },
    }
  }

  it('takes the first read as a baseline, then records each new run once', async () => {
    const t = setup()
    t.setRows([{ provider: 'chesscom', report: collectorReport() }])
    expect(await t.adapter.poll()).toBe(0)
    expect(await t.adapter.poll()).toBe(0)

    t.setRows([
      {
        provider: 'chesscom',
        report: collectorReport({ runId: 'r2', finishedAt: '2026-12-07T06:00:00Z' }),
      },
      { provider: 'riot', report: collectorReport({ runId: 'r3' }) },
      { provider: 'enedis', report: collectorReport({ runId: 'r4' }) },
    ])
    expect(await t.adapter.poll()).toBe(2)
    expect(await t.adapter.poll()).toBe(0)
    expect(t.recorded.map(run => (run as { requestId: string }).requestId)).toEqual([
      'collector-r2',
      'collector-r3',
    ])
  })

  it('never records an older run read later', async () => {
    const t = setup()
    t.setRows([
      { provider: 'riot', report: collectorReport({ finishedAt: '2026-12-07T06:00:00Z' }) },
    ])
    await t.adapter.poll()
    t.setRows([
      { provider: 'riot', report: collectorReport({ finishedAt: '2026-12-07T05:00:00Z' }) },
    ])
    expect(await t.adapter.poll()).toBe(0)
  })

  it('logs a read failure without a message and keeps polling', async () => {
    const t = setup()
    t.setFail(true)
    expect(await t.adapter.poll()).toBe(0)
    expect(t.logs).toEqual([
      { level: 'warn', msg: 'collector run reports not read', errName: 'Error' },
    ])
    t.setFail(false)
    t.setRows([{ provider: 'riot', report: collectorReport() }])
    expect(await t.adapter.poll()).toBe(0)
  })
})
