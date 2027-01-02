// Browser DTO of `GET /ops/reliability` (allowlist built by `@finance-os/integrations` snapshot).

export type ReliabilityProviderState =
  | 'healthy'
  | 'delayed'
  | 'degraded'
  | 'unavailable'
  | 'auth_required'
  | 'disabled'
  | 'broken'
  | 'unknown'

export interface ReliabilityResponse {
  mode: 'demo' | 'admin'
  generatedAt: string
  requestId?: string
  discordMode: 'dry_run' | 'live'
  repair: { enabled: boolean; mode: 'A' | 'B' | 'C'; autoMerge: boolean }
  killSwitches: {
    global: boolean
    scopes: Array<{ scope: string; source: 'env' | 'db'; reason: string | null }>
  }
  providers: Array<{
    provider: string
    label: string
    domain: string
    state: ReliabilityProviderState
    stateSince: string | null
    freshnessMinutes: number | null
    delayedAfterMinutes: number | null
    lastRunAt: string | null
    lastErrorClass: string | null
    consecutiveFailures: number
    retryRequestedAt: string | null
  }>
  runs: Array<{
    provider: string
    operation: string
    outcome: string
    errorClass: string | null
    durationMs: number
    stateAfter: string
    recordedAt: string
  }>
  incidents: Array<{
    id: number
    provider: string
    category: string
    severity: string
    status: string
    repairable: boolean
    occurrences: number
    fingerprint: string
    firstSeenAt: string
    lastSeenAt: string
    recoveredAt: string | null
  }>
  repairs: Array<{
    id: number
    incidentId: number
    provider: string
    mode: string
    status: string
    attempt: number
    risk: string | null
    startedAt: string
    finishedAt: string | null
  }>
  notices: Array<{
    kind: string
    provider: string
    delivery: string
    text: string
    createdAt: string
  }>
}
