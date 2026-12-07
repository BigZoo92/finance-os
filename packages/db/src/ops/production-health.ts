import { sql } from 'drizzle-orm'
import type { LedgerDb } from '../ledger/repository'

/**
 * Production health of the AlphaFabric data plane: the facts are read from
 * PostgreSQL here, and `evaluateProductionHealth` turns them into checks
 * (pure, so the API diagnostics and the worker's alerting share one rule
 * set). No check carries an amount, a name or an identifier of a holding:
 * a critical check's `summary` is the text the worker may send to
 * `#finance-system` through the notification outbox.
 */

const DAY_MS = 86_400_000
const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`

export const MARKET_RETURNS_FAMILY = 'market_returns'
export const M0_MODEL_ID = 'market.m0.fhs_shrunk'

export type ProductionHealthFacts = {
  marketData: Array<{ instrumentId: string; calendar: string; lastSession: string | null }>
  forecasts: { issuedToday: number; overdueResolutions: number; oldestOverdueAt: Date | null }
  calibration: { resolved: number; inside90: number }
  decisionCycles: {
    lastDecidedAt: Date | null
    durationsMs: number[]
    recommendations: number
    abstentions: number
  }
  notifications: { deadLetters: number; oldestPendingAt: Date | null }
  backups: {
    lastBackupAt: Date | null
    lastVerifyAt: Date | null
    lastVerifyPassed: boolean | null
  }
  walArchive: {
    archivedCount: number
    failedCount: number
    lastArchivedAt: Date | null
    lastFailedAt: Date | null
  } | null
}

export type ProjectorHealth =
  | { state: 'disabled' }
  | { state: 'unavailable' }
  | { state: 'ok'; lag: number; rebuildRequired: boolean }

export type HealthStatus = 'ok' | 'warning' | 'critical' | 'unknown'

export type HealthCheckId =
  | 'market_data_freshness'
  | 'forecast_issuance'
  | 'forecast_resolution_backlog'
  | 'calibration_drift'
  | 'graph_projector_lag'
  | 'decision_cycle'
  | 'decision_abstention_rate'
  | 'notification_dead_letters'
  | 'backup_age'
  | 'restore_verification_age'
  | 'wal_archiving'

export type HealthCheck = {
  id: HealthCheckId
  status: HealthStatus
  /** French, privacy-safe (counts, durations, technical percentages only). */
  summary: string
  metrics: Record<string, number | string | boolean | null>
}

export type ProductionHealthReport = {
  generatedAt: string
  status: HealthStatus
  checks: HealthCheck[]
}

export const PRODUCTION_HEALTH_THRESHOLDS = {
  /** Sessions a tradable instrument may lag before warning / critical (holidays, late feeds). */
  marketWarningSessions: 1,
  marketCriticalSessions: 3,
  /** Resolutions overdue by more than this are a backlog. */
  resolutionGraceDays: 3,
  resolutionBacklogCritical: 50,
  calibrationWindowDays: 90,
  calibrationMinResolved: 30,
  calibrationLow: 0.8,
  calibrationHigh: 0.97,
  projectorLagWarning: 1,
  projectorLagCritical: 500,
  decisionCycleMaxAgeHours: 36,
  decisionCycleSlowMs: 120_000,
  abstentionWarningRate: 0.75,
  deadLetterWindowDays: 7,
  pendingNotificationMaxAgeHours: 6,
  backupMaxAgeHours: 26,
  restoreVerifyMaxAgeDays: 8,
} as const

export type ProductionHealthThresholds = typeof PRODUCTION_HEALTH_THRESHOLDS

const iso = (date: Date | null) => (date ? date.toISOString() : null)
const ageHours = (now: Date, then: Date | null) =>
  then === null ? null : Math.round(((now.getTime() - then.getTime()) / 3_600_000) * 10) / 10

/** Monday to Friday sessions; holidays are absorbed by the warning tolerance. */
const isWeekday = (day: Date) => day.getUTCDay() !== 0 && day.getUTCDay() !== 6
const utcDate = (date: Date) => date.toISOString().slice(0, 10)
/**
 * Latest session whose daily bar must be public at `now`. Every listed
 * calendar publishes its close by 22:00 UTC on the session day (New York
 * 16:00 + 20 min is 21:20 UTC at the latest); crypto bars close at 00:00 UTC.
 */
export const expectedLastSession = (calendar: string, now: Date) => {
  if (calendar === 'CRYPTO') return utcDate(new Date(now.getTime() - DAY_MS))
  let day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  if (now.getUTCHours() < 22) day = new Date(day.getTime() - DAY_MS)
  while (!isWeekday(day)) day = new Date(day.getTime() - DAY_MS)
  return utcDate(day)
}

/** Sessions of `calendar` after `lastSession` up to `expected` (both `YYYY-MM-DD`). */
export const missingSessions = (calendar: string, lastSession: string, expected: string) => {
  let count = 0
  let day = new Date(`${lastSession}T00:00:00.000Z`)
  const end = new Date(`${expected}T00:00:00.000Z`)
  while (day < end) {
    day = new Date(day.getTime() + DAY_MS)
    if (calendar === 'CRYPTO' || isWeekday(day)) count += 1
  }
  return count
}

const worst = (statuses: HealthStatus[]): HealthStatus =>
  statuses.includes('critical')
    ? 'critical'
    : statuses.includes('warning')
      ? 'warning'
      : statuses.includes('unknown')
        ? 'unknown'
        : 'ok'

const percent = (value: number) => `${Math.round(value * 1000) / 10} %`

export const evaluateProductionHealth = (input: {
  facts: ProductionHealthFacts
  projector: ProjectorHealth
  now: Date
  thresholds?: ProductionHealthThresholds
}): ProductionHealthReport => {
  const { facts, now } = input
  const limits = input.thresholds ?? PRODUCTION_HEALTH_THRESHOLDS
  const checks: HealthCheck[] = []

  // Market data freshness: latest bar of each tradable instrument vs its calendar.
  {
    const lags = facts.marketData.map(row =>
      row.lastSession === null
        ? Number.POSITIVE_INFINITY
        : missingSessions(row.calendar, row.lastSession, expectedLastSession(row.calendar, now))
    )
    const late = lags.filter(lag => lag > limits.marketWarningSessions).length
    const stale = lags.filter(lag => lag >= limits.marketCriticalSessions).length
    const status: HealthStatus =
      facts.marketData.length === 0
        ? 'unknown'
        : stale > 0
          ? 'critical'
          : late > 0
            ? 'warning'
            : 'ok'
    checks.push({
      id: 'market_data_freshness',
      status,
      summary:
        status === 'unknown'
          ? 'Données de marché : aucun instrument négociable configuré.'
          : stale > 0
            ? `Données de marché : ${stale} instrument${stale > 1 ? 's' : ''} sans cours depuis ${limits.marketCriticalSessions} séances ou plus.`
            : late > 0
              ? `Données de marché : ${late} instrument${late > 1 ? 's' : ''} en retard d’au moins ${limits.marketWarningSessions + 1} séances.`
              : 'Données de marché à jour.',
      metrics: {
        instruments: facts.marketData.length,
        late,
        stale,
        maxLagSessions: lags.length === 0 ? null : Math.min(Math.max(...lags), 9_999),
      },
    })
  }

  // Forecast issuance today (market_returns) and its resolution backlog.
  {
    const weekday = isWeekday(now)
    const missing = facts.forecasts.issuedToday === 0 && weekday && now.getUTCHours() >= 23
    checks.push({
      id: 'forecast_issuance',
      status: facts.marketData.length === 0 ? 'unknown' : missing ? 'warning' : 'ok',
      summary: missing
        ? 'Prévisions de marché : aucune émise aujourd’hui.'
        : `Prévisions de marché émises aujourd’hui : ${facts.forecasts.issuedToday}.`,
      metrics: { issuedToday: facts.forecasts.issuedToday, weekday },
    })
    const overdue = facts.forecasts.overdueResolutions
    checks.push({
      id: 'forecast_resolution_backlog',
      status:
        overdue >= limits.resolutionBacklogCritical ? 'critical' : overdue > 0 ? 'warning' : 'ok',
      summary:
        overdue > 0
          ? `Prévisions de marché : ${overdue} résolution${overdue > 1 ? 's' : ''} en retard de plus de ${limits.resolutionGraceDays} jours.`
          : 'Aucune résolution de prévision en retard.',
      metrics: {
        overdue,
        oldestOverdueAgeHours: ageHours(now, facts.forecasts.oldestOverdueAt),
      },
    })
  }

  // Calibration drift: rolling 90 % interval coverage of M0 on resolved forecasts.
  {
    const { resolved, inside90 } = facts.calibration
    const coverage = resolved > 0 ? inside90 / resolved : null
    const enough = resolved >= limits.calibrationMinResolved
    const drifting =
      enough &&
      coverage !== null &&
      (coverage < limits.calibrationLow || coverage > limits.calibrationHigh)
    checks.push({
      id: 'calibration_drift',
      status: !enough ? 'unknown' : drifting ? 'critical' : 'ok',
      summary: !enough
        ? `Calibration M0 : ${resolved} résolutions sur ${limits.calibrationWindowDays} jours, ${limits.calibrationMinResolved} requises.`
        : drifting
          ? `Calibration M0 hors bornes : couverture de l’intervalle à 90 % de ${percent(coverage ?? 0)} sur ${resolved} résolutions (attendu entre ${percent(limits.calibrationLow)} et ${percent(limits.calibrationHigh)}).`
          : `Calibration M0 : couverture à 90 % de ${percent(coverage ?? 0)}.`,
      metrics: { resolved, inside90, coverage },
    })
  }

  // Graph projector lag: journal head vs projector checkpoint.
  {
    const projector = input.projector
    const status: HealthStatus =
      projector.state === 'disabled'
        ? 'ok'
        : projector.state === 'unavailable'
          ? 'warning'
          : projector.rebuildRequired || projector.lag >= limits.projectorLagCritical
            ? 'critical'
            : projector.lag >= limits.projectorLagWarning
              ? 'warning'
              : 'ok'
    checks.push({
      id: 'graph_projector_lag',
      status,
      summary:
        projector.state === 'disabled'
          ? 'Projection du graphe désactivée.'
          : projector.state === 'unavailable'
            ? 'Projection du graphe injoignable.'
            : projector.rebuildRequired
              ? 'Projection du graphe : reconstruction nécessaire.'
              : `Projection du graphe : ${projector.lag} assertion${projector.lag > 1 ? 's' : ''} en attente.`,
      metrics: {
        state: projector.state,
        lag: projector.state === 'ok' ? projector.lag : null,
        rebuildRequired: projector.state === 'ok' ? projector.rebuildRequired : null,
      },
    })
  }

  // Decision cycle: recency, duration, abstention rate.
  {
    const cycles = facts.decisionCycles
    const age = ageHours(now, cycles.lastDecidedAt)
    const slowest = cycles.durationsMs.length === 0 ? null : Math.max(...cycles.durationsMs)
    const late = age === null || age > limits.decisionCycleMaxAgeHours
    const slow = slowest !== null && slowest > limits.decisionCycleSlowMs
    checks.push({
      id: 'decision_cycle',
      status: late ? 'critical' : slow ? 'warning' : 'ok',
      summary: late
        ? age === null
          ? 'Cycle de décision : aucun cycle enregistré.'
          : `Cycle de décision : aucun cycle depuis ${Math.floor(age)} h.`
        : slow
          ? `Cycle de décision lent : ${Math.round((slowest ?? 0) / 1000)} s.`
          : 'Cycle de décision à jour.',
      metrics: {
        lastCycleAgeHours: age,
        cycles: cycles.durationsMs.length,
        slowestMs: slowest,
      },
    })
    const rate = cycles.recommendations > 0 ? cycles.abstentions / cycles.recommendations : null
    checks.push({
      id: 'decision_abstention_rate',
      status: rate === null ? 'unknown' : rate > limits.abstentionWarningRate ? 'warning' : 'ok',
      summary:
        rate === null
          ? 'Abstentions : aucune recommandation récente.'
          : `Abstentions : ${percent(rate)} des recommandations récentes.`,
      metrics: {
        recommendations: cycles.recommendations,
        abstentions: cycles.abstentions,
        rate,
      },
    })
  }

  // Notification dead letters and stuck deliveries.
  {
    const { deadLetters, oldestPendingAt } = facts.notifications
    const pendingAge = ageHours(now, oldestPendingAt)
    const stuck = pendingAge !== null && pendingAge > limits.pendingNotificationMaxAgeHours
    checks.push({
      id: 'notification_dead_letters',
      status: deadLetters > 0 || stuck ? 'warning' : 'ok',
      summary:
        deadLetters > 0
          ? `Notifications : ${deadLetters} en échec définitif sur ${limits.deadLetterWindowDays} jours.`
          : stuck
            ? `Notifications : une notification attend depuis ${Math.floor(pendingAge ?? 0)} h.`
            : 'Notifications livrées.',
      metrics: { deadLetters, oldestPendingAgeHours: pendingAge },
    })
  }

  // Backups and restore verification (recorded by `scripts/db-backup.ts --record`).
  {
    const backupAge = ageHours(now, facts.backups.lastBackupAt)
    const verifyAge = ageHours(now, facts.backups.lastVerifyAt)
    const backupLate = backupAge === null || backupAge > limits.backupMaxAgeHours
    checks.push({
      id: 'backup_age',
      status: backupLate ? 'critical' : 'ok',
      summary: backupLate
        ? backupAge === null
          ? 'Sauvegarde : aucune sauvegarde enregistrée.'
          : `Sauvegarde : la dernière date de ${Math.floor(backupAge)} h.`
        : 'Sauvegarde récente.',
      metrics: { lastBackupAt: iso(facts.backups.lastBackupAt), ageHours: backupAge },
    })
    const verifyLate = verifyAge === null || verifyAge > limits.restoreVerifyMaxAgeDays * 24
    const verifyFailed = facts.backups.lastVerifyPassed === false
    checks.push({
      id: 'restore_verification_age',
      status: verifyLate || verifyFailed ? 'critical' : 'ok',
      summary: verifyFailed
        ? 'Restauration : la dernière vérification a échoué.'
        : verifyLate
          ? verifyAge === null
            ? 'Restauration : aucune vérification enregistrée.'
            : `Restauration : dernière vérification il y a ${Math.floor(verifyAge / 24)} jours.`
          : 'Restauration vérifiée récemment.',
      metrics: {
        lastVerifyAt: iso(facts.backups.lastVerifyAt),
        ageHours: verifyAge,
        passed: facts.backups.lastVerifyPassed,
      },
    })
  }

  // WAL archiving (point-in-time recovery).
  {
    const wal = facts.walArchive
    const failing =
      wal !== null &&
      wal.lastFailedAt !== null &&
      (wal.lastArchivedAt === null || wal.lastFailedAt > wal.lastArchivedAt)
    checks.push({
      id: 'wal_archiving',
      status: wal === null ? 'unknown' : failing ? 'critical' : 'ok',
      summary:
        wal === null
          ? 'Archivage WAL : état inconnu.'
          : failing
            ? 'Archivage WAL en échec : la restauration à un instant donné est compromise.'
            : wal.archivedCount === 0
              ? 'Archivage WAL : aucun segment archivé.'
              : 'Archivage WAL actif.',
      metrics: wal
        ? {
            archived: wal.archivedCount,
            failed: wal.failedCount,
            lastArchivedAt: iso(wal.lastArchivedAt),
            lastFailedAt: iso(wal.lastFailedAt),
          }
        : {},
    })
  }

  return {
    generatedAt: now.toISOString(),
    status: worst(checks.map(check => check.status)),
    checks,
  }
}

type Row = Record<string, unknown>
const textOf = (value: unknown) => (typeof value === 'string' ? value : null)
const dateOf = (value: unknown) =>
  value === null || value === undefined ? null : new Date(value as string)

export const createProductionHealthRepository = (db: LedgerDb) => {
  const rows = async (query: ReturnType<typeof sql>) => [...(await db.execute<Row>(query))]

  const collectFacts = async (
    now: Date,
    limits: ProductionHealthThresholds = PRODUCTION_HEALTH_THRESHOLDS
  ): Promise<ProductionHealthFacts> => {
    const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    const [market, issued, overdue, calibration, cycles, recommendations, notifications, backups] =
      await Promise.all([
        rows(sql`
          select p.instrument_id, p.calendar, max(b.session)::text as last_session
          from market_instrument_profile p
          left join market_bar_daily b on b.instrument_id = p.instrument_id
          where p.tradable
          group by p.instrument_id, p.calendar
          order by p.instrument_id
        `),
        rows(sql`
          select count(*)::int as count from forecast
          where family = ${MARKET_RETURNS_FAMILY} and issued_at >= ${ts(startOfDay)}
        `),
        rows(sql`
          select count(*)::int as count, min(f.resolves_at) as oldest from forecast f
          where f.family = ${MARKET_RETURNS_FAMILY} and f.status = 'issued'
            and f.resolves_at < ${ts(new Date(now.getTime() - limits.resolutionGraceDays * DAY_MS))}
            and not exists (select 1 from forecast_resolution r where r.forecast_id = f.id)
        `),
        rows(sql`
          select count(*)::int as resolved,
                 count(*) filter (where (r.scores->>'inside90')::numeric = 1)::int as inside90
          from forecast_resolution r join forecast f on f.id = r.forecast_id
          where f.family = ${MARKET_RETURNS_FAMILY} and f.model_id = ${M0_MODEL_ID}
            and r.resolved_at >= ${ts(new Date(now.getTime() - limits.calibrationWindowDays * DAY_MS))}
        `),
        rows(sql`
          select decided_at,
                 (extract(epoch from (recorded_at - decided_at)) * 1000)::bigint as duration_ms
          from decision_episode
          where kind = 'cycle'
          order by decided_at desc
          limit 7
        `),
        rows(sql`
          select count(*)::int as total,
                 count(*) filter (where r.action = 'ABSTAIN')::int as abstentions
          from decision_recommendation r join decision_episode e on e.id = r.episode_id
          where e.kind = 'cycle' and e.decided_at >= ${ts(new Date(now.getTime() - 7 * DAY_MS))}
        `),
        rows(sql`
          select
            count(*) filter (
              where status = 'dead' and created_at >= ${ts(new Date(now.getTime() - limits.deadLetterWindowDays * DAY_MS))}
            )::int as dead,
            min(created_at) filter (where status in ('pending', 'failed', 'sending')) as oldest_pending
          from notification_outbox
        `),
        rows(sql`
          select
            (select max(completed_at) from ops_backup_run where kind = 'backup' and passed) as last_backup,
            (select completed_at from ops_backup_run where kind = 'verify'
              order by completed_at desc, id desc limit 1) as last_verify,
            (select passed from ops_backup_run where kind = 'verify'
              order by completed_at desc, id desc limit 1) as last_verify_passed
        `),
      ])
    // pg_stat_archiver is readable by every role; it reports nothing useful when archiving is off.
    let walArchive: ProductionHealthFacts['walArchive'] = null
    try {
      const [archiver] = await rows(sql`
        select current_setting('archive_mode') as mode, archived_count, failed_count,
               last_archived_time, last_failed_time
        from pg_stat_archiver
      `)
      if (archiver && archiver.mode !== 'off') {
        walArchive = {
          archivedCount: Number(archiver.archived_count),
          failedCount: Number(archiver.failed_count),
          lastArchivedAt: dateOf(archiver.last_archived_time),
          lastFailedAt: dateOf(archiver.last_failed_time),
        }
      }
    } catch {
      walArchive = null
    }
    const [backup] = backups
    return {
      marketData: market.map(row => ({
        instrumentId: textOf(row.instrument_id) ?? '',
        calendar: textOf(row.calendar) ?? '',
        lastSession: textOf(row.last_session),
      })),
      forecasts: {
        issuedToday: Number(issued[0]?.count ?? 0),
        overdueResolutions: Number(overdue[0]?.count ?? 0),
        oldestOverdueAt: dateOf(overdue[0]?.oldest),
      },
      calibration: {
        resolved: Number(calibration[0]?.resolved ?? 0),
        inside90: Number(calibration[0]?.inside90 ?? 0),
      },
      decisionCycles: {
        lastDecidedAt: dateOf(cycles[0]?.decided_at),
        durationsMs: cycles.map(row => Math.max(0, Number(row.duration_ms))),
        recommendations: Number(recommendations[0]?.total ?? 0),
        abstentions: Number(recommendations[0]?.abstentions ?? 0),
      },
      notifications: {
        deadLetters: Number(notifications[0]?.dead ?? 0),
        oldestPendingAt: dateOf(notifications[0]?.oldest_pending),
      },
      backups: {
        lastBackupAt: dateOf(backup?.last_backup),
        lastVerifyAt: dateOf(backup?.last_verify),
        lastVerifyPassed:
          backup?.last_verify_passed === null || backup?.last_verify_passed === undefined
            ? null
            : Boolean(backup.last_verify_passed),
      },
      walArchive,
    }
  }

  return { collectFacts }
}

export type ProductionHealthRepository = ReturnType<typeof createProductionHealthRepository>
