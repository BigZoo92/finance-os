/**
 * Integration runtime (Effect 3): the small API domains call to report runs,
 * plus the freshness sweep and notice publishing.
 *
 * `recordRun` applies the state machine, appends the run, opens, dedupes or
 * escalates incidents, recovers them when the provider is healthy again and
 * publishes the resulting notices. Notices go to the dry-run outbox
 * (`incident_notification`) unless the Discord mode is `live`, in which case
 * they are handed to the existing notification outbox (`discord_system`
 * channel, whose relay owns the webhook, rate limits and retries). A notice
 * failure is logged and swallowed: reporting never breaks a business job.
 */
import { Clock, Context, Data, Effect, Layer, ManagedRuntime } from 'effect'
import { buildEvidenceBundle, type EvidenceInput } from './evidence'
import {
  decideIncident,
  escalateByAge,
  fingerprintOf,
  isRepairable,
  recoverIncidents,
} from './incidents'
import {
  formatNotice,
  noticeIdempotencyKey,
  noticePrivacyLevel,
  type ReliabilityNotice,
  redactNoticeText,
} from './notify/notices'
import {
  createIntegrationRegistry,
  type IntegrationPolicy,
  type IntegrationRegistry,
} from './providers'
import {
  applyFreshness,
  applyRun,
  type ProviderState,
  type RunReport,
  type StateTransition,
} from './state'
import { ReliabilityStore, type ReliabilityStoreError } from './store/store'

// --- Services ------------------------------------------------------------------

export class IntegrationRegistryService extends Context.Tag(
  '@finance-os/integrations/IntegrationRegistry'
)<IntegrationRegistryService, IntegrationRegistry>() {}

export interface ReliabilitySettings {
  /** `dry_run` (default) records notices locally; `live` hands them to the Discord relay outbox. */
  readonly discordMode: 'dry_run' | 'live'
  /** Notices per provider and rolling hour beyond which they are suppressed. */
  readonly noticeCapPerProviderPerHour: number
}

export class ReliabilityConfig extends Context.Tag('@finance-os/integrations/ReliabilityConfig')<
  ReliabilityConfig,
  ReliabilitySettings
>() {}

export class NoticeSinkError extends Data.TaggedError('NoticeSinkError')<{
  readonly cause: unknown
}> {}

/** Hands a notice to the existing notification outbox (`notification_outbox`, channel `discord_system`). */
export interface NoticeSinkService {
  readonly enqueue: (input: {
    readonly channel: 'discord_system'
    readonly privacyLevel: 'P1'
    readonly idempotencyKey: string
    readonly payload: { readonly text: string; readonly kind: string; readonly provider: string }
  }) => Effect.Effect<{ readonly created: boolean }, NoticeSinkError>
}

export class NoticeSink extends Context.Tag('@finance-os/integrations/NoticeSink')<
  NoticeSink,
  NoticeSinkService
>() {}

export type ReliabilityLog = (event: {
  readonly level: 'info' | 'warn' | 'error'
  readonly msg: string
  readonly [key: string]: unknown
}) => void

export class ReliabilityLogger extends Context.Tag('@finance-os/integrations/ReliabilityLogger')<
  ReliabilityLogger,
  ReliabilityLog
>() {}

export class UnknownProviderError extends Data.TaggedError('UnknownProviderError')<{
  readonly provider: string
}> {}

// --- Notices -------------------------------------------------------------------

export type NoticeDelivery = 'dry_run' | 'enqueued' | 'suppressed' | 'duplicate' | 'failed'

export const publishNotice = (notice: ReliabilityNotice) =>
  Effect.gen(function* () {
    const store = yield* ReliabilityStore
    const config = yield* ReliabilityConfig
    const sink = yield* NoticeSink
    const log = yield* ReliabilityLogger
    const now = new Date(yield* Clock.currentTimeMillis)
    const text = redactNoticeText(formatNotice(notice))
    const idempotencyKey = noticeIdempotencyKey(notice)
    if (yield* store.hasNotification(idempotencyKey)) {
      const duplicate: NoticeDelivery = 'duplicate'
      return duplicate
    }
    const recent = yield* store.countNotifications(
      notice.provider,
      new Date(now.getTime() - 3_600_000)
    )
    const capped = recent >= config.noticeCapPerProviderPerHour
    // Live mode: hand the notice to the existing relay outbox first (idempotent on the key),
    // then record what really happened. A sink failure leaves it in the local outbox.
    const live = !capped && config.discordMode === 'live'
    const enqueued: boolean = live
      ? yield* sink
          .enqueue({
            channel: 'discord_system',
            privacyLevel: noticePrivacyLevel,
            idempotencyKey,
            payload: { text, kind: notice.kind, provider: notice.provider },
          })
          .pipe(
            Effect.as(true),
            Effect.catchAll(error =>
              Effect.sync(() => {
                log({
                  level: 'warn',
                  msg: 'reliability notice enqueue failed',
                  kind: notice.kind,
                  errTag: error._tag,
                })
                return false
              })
            )
          )
      : false
    const delivery = capped ? 'suppressed' : enqueued ? 'enqueued' : 'dry_run'
    const recorded = yield* store.recordNotification({
      idempotencyKey,
      kind: notice.kind,
      provider: notice.provider,
      delivery,
      text,
      createdAt: now,
    })
    const result: NoticeDelivery = recorded.created ? delivery : 'duplicate'
    return result
  }).pipe(
    Effect.catchAll(error =>
      Effect.gen(function* () {
        const log = yield* ReliabilityLogger
        log({
          level: 'error',
          msg: 'reliability notice failed',
          kind: notice.kind,
          errTag: error._tag,
        })
        const result: NoticeDelivery = 'failed'
        return result
      })
    )
  )

// --- recordRun -----------------------------------------------------------------

export interface RecordRunInput {
  readonly provider: string
  /** Stable operation name (`sync`, `daily-consumption`, ...); part of the incident fingerprint. */
  readonly operation: string
  readonly outcome: RunReport['outcome']
  readonly errorClass?: RunReport['errorClass']
  readonly skipReason?: RunReport['skipReason']
  readonly durationMs: number
  readonly requestId: string
  readonly itemCount?: number
  readonly connectorVersion?: string
  /** Evidence for a code-defect failure; makes the incident repairable when deterministic. */
  readonly evidence?: Omit<EvidenceInput, 'incidentId' | 'provider' | 'category' | 'fingerprint'>
  readonly at?: Date
}

export interface RecordRunResult {
  readonly state: ProviderState
  readonly transition: StateTransition | null
  readonly incidentId: number | null
  readonly notices: ReadonlyArray<NoticeDelivery>
}

const policyFor = (provider: string) =>
  Effect.gen(function* () {
    const registry = yield* IntegrationRegistryService
    const policy = registry.policyOf(provider)
    if (!policy) return yield* Effect.fail(new UnknownProviderError({ provider }))
    return policy
  })

const recoverProvider = (provider: string, now: Date) =>
  Effect.gen(function* () {
    const store = yield* ReliabilityStore
    const active = yield* store.listActiveIncidents(provider)
    const notices: NoticeDelivery[] = []
    for (const { incident, announce } of recoverIncidents(active, now)) {
      yield* store.updateIncident(incident)
      yield* store.appendIncidentEvent(incident.id, 'recovered', {}, now)
      if (announce) {
        notices.push(
          yield* publishNotice({
            kind: 'incident_recovered',
            provider,
            category: incident.category,
            severity: incident.severity,
            incidentId: incident.id,
            fingerprint: incident.fingerprint,
          })
        )
      }
    }
    return notices
  })

const handleIncident = (input: {
  readonly policy: IntegrationPolicy
  readonly step: ReturnType<typeof applyRun>
  readonly category: NonNullable<RunReport['errorClass']>
  readonly signature: string
  readonly requestId: string | null
  readonly now: Date
}) =>
  Effect.gen(function* () {
    const store = yield* ReliabilityStore
    const fingerprint = fingerprintOf({
      provider: input.policy.provider,
      category: input.category,
      signature: input.signature,
    })
    const decision = decideIncident({
      step: input.step,
      category: input.category,
      fingerprint,
      requestId: input.requestId,
      active: yield* store.findActiveIncident(fingerprint),
      lastRecovered: yield* store.findLastRecoveredIncident(fingerprint),
      policy: input.policy,
      now: input.now,
    })
    if (decision.kind === 'none') return { incidentId: null, notices: [] as NoticeDelivery[] }
    const incident =
      decision.kind === 'open'
        ? yield* store.insertIncident(decision.incident)
        : (yield* store.updateIncident(decision.incident), decision.incident)
    yield* store.appendIncidentEvent(
      incident.id,
      decision.kind === 'open' ? 'opened' : decision.event,
      { state: input.step.next.state },
      input.now
    )
    const notices: NoticeDelivery[] = []
    if (decision.notice) {
      notices.push(
        yield* publishNotice({
          kind: decision.notice,
          provider: incident.provider,
          category: incident.category,
          severity: incident.severity,
          incidentId: incident.id,
          fingerprint: incident.fingerprint,
        })
      )
    }
    return { incidentId: incident.id, notices }
  })

export const recordRun = (input: RecordRunInput) =>
  Effect.gen(function* () {
    const store = yield* ReliabilityStore
    const policy = yield* policyFor(input.provider)
    const at = input.at ?? new Date(yield* Clock.currentTimeMillis)
    const run: RunReport = {
      provider: input.provider,
      operation: input.operation,
      outcome: input.outcome,
      durationMs: Math.max(0, Math.round(input.durationMs)),
      requestId: input.requestId,
      at,
      ...(input.errorClass !== undefined ? { errorClass: input.errorClass } : {}),
      ...(input.skipReason !== undefined ? { skipReason: input.skipReason } : {}),
      ...(input.itemCount !== undefined ? { itemCount: input.itemCount } : {}),
      ...(input.connectorVersion !== undefined ? { connectorVersion: input.connectorVersion } : {}),
    }
    const step = applyRun(yield* store.getProviderState(input.provider), run, policy)
    yield* store.saveProviderState(step.next)
    yield* store.appendRun(run, step.next.state)

    let incidentId: number | null = null
    const notices: NoticeDelivery[] = []
    if (run.outcome === 'failure') {
      const category = run.errorClass ?? 'application_regression'
      const handled = yield* handleIncident({
        policy,
        step,
        category,
        signature: input.operation,
        requestId: input.requestId,
        now: at,
      })
      incidentId = handled.incidentId
      notices.push(...handled.notices)
      if (incidentId !== null && input.evidence) {
        const evidence = buildEvidenceBundle({
          ...input.evidence,
          incidentId,
          provider: input.provider,
          category,
          fingerprint: (yield* store.getIncident(incidentId))?.fingerprint ?? '',
        })
        yield* store.setIncidentEvidence(
          incidentId,
          evidence,
          isRepairable({ category, policy, reproduction: input.evidence.reproduction })
        )
      }
    } else if (step.transition?.to === 'healthy') {
      notices.push(...(yield* recoverProvider(input.provider, at)))
    }
    return {
      state: step.next.state,
      transition: step.transition,
      incidentId,
      notices,
    } satisfies RecordRunResult
  })

/** Freshness sweep: healthy providers past their budget become `delayed` (P2 incident, not announced). */
export const sweepFreshness = Effect.gen(function* () {
  const store = yield* ReliabilityStore
  const registry = yield* IntegrationRegistryService
  const now = new Date(yield* Clock.currentTimeMillis)
  const transitions: { provider: string; transition: StateTransition }[] = []
  for (const snapshot of yield* store.listProviderStates()) {
    const policy = registry.policyOf(snapshot.provider)
    if (!policy) continue
    const step = applyFreshness(snapshot, policy, now)
    if (!step.transition) {
      // Time-based escalation of incidents that stay active without new failures.
      for (const incident of yield* store.listActiveIncidents(snapshot.provider)) {
        const escalation = escalateByAge(incident, policy, now)
        if (!escalation) continue
        yield* store.updateIncident(escalation.incident)
        yield* store.appendIncidentEvent(incident.id, 'escalated', { reason: 'age' }, now)
        yield* publishNotice({
          kind: escalation.notice,
          provider: incident.provider,
          category: incident.category,
          severity: escalation.incident.severity,
          incidentId: incident.id,
          fingerprint: incident.fingerprint,
        })
      }
      continue
    }
    yield* store.saveProviderState(step.next)
    yield* handleIncident({
      policy,
      step,
      category: 'delayed_data',
      signature: 'freshness',
      requestId: null,
      now,
    })
    transitions.push({ provider: snapshot.provider, transition: step.transition })
  }
  return transitions
})

// --- Facade for domains ----------------------------------------------------------

export interface IntegrationReporter {
  /** Never rejects: a reliability failure is logged and ignored. */
  readonly recordRun: (input: RecordRunInput) => Promise<RecordRunResult | null>
  readonly dispose: () => Promise<void>
}

export type IntegrationRuntimeLayer = Layer.Layer<
  ReliabilityStore | IntegrationRegistryService | ReliabilityConfig | NoticeSink | ReliabilityLogger
>

export const createIntegrationRuntimeLayer = (input: {
  readonly store: Layer.Layer<ReliabilityStore>
  readonly settings: ReliabilitySettings
  readonly sink: NoticeSinkService
  readonly log: ReliabilityLog
  readonly registry?: IntegrationRegistry
}): IntegrationRuntimeLayer =>
  Layer.mergeAll(
    input.store,
    Layer.succeed(IntegrationRegistryService, input.registry ?? createIntegrationRegistry()),
    Layer.succeed(ReliabilityConfig, input.settings),
    Layer.succeed(NoticeSink, input.sink),
    Layer.succeed(ReliabilityLogger, input.log)
  )

/** A sink that refuses to send: used when Discord is in dry-run mode. */
export const dryRunNoticeSink: NoticeSinkService = {
  enqueue: () => Effect.fail(new NoticeSinkError({ cause: 'dry_run' })),
}

export const createIntegrationReporter = (input: {
  readonly layer: IntegrationRuntimeLayer
  readonly log: ReliabilityLog
  readonly enabled: boolean
}): IntegrationReporter => {
  if (!input.enabled) {
    return { recordRun: async () => null, dispose: async () => {} }
  }
  const runtime = ManagedRuntime.make(input.layer)
  return {
    recordRun: run =>
      runtime
        .runPromise(
          recordRun(run).pipe(
            Effect.catchAll((error: ReliabilityStoreError | UnknownProviderError) =>
              Effect.sync(() => {
                input.log({
                  level: 'warn',
                  msg: 'integration run not recorded',
                  provider: run.provider,
                  requestId: run.requestId,
                  errTag: error._tag,
                })
                return null
              })
            )
          )
        )
        // A defect, an interruption or a disposed runtime: still observable, still never rejects.
        .catch((error: unknown) => {
          try {
            input.log({
              level: 'error',
              msg: 'integration run not recorded',
              provider: run.provider,
              requestId: run.requestId,
              errName: error instanceof Error ? error.name : typeof error,
            })
          } catch {
            // The logger itself failed: nothing else can observe it, and recordRun must not reject.
          }
          return null
        }),
    dispose: () => runtime.dispose(),
  }
}
