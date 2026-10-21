import { describe, expect, it } from 'bun:test'
import {
  evaluateProductionHealth,
  type ProductionHealthFacts,
  type ProjectorHealth,
} from '@finance-os/db/ops'
import { findPrivacyViolation } from '../intelligence/privacy-guard'
import { runProductionHealthAlerts, startProductionHealthAlerts } from './production-health-alerts'

const NOW = new Date('2026-10-21T23:30:00.000Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)

/** Every check critical at once, to exercise each message the outbox may receive. */
const failing = (): ProductionHealthFacts => ({
  marketData: [
    { instrumentId: 'IE00B4L5Y983', calendar: 'XPAR', lastSession: '2026-10-12' },
    { instrumentId: 'btc', calendar: 'CRYPTO', lastSession: null },
  ],
  forecasts: { issuedToday: 0, overdueResolutions: 75, oldestOverdueAt: hoursAgo(300) },
  calibration: { resolved: 140, inside90: 101 },
  decisionCycles: {
    lastDecidedAt: hoursAgo(50),
    durationsMs: [],
    recommendations: 0,
    abstentions: 0,
  },
  notifications: { deadLetters: 3, oldestPendingAt: hoursAgo(12) },
  backups: { lastBackupAt: hoursAgo(80), lastVerifyAt: hoursAgo(24 * 20), lastVerifyPassed: false },
  walArchive: {
    archivedCount: 10,
    failedCount: 2,
    lastArchivedAt: hoursAgo(5),
    lastFailedAt: hoursAgo(1),
  },
})

const createOutbox = () => {
  const rows = new Map<
    string,
    { channel: string; privacyLevel: string; payload: Record<string, unknown> }
  >()
  return {
    rows,
    decision: {
      enqueueNotification: async (input: {
        channel: string
        privacyLevel: string
        idempotencyKey: string
        payload: Record<string, unknown>
      }) => {
        if (rows.has(input.idempotencyKey)) return { id: null, created: false }
        rows.set(input.idempotencyKey, input)
        return { id: rows.size, created: true }
      },
    },
  }
}

describe('production health alerts', () => {
  it('routes each critical check once a day to #finance-system, P0, through the privacy guard', async () => {
    const outbox = createOutbox()
    const logs: Array<Record<string, unknown>> = []
    const run = () =>
      runProductionHealthAlerts({
        health: { collectFacts: async () => failing() },
        decision: outbox.decision as never,
        projectorStatus: async () => ({ lag: 900, rebuildRequired: false }),
        now: NOW,
        log: event => logs.push(event),
      })
    const first = await run()
    const critical = first.report.checks.filter(check => check.status === 'critical')
    expect(critical.map(check => check.id)).toEqual([
      'market_data_freshness',
      'forecast_resolution_backlog',
      'calibration_drift',
      'graph_projector_lag',
      'decision_cycle',
      'backup_age',
      'restore_verification_age',
      'wal_archiving',
    ])
    expect(first.enqueued).toBe(critical.length)
    for (const row of outbox.rows.values()) {
      expect(row.channel).toBe('discord_system')
      expect(row.privacyLevel).toBe('P0')
      const text = String(row.payload.text)
      expect(text.startsWith('[SYSTÈME] ')).toBe(true)
      expect(findPrivacyViolation('P0', text)).toBeNull()
      expect(text).not.toContain('IE00B4L5Y983')
    }
    // Warnings stay in the logs and diagnostics; they do not page.
    expect([...outbox.rows.keys()].some(key => key.includes('notification_dead_letters'))).toBe(
      false
    )
    // The same day again: deduplicated by idempotency key.
    expect((await run()).enqueued).toBe(0)
    expect(logs.at(-1)).toMatchObject({ msg: 'production health evaluated', status: 'critical' })
  })

  it('treats an unreachable projector as a warning, never as a crash', async () => {
    const outbox = createOutbox()
    const result = await runProductionHealthAlerts({
      health: {
        collectFacts: async () => ({
          ...failing(),
          backups: { lastBackupAt: hoursAgo(1), lastVerifyAt: hoursAgo(1), lastVerifyPassed: true },
        }),
      },
      decision: outbox.decision as never,
      projectorStatus: async () => {
        throw new Error('neo4j down')
      },
      now: NOW,
      log: () => {},
    })
    expect(result.report.checks.find(check => check.id === 'graph_projector_lag')?.status).toBe(
      'warning'
    )
  })

  it('keeps every possible critical summary inside the P0 privacy rules', () => {
    const projectors: ProjectorHealth[] = [
      { state: 'ok', lag: 12_345, rebuildRequired: false },
      { state: 'ok', lag: 0, rebuildRequired: true },
    ]
    for (const projector of projectors) {
      for (const inside90 of [0, 101, 140]) {
        const report = evaluateProductionHealth({
          facts: { ...failing(), calibration: { resolved: 140, inside90 } },
          projector,
          now: NOW,
        })
        for (const check of report.checks) {
          expect(findPrivacyViolation('P0', `[SYSTÈME] ${check.summary}`)).toBeNull()
        }
      }
    }
  })

  it('never overlaps passes and survives a failed one', async () => {
    let tick: () => void = () => {}
    const logs: Array<Record<string, unknown>> = []
    let calls = 0
    let release: () => void = () => {}
    startProductionHealthAlerts({
      enabled: true,
      intervalMs: 1_000,
      run: () => {
        calls += 1
        return calls === 1
          ? new Promise<void>((_, reject) => {
              release = () => reject(new Error('database down'))
            })
          : Promise.resolve()
      },
      log: event => logs.push(event),
      setIntervalFn: handler => {
        tick = handler
        return 0 as unknown as ReturnType<typeof setInterval>
      },
    })
    tick()
    tick()
    expect(calls).toBe(1)
    release()
    await Bun.sleep(0)
    tick()
    expect(calls).toBe(2)
    expect(logs.some(event => event.msg === 'worker production health pass failed')).toBe(true)
    expect(
      startProductionHealthAlerts({
        enabled: false,
        intervalMs: 1,
        run: async () => {},
        log: () => {},
      })
    ).toBeNull()
  })
})
