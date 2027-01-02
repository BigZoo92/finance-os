/**
 * Deterministic demo fixture of the ops snapshot (visitors, `demo` mode).
 * Fictional values only; no database, Redis or provider is touched.
 */
import { DEFAULT_INTEGRATION_POLICIES } from './providers'
import type { ReliabilityOpsSnapshot } from './snapshot'

const AT = '2026-12-01T08:00:00.000Z'

const DEMO_STATES: Readonly<
  Record<
    string,
    {
      state: ReliabilityOpsSnapshot['providers'][number]['state']
      freshness: number | null
      error: string | null
      failures: number
    }
  >
> = {
  powens: { state: 'healthy', freshness: 95, error: null, failures: 0 },
  ibkr: { state: 'healthy', freshness: 600, error: null, failures: 0 },
  binance: { state: 'disabled', freshness: null, error: null, failures: 0 },
  'market-data': { state: 'delayed', freshness: 2_000, error: null, failures: 0 },
  enedis: { state: 'broken', freshness: 3_000, error: 'schema_change', failures: 2 },
  chesscom: { state: 'healthy', freshness: 240, error: null, failures: 0 },
  riot: { state: 'degraded', freshness: 300, error: 'rate_limit', failures: 2 },
  discord: { state: 'healthy', freshness: 30, error: null, failures: 0 },
  llm: { state: 'disabled', freshness: null, error: null, failures: 0 },
}

export const DEMO_RELIABILITY_SNAPSHOT: ReliabilityOpsSnapshot = {
  generatedAt: AT,
  discordMode: 'dry_run',
  repair: { enabled: false, mode: 'A', autoMerge: false },
  killSwitches: { global: false, scopes: [] },
  providers: DEFAULT_INTEGRATION_POLICIES.map(policy => {
    const demo = DEMO_STATES[policy.provider]
    return {
      provider: policy.provider,
      label: policy.label,
      domain: policy.domain,
      state: demo?.state ?? 'unknown',
      stateSince: AT,
      freshnessMinutes: demo?.freshness ?? null,
      delayedAfterMinutes: policy.delayedAfterMinutes,
      lastRunAt: AT,
      lastErrorClass: demo?.error ?? null,
      consecutiveFailures: demo?.failures ?? 0,
      retryRequestedAt: null,
    }
  }),
  runs: [
    {
      provider: 'enedis',
      operation: 'daily-consumption',
      outcome: 'failure',
      errorClass: 'schema_change',
      durationMs: 840,
      stateAfter: 'broken',
      recordedAt: AT,
    },
    {
      provider: 'riot',
      operation: 'match-history',
      outcome: 'failure',
      errorClass: 'rate_limit',
      durationMs: 120,
      stateAfter: 'degraded',
      recordedAt: AT,
    },
    {
      provider: 'powens',
      operation: 'sync',
      outcome: 'success',
      errorClass: null,
      durationMs: 4_200,
      stateAfter: 'healthy',
      recordedAt: AT,
    },
  ],
  incidents: [
    {
      id: 1,
      provider: 'enedis',
      category: 'schema_change',
      severity: 'P1',
      status: 'escalated',
      repairable: true,
      occurrences: 2,
      fingerprint: 'd3m0f1a9',
      firstSeenAt: AT,
      lastSeenAt: AT,
      recoveredAt: null,
    },
    {
      id: 2,
      provider: 'riot',
      category: 'rate_limit',
      severity: 'P2',
      status: 'open',
      repairable: false,
      occurrences: 2,
      fingerprint: 'd3m0c0de',
      firstSeenAt: AT,
      lastSeenAt: AT,
      recoveredAt: null,
    },
  ],
  repairs: [
    {
      id: 1,
      incidentId: 1,
      provider: 'enedis',
      mode: 'A',
      status: 'task_ready',
      attempt: 1,
      risk: null,
      startedAt: AT,
      finishedAt: AT,
    },
  ],
  notices: [
    {
      kind: 'incident_escalated',
      provider: 'enedis',
      delivery: 'dry_run',
      text: '[FIABILITÉ] enedis P1 schéma modifié. incident 1 (empreinte d3m0f1a9) escaladé, toujours actif. Vérifier la page Santé.',
      createdAt: AT,
    },
    {
      kind: 'task_created',
      provider: 'enedis',
      delivery: 'dry_run',
      text: '[FIABILITÉ] enedis tâche de réparation prête, tentative 1 mode A (empreinte d3m0f1a9). À relire puis transmettre à Codex.',
      createdAt: AT,
    },
  ],
}
