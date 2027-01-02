/**
 * Repair orchestrator (Effect 3).
 *
 * Guarantees:
 * - Kill switches (global, per provider, per mode; env and database) are
 *   read again before every step; a stop ends the attempt as `stopped` at once.
 * - Only repairable incidents (code defect + deterministic reproduction),
 *   one active attempt per fingerprint (also a partial unique index), an
 *   attempt limit per window, a cooldown, an executor timeout.
 * - No recursion: repair failures are audit rows and attempt statuses, never
 *   incidents; providers outside the registry (the repair system itself) are refused.
 * - The risk verdict comes from the deterministic policy gate over the diff,
 *   and CI is an independent check. Auto-merge is off by default; even on,
 *   the orchestrator only marks an attempt `merge_eligible`, it never merges.
 * - Every step appends an audit row; every outcome that needs the owner
 *   publishes a notice.
 */
import { Clock, Context, Data, Duration, Effect } from 'effect'
import type { ReliabilityNotice } from '../notify/notices'
import { IntegrationRegistryService, publishNotice } from '../runtime'
import {
  ACTIVE_REPAIR_STATUSES,
  OWNER_PENDING_REPAIR_STATUSES,
  ReliabilityStore,
  type RepairAttemptRecord,
  type RepairMode,
  type RepairStatus,
} from '../store/store'
import { RepairExecutor } from './executors'
import { evaluateRepairDiff, type PolicyVerdict } from './policy-gate'
import { buildRepairTask } from './task'

export interface RepairSettings {
  readonly enabled: boolean
  readonly mode: RepairMode
  readonly autoMerge: boolean
  readonly maxAttemptsPerFingerprint: number
  readonly attemptWindowHours: number
  readonly cooldownMinutes: number
  readonly executorTimeoutMs: number
  /** CI checks that must all pass before an attempt can be merge-eligible. */
  readonly requiredChecks: ReadonlyArray<string>
}

export const DEFAULT_REPAIR_SETTINGS: RepairSettings = {
  enabled: false,
  mode: 'A',
  autoMerge: false,
  maxAttemptsPerFingerprint: 3,
  attemptWindowHours: 7 * 24,
  cooldownMinutes: 24 * 60,
  executorTimeoutMs: 10 * 60_000,
  requiredChecks: ['typecheck', 'lint', 'test'],
}

export class RepairConfig extends Context.Tag('@finance-os/integrations/RepairConfig')<
  RepairConfig,
  RepairSettings
>() {}

/** Environment kill switches, read through a getter so a change applies on the next step. */
export interface EnvKillSwitches {
  readonly global: boolean
  readonly providers: ReadonlyArray<string>
}

export class EnvKillSwitchReader extends Context.Tag(
  '@finance-os/integrations/EnvKillSwitchReader'
)<EnvKillSwitchReader, () => EnvKillSwitches>() {}

export class RepairStopped extends Data.TaggedError('RepairStopped')<{ readonly scope: string }> {}

export type RepairOutcome =
  | { readonly status: 'skipped'; readonly reason: string; readonly attemptId?: number }
  | { readonly status: RepairStatus; readonly attemptId: number; readonly verdict?: PolicyVerdict }

const now = Effect.map(Clock.currentTimeMillis, millis => new Date(millis))

/** Reads every kill switch (env and database) right now. */
export const checkKillSwitches = (provider: string, mode: RepairMode) =>
  Effect.gen(function* () {
    const env = (yield* EnvKillSwitchReader)()
    if (env.global) return yield* Effect.fail(new RepairStopped({ scope: 'global' }))
    if (env.providers.includes(provider))
      return yield* Effect.fail(new RepairStopped({ scope: provider }))
    const store = yield* ReliabilityStore
    const switches = yield* store.listKillSwitches().pipe(
      // An unreadable switch table counts as stopped (fail closed).
      Effect.catchAll(() =>
        Effect.succeed([
          { scope: 'global', stopped: true, reason: 'unreadable', updatedAt: new Date(0) },
        ])
      )
    )
    const hit = switches.find(
      entry =>
        entry.stopped &&
        (entry.scope === 'global' || entry.scope === provider || entry.scope === `mode:${mode}`)
    )
    if (hit) return yield* Effect.fail(new RepairStopped({ scope: hit.scope }))
  })

const audit = (
  attemptId: number | null,
  fingerprint: string,
  step: string,
  outcome: string,
  detail: Record<string, unknown> = {}
) =>
  Effect.gen(function* () {
    const store = yield* ReliabilityStore
    yield* store.appendAudit({ attemptId, fingerprint, step, outcome, detail, at: yield* now })
  })

const attemptNotice = (
  attempt: RepairAttemptRecord,
  kind: Extract<ReliabilityNotice, { attemptId: number }>['kind']
) =>
  publishNotice({
    kind,
    provider: attempt.provider,
    fingerprint: attempt.fingerprint,
    attemptId: attempt.id,
    mode: attempt.mode,
  })

const finish = (
  attempt: RepairAttemptRecord,
  status: RepairStatus,
  fields: Partial<Pick<RepairAttemptRecord, 'verdict' | 'task'>> = {}
) =>
  Effect.gen(function* () {
    const store = yield* ReliabilityStore
    const terminal = !ACTIVE_REPAIR_STATUSES.includes(status)
    const next: RepairAttemptRecord = {
      ...attempt,
      ...fields,
      status,
      finishedAt: terminal ? yield* now : null,
    }
    yield* store.updateRepairAttempt(next)
    return next
  })

/** Runs the guarded steps of an attempt; a kill switch hit marks it `stopped`. */
const guarded = <A, E, R>(
  attempt: RepairAttemptRecord,
  step: string,
  effect: Effect.Effect<A, E, R>
) =>
  Effect.gen(function* () {
    yield* checkKillSwitches(attempt.provider, attempt.mode)
    yield* audit(attempt.id, attempt.fingerprint, step, 'started')
    return yield* effect
  })

const stopAttempt = (attempt: RepairAttemptRecord, scope: string) =>
  Effect.gen(function* () {
    yield* finish(attempt, 'stopped')
    yield* audit(attempt.id, attempt.fingerprint, 'kill_switch', 'stopped', { scope })
    return { status: 'stopped' as const, attemptId: attempt.id }
  })

export const startRepair = (incidentId: number) =>
  Effect.gen(function* () {
    const settings = yield* RepairConfig
    const store = yield* ReliabilityStore
    const registry = yield* IntegrationRegistryService
    const executor = yield* RepairExecutor
    const incident = yield* store.getIncident(incidentId)
    if (!incident)
      return { status: 'skipped', reason: 'incident_not_found' } satisfies RepairOutcome
    const skip = (reason: string) =>
      Effect.as(audit(null, incident.fingerprint, 'request', 'skipped', { reason, incidentId }), {
        status: 'skipped' as const,
        reason,
      })

    if (!settings.enabled) return yield* skip('repair_disabled')
    const policy = registry.policyOf(incident.provider)
    if (!policy || !policy.repairEligible) return yield* skip('no_recursion_or_not_eligible')
    if (!incident.repairable || incident.status === 'recovered')
      return yield* skip('not_repairable')
    const stopped = yield* checkKillSwitches(incident.provider, settings.mode).pipe(
      Effect.as(null),
      Effect.catchTag('RepairStopped', error => Effect.succeed(error.scope))
    )
    if (stopped) return yield* skip(`kill_switch:${stopped}`)
    if (executor.mode !== settings.mode) return yield* skip('executor_mode_mismatch')
    const available = executor.availability()
    // No silent fallback: an unavailable configured mode is a refusal, not mode A.
    if (!available.enabled) return yield* skip(`executor_unavailable:${available.reason}`)

    const history = yield* store.listRepairAttempts(incident.fingerprint, 50)
    const at = yield* now
    if (history.some(attempt => ACTIVE_REPAIR_STATUSES.includes(attempt.status)))
      return yield* skip('already_active')
    if (history.some(attempt => OWNER_PENDING_REPAIR_STATUSES.includes(attempt.status)))
      return yield* skip('awaiting_owner')
    const windowStart = at.getTime() - settings.attemptWindowHours * 3_600_000
    if (
      history.filter(attempt => attempt.startedAt.getTime() >= windowStart).length >=
      settings.maxAttemptsPerFingerprint
    ) {
      return yield* skip('attempt_limit')
    }
    const last = history[0]
    if (last && at.getTime() - last.startedAt.getTime() < settings.cooldownMinutes * 60_000)
      return yield* skip('cooldown')

    const evidence = yield* store.getIncidentEvidence(incident.id)
    if (!evidence || !evidence.reproduction.deterministic)
      return yield* skip('no_deterministic_evidence')

    const attempt = yield* store.insertRepairAttempt({
      incidentId: incident.id,
      fingerprint: incident.fingerprint,
      provider: incident.provider,
      mode: settings.mode,
      status: 'running',
      attempt: history.length + 1,
      verdict: null,
      task: null,
      startedAt: at,
      finishedAt: null,
    })
    if (!attempt) return yield* skip('already_active')
    yield* attemptNotice(attempt, 'repair_attempt')

    const run = Effect.gen(function* () {
      const task = yield* guarded(
        attempt,
        'build_task',
        Effect.sync(() => buildRepairTask({ attemptId: attempt.id, evidence, policy }))
      )
      const result = yield* guarded(
        attempt,
        'execute',
        executor.execute(task, attempt.id).pipe(
          Effect.timeoutFail({
            duration: Duration.millis(settings.executorTimeoutMs),
            onTimeout: () => ({ _tag: 'ExecutorTimeout' as const }),
          })
        )
      )
      yield* checkKillSwitches(attempt.provider, attempt.mode)
      const taskRecord = { taskId: task.taskId, ...result.artefacts }
      if (result.kind === 'prepared') {
        const done = yield* finish(attempt, 'task_ready', { task: taskRecord })
        yield* audit(attempt.id, attempt.fingerprint, 'execute', 'task_ready', {
          mode: attempt.mode,
        })
        yield* attemptNotice(done, 'task_created')
        yield* attemptNotice(done, 'pr_prepared')
        return { status: done.status, attemptId: done.id } satisfies RepairOutcome
      }
      const verdict = evaluateRepairDiff({ diff: result.diff, policy })
      const verdictRecord = { risk: verdict.risk, reasons: verdict.reasons, files: verdict.files }
      yield* audit(attempt.id, attempt.fingerprint, 'policy_gate', verdict.risk, verdictRecord)
      if (verdict.risk === 'high') {
        const done = yield* finish(attempt, 'blocked', {
          verdict: verdictRecord,
          task: { ...taskRecord, diff: result.diff },
        })
        yield* attemptNotice(done, 'owner_action_required')
        return { status: done.status, attemptId: done.id, verdict } satisfies RepairOutcome
      }
      const done = yield* finish(attempt, 'awaiting_ci', {
        verdict: verdictRecord,
        task: { ...taskRecord, diff: result.diff },
      })
      yield* attemptNotice(done, 'pr_prepared')
      return { status: done.status, attemptId: done.id, verdict } satisfies RepairOutcome
    })

    return yield* run.pipe(
      Effect.catchTag('RepairStopped', error => stopAttempt(attempt, error.scope)),
      Effect.catchTag('ExecutorTimeout', () =>
        Effect.gen(function* () {
          yield* finish(attempt, 'failed')
          yield* audit(attempt.id, attempt.fingerprint, 'execute', 'timeout')
          return { status: 'failed' as const, attemptId: attempt.id }
        })
      ),
      Effect.catchTag('RepairExecutorError', error =>
        Effect.gen(function* () {
          // Recorded on the attempt only: a repair failure never opens an incident.
          yield* finish(attempt, 'failed')
          yield* audit(attempt.id, attempt.fingerprint, 'execute', 'failed', {
            reason: error.reason,
          })
          return { status: 'failed' as const, attemptId: attempt.id }
        })
      )
    )
  })

const loadAttempt = (attemptId: number, expected: ReadonlyArray<RepairStatus>) =>
  Effect.gen(function* () {
    const store = yield* ReliabilityStore
    const attempt = yield* store.getRepairAttempt(attemptId)
    return attempt && expected.includes(attempt.status) ? attempt : null
  })

/** Independent CI result for an attempt awaiting CI. */
export const submitCiResult = (input: {
  readonly attemptId: number
  readonly passed: boolean
  readonly checks: ReadonlyArray<string>
}) =>
  Effect.gen(function* () {
    const settings = yield* RepairConfig
    const attempt = yield* loadAttempt(input.attemptId, ['awaiting_ci'])
    if (!attempt) return { status: 'skipped', reason: 'not_awaiting_ci' } satisfies RepairOutcome
    return yield* Effect.gen(function* () {
      yield* checkKillSwitches(attempt.provider, attempt.mode)
      if (!input.passed) {
        const done = yield* finish(attempt, 'ci_failed')
        yield* audit(attempt.id, attempt.fingerprint, 'ci', 'failed', { checks: [...input.checks] })
        yield* attemptNotice(done, 'ci_failed')
        return { status: done.status, attemptId: done.id } satisfies RepairOutcome
      }
      const lowRisk = attempt.verdict?.['risk'] === 'low'
      const allChecks = settings.requiredChecks.every(check => input.checks.includes(check))
      const status: RepairStatus =
        settings.autoMerge && lowRisk && allChecks ? 'merge_eligible' : 'ready_for_review'
      const done = yield* finish(attempt, status)
      yield* audit(attempt.id, attempt.fingerprint, 'ci', 'passed', {
        status,
        checks: [...input.checks],
      })
      return { status: done.status, attemptId: done.id } satisfies RepairOutcome
    }).pipe(Effect.catchTag('RepairStopped', error => stopAttempt(attempt, error.scope)))
  })

/** The owner (or a workflow they started) merged the prepared change. */
export const recordMerge = (attemptId: number) =>
  Effect.gen(function* () {
    const attempt = yield* loadAttempt(attemptId, ['ready_for_review', 'merge_eligible'])
    if (!attempt) return { status: 'skipped', reason: 'not_mergeable' } satisfies RepairOutcome
    const done = yield* finish(attempt, 'merged')
    yield* audit(attempt.id, attempt.fingerprint, 'merge', 'merged')
    yield* attemptNotice(done, 'merged')
    return { status: done.status, attemptId: done.id } satisfies RepairOutcome
  })

export const buildRollbackPlan = (attempt: RepairAttemptRecord) =>
  [
    `# Rollback plan for repair attempt ${attempt.id} (${attempt.provider})`,
    '1. Stop further repairs for this provider: set the kill switch on the Santé page or `REPAIR_DISABLED_PROVIDERS`.',
    '2. Revert the merge commit of this attempt on a branch (`git revert -m 1 <merge-sha>`) and open a PR; CI must pass.',
    '3. Redeploy the previous release tag following docs/deployment.md (rollback section).',
    '4. Confirm the provider runs again on the Santé page, then close the incident by a successful run.',
    `Fingerprint: ${attempt.fingerprint}. No automatic revert or deploy is performed.`,
  ].join('\n')

/** Post-deploy validation of a merged repair; a failure produces the rollback plan. */
export const recordDeployValidation = (input: {
  readonly attemptId: number
  readonly passed: boolean
}) =>
  Effect.gen(function* () {
    const attempt = yield* loadAttempt(input.attemptId, ['merged'])
    if (!attempt) return { status: 'skipped', reason: 'not_merged' } satisfies RepairOutcome
    if (input.passed) {
      yield* audit(attempt.id, attempt.fingerprint, 'deploy_validation', 'passed')
      return { status: attempt.status, attemptId: attempt.id } satisfies RepairOutcome
    }
    const rollbackPlan = buildRollbackPlan(attempt)
    const done = yield* finish(attempt, 'deploy_failed', {
      task: { ...attempt.task, rollbackPlan },
    })
    yield* audit(attempt.id, attempt.fingerprint, 'deploy_validation', 'failed')
    yield* attemptNotice(done, 'deploy_validation_failed')
    yield* attemptNotice(done, 'rollback')
    return { status: done.status, attemptId: done.id } satisfies RepairOutcome
  })
