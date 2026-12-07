/**
 * Repair executors: one narrow interface, three modes.
 *
 * - A (default, zero cost, no API key): writes the task artefact (Markdown,
 *   JSON, issue and PR bodies) for the owner to paste into Codex. Nothing runs.
 * - B (subscription runner): shell only. `codex exec` signed in with a ChatGPT
 *   plan, on the owner's own machine. OpenAI documents ChatGPT-plan auth for
 *   automation only as an advanced path for trusted private runners, never for
 *   public repositories, with one `auth.json` per runner; this adapter refuses
 *   to run in CI or in a container, never reads or copies credentials, and is
 *   off unless `REPAIR_MODE_B_ENABLED=true` and a runner is injected.
 * - C (paid API): off by default; explicit opt-in, per-run, daily and monthly
 *   budgets plus an invocation cap checked before every call, spend recorded,
 *   automatic stop (kill switch `mode:C`) when a budget is hit. No fallback to
 *   another mode, ever.
 */
import { Clock, Context, Data, Effect } from 'effect'
import { ReliabilityStore, type RepairMode } from '../store/store'
import {
  type RepairTask,
  renderIssueBody,
  renderPrBody,
  renderTaskJson,
  renderTaskMarkdown,
} from './task'

export class RepairExecutorError extends Data.TaggedError('RepairExecutorError')<{
  readonly mode: RepairMode
  readonly reason: 'unavailable' | 'budget_exceeded' | 'runner_failed' | 'invalid_output'
  readonly message: string
}> {}

export interface TaskArtefacts {
  readonly markdown: string
  readonly json: string
  readonly issueBody: string
  readonly prBody: string
}

export type ExecutorResult =
  | { readonly kind: 'prepared'; readonly artefacts: TaskArtefacts }
  | { readonly kind: 'patch'; readonly diff: string; readonly artefacts: TaskArtefacts }

export interface RepairExecutorService {
  readonly mode: RepairMode
  readonly availability: () => { readonly enabled: boolean; readonly reason: string }
  readonly execute: (
    task: RepairTask,
    attemptId: number
  ) => Effect.Effect<ExecutorResult, RepairExecutorError, ReliabilityStore>
}

export class RepairExecutor extends Context.Tag('@finance-os/integrations/RepairExecutor')<
  RepairExecutor,
  RepairExecutorService
>() {}

export const renderArtefacts = (task: RepairTask): TaskArtefacts => ({
  markdown: renderTaskMarkdown(task),
  json: renderTaskJson(task),
  issueBody: renderIssueBody(task),
  prBody: renderPrBody(task),
})

// --- Mode A ------------------------------------------------------------------------

export const createTaskArtefactExecutor = (input?: {
  /** Optional local writer (the CLI writes `infra/repair/outbox/<taskId>/*`). */
  readonly write?: (taskId: string, artefacts: TaskArtefacts) => Effect.Effect<void, unknown>
}): RepairExecutorService => ({
  mode: 'A',
  availability: () => ({ enabled: true, reason: 'zero-cost task artefact' }),
  execute: task =>
    Effect.gen(function* () {
      const artefacts = renderArtefacts(task)
      if (input?.write) {
        yield* input
          .write(task.taskId, artefacts)
          .pipe(
            Effect.mapError(
              () =>
                new RepairExecutorError({
                  mode: 'A',
                  reason: 'runner_failed',
                  message: 'artefact write failed',
                })
            )
          )
      }
      return { kind: 'prepared' as const, artefacts }
    }),
})

// --- Mode B ------------------------------------------------------------------------

export interface CodexInvocation {
  readonly command: 'codex'
  readonly args: ReadonlyArray<string>
  /** The prompt is sent on stdin (`codex exec -`), never as a shell string. */
  readonly stdin: string
  readonly cwd: string
  /** Allowlisted environment: no production secret is ever passed. */
  readonly env: Readonly<Record<string, string>>
}

/**
 * `codex exec` in a workspace-write sandbox, JSONL events, last message to a file.
 * Source: https://learn.chatgpt.com/docs/non-interactive-mode (accessed 2026-12-07).
 */
export const buildCodexExecInvocation = (input: {
  readonly task: RepairTask
  readonly workspace: string
  readonly outputFile: string
  readonly baseEnv: Readonly<Record<string, string | undefined>>
}): CodexInvocation => {
  const env: Record<string, string> = {}
  for (const key of ['PATH', 'HOME', 'CODEX_HOME', 'LANG']) {
    const value = input.baseEnv[key]
    if (value) env[key] = value
  }
  return {
    command: 'codex',
    args: [
      'exec',
      '--sandbox',
      'workspace-write',
      '--json',
      '--output-last-message',
      input.outputFile,
      '-',
    ],
    stdin: renderTaskMarkdown(input.task),
    cwd: input.workspace,
    env,
  }
}

export interface CodexProcessRunner {
  /** Runs the invocation in an isolated worktree and returns `git diff` of that worktree. */
  readonly run: (
    invocation: CodexInvocation
  ) => Promise<{ readonly exitCode: number; readonly diff: string }>
}

export const createSubscriptionRunnerExecutor = (input: {
  readonly enabled: boolean
  readonly environment: { readonly ci: boolean; readonly container: boolean }
  readonly runner?: CodexProcessRunner
  readonly workspace?: string
  readonly baseEnv?: Readonly<Record<string, string | undefined>>
}): RepairExecutorService => {
  const availability = () => {
    if (!input.enabled) return { enabled: false, reason: 'REPAIR_MODE_B_ENABLED is not true' }
    if (input.environment.ci)
      return {
        enabled: false,
        reason: 'refused in CI: subscription credentials stay on the owner machine',
      }
    if (input.environment.container)
      return {
        enabled: false,
        reason: 'refused in a container: no ChatGPT session in production images',
      }
    if (!input.runner || !input.workspace)
      return { enabled: false, reason: 'no local runner or isolated workspace configured' }
    return { enabled: true, reason: 'local subscription runner' }
  }
  return {
    mode: 'B',
    availability,
    execute: task =>
      Effect.gen(function* () {
        const state = availability()
        if (!state.enabled || !input.runner || !input.workspace) {
          return yield* Effect.fail(
            new RepairExecutorError({ mode: 'B', reason: 'unavailable', message: state.reason })
          )
        }
        const invocation = buildCodexExecInvocation({
          task,
          workspace: input.workspace,
          outputFile: `${input.workspace}/.codex-last-message.txt`,
          baseEnv: input.baseEnv ?? {},
        })
        const runner = input.runner
        const result = yield* Effect.tryPromise({
          try: () => runner.run(invocation),
          catch: () =>
            new RepairExecutorError({
              mode: 'B',
              reason: 'runner_failed',
              message: 'codex exec failed to start',
            }),
        })
        if (result.exitCode !== 0 || result.diff.trim() === '') {
          return yield* Effect.fail(
            new RepairExecutorError({
              mode: 'B',
              reason: 'invalid_output',
              message: `codex exec exit ${result.exitCode}`,
            })
          )
        }
        return { kind: 'patch' as const, diff: result.diff, artefacts: renderArtefacts(task) }
      }),
  }
}

// --- Mode C ------------------------------------------------------------------------

export interface PaidBudget {
  readonly perRunMicroUsd: number
  readonly dailyMicroUsd: number
  readonly monthlyMicroUsd: number
  readonly maxInvocationsPerDay: number
}

export interface PaidPatchClient {
  /** Must stop at `maxCostMicroUsd`; returns the diff and the real cost. */
  readonly proposePatch: (input: {
    readonly taskMarkdown: string
    readonly maxCostMicroUsd: number
  }) => Promise<{ readonly diff: string; readonly costMicroUsd: number }>
}

const DAY_MS = 86_400_000

export const createPaidApiExecutor = (input: {
  readonly enabled: boolean
  readonly apiKeyConfigured: boolean
  readonly budget: PaidBudget
  readonly client?: PaidPatchClient
}): RepairExecutorService => {
  const availability = () => {
    if (!input.enabled) return { enabled: false, reason: 'REPAIR_MODE_C_ENABLED is not true' }
    if (!input.apiKeyConfigured || !input.client)
      return { enabled: false, reason: 'no API key or client configured' }
    if (
      input.budget.perRunMicroUsd <= 0 ||
      input.budget.dailyMicroUsd <= 0 ||
      input.budget.monthlyMicroUsd <= 0
    ) {
      return { enabled: false, reason: 'budgets must be set explicitly' }
    }
    return { enabled: true, reason: 'paid API within budget' }
  }
  return {
    mode: 'C',
    availability,
    execute: (task, attemptId) =>
      Effect.gen(function* () {
        const state = availability()
        if (!state.enabled || !input.client) {
          return yield* Effect.fail(
            new RepairExecutorError({ mode: 'C', reason: 'unavailable', message: state.reason })
          )
        }
        const store = yield* ReliabilityStore
        const now = yield* Clock.currentTimeMillis
        const storeError = () =>
          new RepairExecutorError({
            mode: 'C',
            reason: 'budget_exceeded',
            message: 'budget ledger unavailable',
          })
        const day = yield* store
          .spentSince(new Date(now - DAY_MS))
          .pipe(Effect.mapError(storeError))
        const month = yield* store
          .spentSince(new Date(now - 30 * DAY_MS))
          .pipe(Effect.mapError(storeError))
        const { budget } = input
        const exceeded =
          day.invocations >= budget.maxInvocationsPerDay ||
          day.costMicroUsd + budget.perRunMicroUsd > budget.dailyMicroUsd ||
          month.costMicroUsd + budget.perRunMicroUsd > budget.monthlyMicroUsd
        if (exceeded) {
          // Automatic stop: mode C stays off until the owner clears the switch.
          yield* store
            .setKillSwitch({
              scope: 'mode:C',
              stopped: true,
              reason: 'budget_exceeded',
              updatedAt: new Date(now),
            })
            .pipe(Effect.mapError(storeError))
          return yield* Effect.fail(
            new RepairExecutorError({
              mode: 'C',
              reason: 'budget_exceeded',
              message: 'paid repair budget reached',
            })
          )
        }
        const client = input.client
        const result = yield* Effect.tryPromise({
          try: () =>
            client.proposePatch({
              taskMarkdown: renderTaskMarkdown(task),
              maxCostMicroUsd: budget.perRunMicroUsd,
            }),
          catch: () =>
            new RepairExecutorError({
              mode: 'C',
              reason: 'runner_failed',
              message: 'paid API call failed',
            }),
        })
        yield* store
          .recordSpend(attemptId, Math.max(0, Math.round(result.costMicroUsd)), new Date(now))
          .pipe(Effect.mapError(storeError))
        if (result.diff.trim() === '') {
          return yield* Effect.fail(
            new RepairExecutorError({ mode: 'C', reason: 'invalid_output', message: 'empty diff' })
          )
        }
        return { kind: 'patch' as const, diff: result.diff, artefacts: renderArtefacts(task) }
      }),
  }
}
