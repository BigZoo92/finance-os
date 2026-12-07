import type { HomeProviderErrorCode } from '@finance-os/home/provider'
import type { SyncRunSummary } from '@finance-os/home/sync'
/**
 * BigZoo-OS domain runs mapped onto integration run reports (R-13). Each mapping is
 * pure: the domain jobs keep their own status rows and logs, the runtime only receives
 * an outcome, a category, a duration and a request id. Provider ids stay inside the
 * platform registry (`enedis`, `riot`, `chesscom`); the operation name separates the
 * collection, normalization and analysis fingerprints of one provider.
 */
import type { IncidentCategory, RecordRunInput } from '@finance-os/integrations'
import type { ChessTickOutcome } from '../chess'
import type { RiftNormalizerPass } from '../rift/normalizer'

// --- Maison (Enedis Conso API) ---------------------------------------------------------

export const HOME_ERROR_CATEGORY: Readonly<Record<HomeProviderErrorCode, IncidentCategory>> = {
  NotYetPublished: 'delayed_data',
  MissingHistory: 'delayed_data',
  UpstreamUnavailable: 'provider_downtime',
  RateLimited: 'rate_limit',
  ConsentExpired: 'auth_expired',
  InvalidCredentials: 'auth_expired',
  ConsentRevoked: 'revoked_consent',
  InvalidConfiguration: 'invalid_config',
  SchemaChanged: 'schema_change',
}

const durationBetween = (startedAt: string, finishedAt: string) =>
  Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt) || 0)

/**
 * A `partial` run stored days: it counts as a success unless the error needs the owner or
 * is a code defect (a partial run with a schema change must still open an incident).
 */
export const homeRunReport = (summary: SyncRunSummary): RecordRunInput => {
  const base = {
    provider: 'enedis',
    operation: 'daily-consumption',
    durationMs: durationBetween(summary.startedAt, summary.finishedAt),
    requestId: summary.requestId ?? 'n/a',
    itemCount: summary.daysInserted + summary.daysCorrected,
  }
  if (summary.status === 'skipped') return { ...base, outcome: 'skipped' }
  const category = summary.errorCode === null ? null : HOME_ERROR_CATEGORY[summary.errorCode]
  const transient =
    category === 'delayed_data' ||
    category === 'provider_downtime' ||
    category === 'rate_limit' ||
    category === null
  if (summary.status === 'succeeded' || (summary.status === 'partial' && transient)) {
    return { ...base, outcome: 'success' }
  }
  return { ...base, outcome: 'failure', errorClass: category ?? 'provider_downtime' }
}

// --- RIFT//OS normalizer -----------------------------------------------------------------

/**
 * Only passes that touched documents are reported, so an idle normalizer never refreshes the
 * Riot freshness clock. Upstream error documents are the collector's to report.
 */
export const riftNormalizerRunReport = (
  pass: RiftNormalizerPass,
  requestId: string
): RecordRunInput | null => {
  const base = { provider: 'riot', operation: 'normalize', durationMs: pass.durationMs, requestId }
  // Batch read failed: the database, not Riot nor our mapping.
  if (pass.status === 'error') return { ...base, outcome: 'failure', errorClass: 'network' }
  const { summary } = pass
  if (summary.fetched === 0 && summary.failed === 0) return null
  const withCount = { ...base, itemCount: summary.processed }
  if ((summary.issueReasons.invalid_payload ?? 0) > 0) {
    return { ...withCount, outcome: 'failure', errorClass: 'schema_change' }
  }
  if ((summary.issueReasons.unsupported ?? 0) + (summary.issueReasons.missing_key ?? 0) > 0) {
    return { ...withCount, outcome: 'failure', errorClass: 'mapping_bug' }
  }
  // A document write failed (transaction rolled back, retried next pass).
  if (summary.failed > 0) return { ...withCount, outcome: 'failure', errorClass: 'network' }
  return { ...withCount, outcome: 'success' }
}

// --- CHESS LAB pipeline ---------------------------------------------------------------

const CHESS_CORE_CATEGORY: Readonly<Record<string, IncidentCategory>> = {
  // The binary or the engine cannot start: deployment configuration.
  CHESS_CORE_SPAWN: 'invalid_config',
  CHESS_CORE_TIMEOUT: 'provider_downtime',
  CHESS_CORE_EXIT: 'application_regression',
  CHESS_CORE_EMPTY_OUTPUT: 'parsing_bug',
}

/**
 * One tick gives at most two reports: archive normalization (`chesscom` data parsed by
 * chess-core) and engine analysis. Idle work is not reported.
 */
export const chessTickRunReports = (
  outcome: ChessTickOutcome,
  requestId: string
): RecordRunInput[] => {
  const base = { provider: 'chesscom', durationMs: outcome.durationMs, requestId }
  if (outcome.status === 'error') {
    // chessTick only fails when the chess-core binary cannot start: a configuration problem.
    return [{ ...base, operation: 'normalize', outcome: 'failure', errorClass: 'invalid_config' }]
  }
  const reports: RecordRunInput[] = []
  const { normalized, analyses, failures } = outcome.result
  if (normalized.failedDocuments > 0) {
    // An archive chess-core could not parse was set aside: a parser defect or a format change.
    reports.push({ ...base, operation: 'normalize', outcome: 'failure', errorClass: 'parsing_bug' })
  } else if (normalized.documents > 0) {
    reports.push({
      ...base,
      operation: 'normalize',
      outcome: 'success',
      itemCount: normalized.games,
    })
  }
  if (failures.length > 0) {
    const errorClass = CHESS_CORE_CATEGORY[failures[0] ?? ''] ?? 'application_regression'
    reports.push({ ...base, operation: 'analysis', outcome: 'failure', errorClass })
  } else if (analyses.includes('done')) {
    reports.push({
      ...base,
      operation: 'analysis',
      outcome: 'success',
      itemCount: analyses.filter(status => status === 'done').length,
    })
  }
  return reports
}

// --- Go collector (ingest_cursor `run:last`) ------------------------------------------------

/** The collector report stored as `ingest_cursor(provider, 'run:last')` (apps/collector). */
export interface CollectorRunReport {
  readonly runId?: string
  readonly provider?: string
  readonly status?: string
  readonly startedAt?: string
  readonly finishedAt?: string
  readonly inserted?: number
  readonly errors?: Readonly<Record<string, number>> | null
}

export const COLLECTOR_PROVIDERS = ['chesscom', 'riot', 'ddragon'] as const
export type CollectorProvider = (typeof COLLECTOR_PROVIDERS)[number]

/** Data Dragon is Riot static data: it reports under `riot` with its own operation. */
const COLLECTOR_TARGET: Readonly<
  Record<CollectorProvider, { provider: string; operation: string }>
> = {
  chesscom: { provider: 'chesscom', operation: 'collect' },
  riot: { provider: 'riot', operation: 'collect' },
  ddragon: { provider: 'riot', operation: 'collect-ddragon' },
}

/** Ordered by precedence: owner action first, then code defects, then transient causes. */
const COLLECTOR_CODE_RULES: ReadonlyArray<readonly [RegExp, IncidentCategory]> = [
  [/^unauthorized$|^http_401$/, 'auth_expired'],
  [/^http_403$/, 'revoked_consent'],
  [/^invalid_target$/, 'invalid_config'],
  [/^invalid_json$|^body_too_large$/, 'schema_change'],
  [/^budget_exhausted$|^http_429$/, 'rate_limit'],
  [/^http_5\d\d$/, 'provider_downtime'],
  [/^network$|^canceled$|^store$/, 'network'],
]

/** Codes that describe a missing resource, not an unhealthy provider. */
const BENIGN_CODES = new Set(['not_found', 'gone'])

export const collectorRunReport = (
  source: CollectorProvider,
  report: CollectorRunReport
): RecordRunInput | null => {
  if (!report.finishedAt || !report.status || Number.isNaN(Date.parse(report.finishedAt))) {
    return null
  }
  const target = COLLECTOR_TARGET[source]
  const base = {
    ...target,
    durationMs: durationBetween(report.startedAt ?? report.finishedAt, report.finishedAt),
    requestId: `collector-${report.runId ?? 'n/a'}`,
    at: new Date(report.finishedAt),
    ...(typeof report.inserted === 'number' ? { itemCount: report.inserted } : {}),
  }
  // `skipped` means another run was in progress: nothing to report.
  if (report.status === 'skipped') return null
  const codes = Object.entries(report.errors ?? {})
    .filter(([code, count]) => count > 0 && !BENIGN_CODES.has(code))
    .map(([code]) => code)
  if (report.status === 'ok' || codes.length === 0) {
    return report.status === 'failed'
      ? { ...base, outcome: 'failure', errorClass: 'provider_downtime' }
      : { ...base, outcome: 'success' }
  }
  const errorClass =
    COLLECTOR_CODE_RULES.find(([pattern]) => codes.some(code => pattern.test(code)))?.[1] ??
    'provider_downtime'
  return { ...base, outcome: 'failure', errorClass }
}

/**
 * Reads the collector's last run per provider and records each run once. Idempotency is by
 * run timestamp: the first read after start only sets the baseline (a run already present
 * may have been recorded by the previous worker process), later reads record a run whose
 * `finishedAt` is newer than the last one seen. A read failure (table not migrated yet,
 * database down) is logged and retried next pass.
 */
export const createCollectorRunAdapter = (input: {
  readonly readLastRuns: () => Promise<
    ReadonlyArray<{ readonly provider: string; readonly report: CollectorRunReport }>
  >
  readonly recordRun: (run: RecordRunInput) => Promise<unknown>
  readonly log: (event: {
    level: 'info' | 'warn' | 'error'
    msg: string
    [key: string]: unknown
  }) => void
}) => {
  const lastSeen = new Map<string, number>()
  let baselined = false
  const poll = async () => {
    let rows: Awaited<ReturnType<typeof input.readLastRuns>>
    try {
      rows = await input.readLastRuns()
    } catch (error) {
      input.log({
        level: 'warn',
        msg: 'collector run reports not read',
        errName: error instanceof Error ? error.name : 'unknown',
      })
      return 0
    }
    let recorded = 0
    for (const { provider, report } of rows) {
      if (!(COLLECTOR_PROVIDERS as ReadonlyArray<string>).includes(provider)) continue
      const finishedAt = Date.parse(report.finishedAt ?? '')
      if (Number.isNaN(finishedAt)) continue
      const previous = lastSeen.get(provider)
      lastSeen.set(provider, Math.max(previous ?? finishedAt, finishedAt))
      if (!baselined || (previous !== undefined && finishedAt <= previous)) continue
      const run = collectorRunReport(provider as CollectorProvider, report)
      if (!run) continue
      await input.recordRun(run)
      recorded += 1
    }
    baselined = true
    return recorded
  }
  return { poll }
}
