/**
 * Experimental bridge to the Rust Scenario Hypercube (`crates/hypercube`).
 * NOT production code: decisions call `evaluateScenarioCube` (TypeScript)
 * directly. This wrapper exists for the equivalence harness and the
 * benchmark, and demonstrates the required fail-soft rule: when the Rust
 * binary is absent, fails, times out, or returns anything malformed, the
 * TypeScript reference is used and the reason is reported.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  evaluateScenarioCube,
  type ScenarioCubeInput,
  type ScenarioCubeResult,
} from '../../packages/finance-engine/src/decision/meta/scenario-cube'

export const DEFAULT_HYPERCUBE_BINARY = join(
  import.meta.dir,
  '../../crates/hypercube/target/release/hypercube'
)

export type HypercubeMode = 'reference' | 'parallel' | 'both'

export type RunHypercubeOptions = {
  readonly binaryPath?: string
  readonly mode?: 'reference' | 'parallel'
  readonly timeoutMs?: number
}

export type RunHypercubeOutcome = {
  readonly engine: 'rust-reference' | 'rust-parallel' | 'typescript'
  readonly result: ScenarioCubeResult
  /** Why the Rust lane was not used; null when it was. */
  readonly fallbackReason: string | null
  readonly elapsedMs: number
}

/** JSON document accepted by the Rust CLI (camelCase, plain arrays). */
export const toCliInput = (input: ScenarioCubeInput, returnsFile?: string) => ({
  instrumentCount: input.instrumentCount,
  horizons: input.horizons.map(horizon => ({ years: horizon.years })),
  scenarioCount: input.scenarioCount,
  ...(returnsFile === undefined ? { returns: Array.from(input.returns) } : { returnsFile }),
  accounts: input.accounts.map(account => ({
    liquidationTaxRate: account.liquidationTaxRate,
    cashYield: Array.from(account.cashYield),
    lossOffset: account.lossOffset,
  })),
  candidates: input.candidates.map(candidate => ({
    label: candidate.label,
    positions: candidate.positions.map(position => ({
      account: position.account,
      instrument: position.instrument,
      valueEur: position.valueEur,
      costBasisEur: position.costBasisEur,
    })),
    cashEur: Array.from(candidate.cashEur),
    immediateCostEur: candidate.immediateCostEur,
  })),
  utility: {
    relativeRiskAversion: input.utility.relativeRiskAversion,
    initialWealthEur: input.utility.initialWealthEur,
    ...(input.utility.goalThresholdEur === undefined
      ? {}
      : { goalThresholdEur: Array.from(input.utility.goalThresholdEur) }),
  },
  baselineIndex: input.baselineIndex,
})

const FLOAT_FIELDS = [
  'meanWealthEur',
  'stdevWealthEur',
  'certaintyEquivalentEur',
  'ceStdErrEur',
  'ceAnnualizedReturn',
  'cvar95Eur',
  'probBelowInitial',
  'deltaCeEur',
  'deltaCeStdErrEur',
] as const

const finiteArray = (value: unknown, length: number): Float64Array => {
  if (
    !Array.isArray(value) ||
    value.length !== length ||
    !value.every(item => typeof item === 'number' && Number.isFinite(item))
  ) {
    throw new Error('malformed metric array')
  }
  return Float64Array.from(value as number[])
}

/** Converts and validates one Rust `CubeResult` against the input it answers. */
export const fromCliResult = (raw: unknown, input: ScenarioCubeInput): ScenarioCubeResult => {
  if (typeof raw !== 'object' || raw === null) throw new Error('missing result')
  const record = raw as Record<string, unknown>
  const candidateCount = input.candidates.length
  const horizonCount = input.horizons.length
  if (
    record.version !== 'scenario-cube/1' ||
    record.candidateCount !== candidateCount ||
    record.horizonCount !== horizonCount ||
    record.scenarioCount !== input.scenarioCount ||
    record.baselineIndex !== input.baselineIndex
  ) {
    throw new Error('result shape does not match the input')
  }
  const labels = record.labels
  if (
    !Array.isArray(labels) ||
    labels.some((label, index) => label !== input.candidates[index]?.label)
  ) {
    throw new Error('result labels do not match the input')
  }
  const size = candidateCount * horizonCount
  const metrics = Object.fromEntries(
    FLOAT_FIELDS.map(field => [field, finiteArray(record[field], size)])
  ) as Record<(typeof FLOAT_FIELDS)[number], Float64Array>
  const clamped = record.clampedCount
  if (
    !Array.isArray(clamped) ||
    clamped.length !== size ||
    !clamped.every(value => Number.isInteger(value) && value >= 0)
  ) {
    throw new Error('malformed clampedCount')
  }
  const expectsGoal = input.utility.goalThresholdEur !== undefined
  if (expectsGoal !== Array.isArray(record.probBelowGoal))
    throw new Error('probBelowGoal presence mismatch')
  return {
    version: 'scenario-cube/1',
    scenarioCount: input.scenarioCount,
    horizonCount,
    candidateCount,
    tailCount: Number(record.tailCount),
    baselineIndex: input.baselineIndex,
    labels: labels as string[],
    ...metrics,
    probBelowGoal: expectsGoal ? finiteArray(record.probBelowGoal, size) : null,
    clampedCount: Uint32Array.from(clamped as number[]),
    totalClampedCount: Number(record.totalClampedCount),
  }
}

/** Runs the Rust CLI and returns its parsed JSON output (throws on any failure). */
export const runCli = async (
  binaryPath: string,
  document: unknown,
  mode: HypercubeMode,
  timeoutMs: number,
  extraArgs: readonly string[] = []
): Promise<Record<string, unknown>> => {
  if (!existsSync(binaryPath)) throw new Error(`binary not found: ${binaryPath}`)
  const child = Bun.spawn([binaryPath, '--mode', mode, ...extraArgs], {
    stdin: new Blob([JSON.stringify(document)]),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (code !== 0) throw new Error(`exit ${String(code)}: ${stderr.trim().slice(0, 300)}`)
  const parsed: unknown = JSON.parse(stdout)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('output is not a JSON object')
  return parsed as Record<string, unknown>
}

/** Rust when it works, TypeScript otherwise; the reason for a fallback is reported. */
export const runHypercube = async (
  input: ScenarioCubeInput,
  options: RunHypercubeOptions = {}
): Promise<RunHypercubeOutcome> => {
  const mode = options.mode ?? 'parallel'
  const started = performance.now()
  try {
    const output = await runCli(
      options.binaryPath ?? DEFAULT_HYPERCUBE_BINARY,
      toCliInput(input),
      mode,
      options.timeoutMs ?? 30_000
    )
    const result = fromCliResult(output[mode], input)
    return {
      engine: mode === 'parallel' ? 'rust-parallel' : 'rust-reference',
      result,
      fallbackReason: null,
      elapsedMs: performance.now() - started,
    }
  } catch (error) {
    const result = evaluateScenarioCube(input)
    return {
      engine: 'typescript',
      result,
      fallbackReason: error instanceof Error ? error.message : String(error),
      elapsedMs: performance.now() - started,
    }
  }
}
