import { describe, expect, it } from 'bun:test'
import {
  evaluateProductionHealth,
  expectedLastSession,
  missingSessions,
  type HealthCheckId,
  type ProductionHealthFacts,
} from './production-health'

// Wednesday 2026-10-21, 23:30 UTC: every listed close of the day is public.
const NOW = new Date('2026-10-21T23:30:00.000Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)

const healthy = (): ProductionHealthFacts => ({
  marketData: [
    { instrumentId: 'etf', calendar: 'XPAR', lastSession: '2026-10-21' },
    { instrumentId: 'btc', calendar: 'CRYPTO', lastSession: '2026-10-20' },
  ],
  forecasts: { issuedToday: 12, overdueResolutions: 0, oldestOverdueAt: null },
  calibration: { resolved: 100, inside90: 90 },
  decisionCycles: {
    lastDecidedAt: hoursAgo(10),
    durationsMs: [4_000, 6_000],
    recommendations: 10,
    abstentions: 2,
  },
  notifications: { deadLetters: 0, oldestPendingAt: null },
  backups: { lastBackupAt: hoursAgo(5), lastVerifyAt: hoursAgo(30), lastVerifyPassed: true },
  walArchive: {
    archivedCount: 120,
    failedCount: 0,
    lastArchivedAt: hoursAgo(0.1),
    lastFailedAt: null,
  },
})

const statusOf = (
  facts: ProductionHealthFacts,
  id: HealthCheckId,
  projector: Parameters<typeof evaluateProductionHealth>[0]['projector'] = {
    state: 'ok',
    lag: 0,
    rebuildRequired: false,
  }
) => {
  const check = evaluateProductionHealth({ facts, projector, now: NOW }).checks.find(
    item => item.id === id
  )
  if (!check) throw new Error(`no check ${id}`)
  return check
}

describe('production health', () => {
  it('reports every check ok on a healthy plane', () => {
    const report = evaluateProductionHealth({
      facts: healthy(),
      projector: { state: 'ok', lag: 0, rebuildRequired: false },
      now: NOW,
    })
    expect(report.status).toBe('ok')
    expect(report.checks.map(check => [check.id, check.status])).toEqual([
      ['market_data_freshness', 'ok'],
      ['forecast_issuance', 'ok'],
      ['forecast_resolution_backlog', 'ok'],
      ['calibration_drift', 'ok'],
      ['graph_projector_lag', 'ok'],
      ['decision_cycle', 'ok'],
      ['decision_abstention_rate', 'ok'],
      ['notification_dead_letters', 'ok'],
      ['backup_age', 'ok'],
      ['restore_verification_age', 'ok'],
      ['wal_archiving', 'ok'],
    ])
  })

  it('expects the latest public session of each calendar', () => {
    expect(expectedLastSession('XPAR', NOW)).toBe('2026-10-21')
    expect(expectedLastSession('XPAR', new Date('2026-10-21T12:00:00.000Z'))).toBe('2026-10-20')
    // Monday morning: the last session is Friday.
    expect(expectedLastSession('XNYS', new Date('2026-10-19T08:00:00.000Z'))).toBe('2026-10-16')
    expect(expectedLastSession('CRYPTO', NOW)).toBe('2026-10-20')
    expect(missingSessions('XPAR', '2026-10-16', '2026-10-21')).toBe(3)
    expect(missingSessions('CRYPTO', '2026-10-16', '2026-10-21')).toBe(5)
  })

  it('flags stale market data per calendar: one session late warns, three are critical', () => {
    const facts = healthy()
    facts.marketData[0] = { instrumentId: 'etf', calendar: 'XPAR', lastSession: '2026-10-19' }
    expect(statusOf(facts, 'market_data_freshness').status).toBe('warning')
    facts.marketData[0] = { instrumentId: 'etf', calendar: 'XPAR', lastSession: '2026-10-16' }
    const check = statusOf(facts, 'market_data_freshness')
    expect(check.status).toBe('critical')
    expect(check.summary).toBe(
      'Données de marché : 1 instrument sans cours depuis 3 séances ou plus.'
    )
    facts.marketData.push({ instrumentId: 'new', calendar: 'XETR', lastSession: null })
    expect(statusOf(facts, 'market_data_freshness').metrics.stale).toBe(2)
  })

  it('flags a resolution backlog, and calibration only with enough resolutions', () => {
    const facts = healthy()
    facts.forecasts = { issuedToday: 0, overdueResolutions: 60, oldestOverdueAt: hoursAgo(200) }
    expect(statusOf(facts, 'forecast_resolution_backlog').status).toBe('critical')
    expect(statusOf(facts, 'forecast_issuance').status).toBe('warning')

    facts.calibration = { resolved: 100, inside90: 70 }
    const low = statusOf(facts, 'calibration_drift')
    expect(low.status).toBe('critical')
    expect(low.summary).toContain('70 %')
    facts.calibration = { resolved: 100, inside90: 99 }
    expect(statusOf(facts, 'calibration_drift').status).toBe('critical')
    facts.calibration = { resolved: 100, inside90: 80 }
    expect(statusOf(facts, 'calibration_drift').status).toBe('ok')
    facts.calibration = { resolved: 10, inside90: 2 }
    expect(statusOf(facts, 'calibration_drift').status).toBe('unknown')
  })

  it('flags projector lag, a late or slow decision cycle and abstentions', () => {
    const facts = healthy()
    expect(
      statusOf(facts, 'graph_projector_lag', { state: 'ok', lag: 3, rebuildRequired: false }).status
    ).toBe('warning')
    expect(
      statusOf(facts, 'graph_projector_lag', { state: 'ok', lag: 0, rebuildRequired: true }).status
    ).toBe('critical')
    expect(statusOf(facts, 'graph_projector_lag', { state: 'disabled' }).status).toBe('ok')
    expect(statusOf(facts, 'graph_projector_lag', { state: 'unavailable' }).status).toBe('warning')

    facts.decisionCycles.durationsMs = [200_000]
    expect(statusOf(facts, 'decision_cycle').status).toBe('warning')
    facts.decisionCycles.lastDecidedAt = hoursAgo(40)
    expect(statusOf(facts, 'decision_cycle').summary).toBe(
      'Cycle de décision : aucun cycle depuis 40 h.'
    )
    facts.decisionCycles.lastDecidedAt = null
    expect(statusOf(facts, 'decision_cycle').status).toBe('critical')
    facts.decisionCycles.abstentions = 9
    expect(statusOf(facts, 'decision_abstention_rate').status).toBe('warning')
  })

  it('flags dead letters, old backups, failed or old restore checks, and failing WAL archiving', () => {
    const facts = healthy()
    facts.notifications.deadLetters = 2
    expect(statusOf(facts, 'notification_dead_letters').status).toBe('warning')
    facts.backups = {
      lastBackupAt: hoursAgo(30),
      lastVerifyAt: hoursAgo(24 * 9),
      lastVerifyPassed: true,
    }
    expect(statusOf(facts, 'backup_age').status).toBe('critical')
    expect(statusOf(facts, 'restore_verification_age').status).toBe('critical')
    facts.backups = {
      lastBackupAt: hoursAgo(2),
      lastVerifyAt: hoursAgo(1),
      lastVerifyPassed: false,
    }
    expect(statusOf(facts, 'restore_verification_age').summary).toBe(
      'Restauration : la dernière vérification a échoué.'
    )
    facts.backups = { lastBackupAt: null, lastVerifyAt: null, lastVerifyPassed: null }
    expect(statusOf(facts, 'backup_age').status).toBe('critical')
    facts.walArchive = {
      archivedCount: 120,
      failedCount: 3,
      lastArchivedAt: hoursAgo(5),
      lastFailedAt: hoursAgo(1),
    }
    expect(statusOf(facts, 'wal_archiving').status).toBe('critical')
    facts.walArchive = null
    expect(statusOf(facts, 'wal_archiving').status).toBe('unknown')
  })

  it('never puts an amount, an ISIN or an instrument identifier in a summary', () => {
    const facts = healthy()
    facts.marketData = [{ instrumentId: 'IE00B4L5Y983', calendar: 'XPAR', lastSession: null }]
    const report = evaluateProductionHealth({
      facts,
      projector: { state: 'ok', lag: 0, rebuildRequired: false },
      now: NOW,
    })
    for (const check of report.checks) {
      expect(check.summary).not.toContain('IE00B4L5Y983')
      expect(check.summary).not.toMatch(/€|EUR|\$/)
      expect(JSON.stringify(check.metrics)).not.toContain('IE00B4L5Y983')
    }
  })
})
