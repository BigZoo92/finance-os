#!/usr/bin/env bun
/**
 * Equivalence harness: TypeScript evaluator (oracle) vs the Rust CLI.
 *
 *   cargo build --release --manifest-path crates/hypercube/Cargo.toml
 *   bun scripts/hypercube/equivalence.ts [--cases 48] [--binary PATH]
 *
 * Requirements checked (exit 1 on any failure):
 * 1. every output of Rust `reference` is within 1e-9 relative of TypeScript;
 * 2. Rust `parallel` is bit-identical to Rust `reference` (Object.is on every float);
 * 3. the `returnsFile` path gives the same bits as inline returns;
 * 4. both engines reject the same malformed input;
 * 5. `runHypercube` falls back to TypeScript when the binary is absent, fails, or prints garbage.
 *
 * Tolerance: |a − b| ≤ 1e-9 · scale with scale = max(|a|, |b|), except for the
 * quantities obtained by subtracting two larger operands, where the operands'
 * magnitude is the scale: ΔCE and the standard errors use the candidate's CE,
 * the annualised return uses the growth factor 1 + r.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  evaluateScenarioCube,
  type ScenarioCubeInput,
  type ScenarioCubeResult,
} from '../../packages/finance-engine/src/decision/meta/scenario-cube'
import { createPrng } from '../../packages/finance-engine/src/evaluation/prng'
import {
  DEFAULT_HYPERCUBE_BINARY,
  fromCliResult,
  runCli,
  runHypercube,
  toCliInput,
} from './run-hypercube'
import { buildWorkload, type WorkloadShape } from './workload'

const TOLERANCE = 1e-9
const args = process.argv.slice(2)
const argument = (name: string) => {
  const index = args.indexOf(name)
  return index === -1 ? undefined : args[index + 1]
}
const binary = argument('--binary') ?? DEFAULT_HYPERCUBE_BINARY
const caseCount = Number(argument('--cases') ?? 48)

const FIELDS = [
  'meanWealthEur',
  'stdevWealthEur',
  'certaintyEquivalentEur',
  'ceStdErrEur',
  'ceAnnualizedReturn',
  'cvar95Eur',
  'probBelowInitial',
  'probBelowGoal',
  'deltaCeEur',
  'deltaCeStdErrEur',
  'clampedCount',
] as const
type Field = (typeof FIELDS)[number]

const failures: string[] = []
const stats = new Map<Field, { compared: number; identical: number; maxRelative: number }>(
  FIELDS.map(field => [field, { compared: 0, identical: 0, maxRelative: 0 }])
)

const arrayOf = (result: ScenarioCubeResult, field: Field): ArrayLike<number> | null =>
  field === 'probBelowGoal' ? result.probBelowGoal : result[field]

const scaleFor = (
  field: Field,
  result: ScenarioCubeResult,
  index: number,
  a: number,
  b: number
) => {
  const own = Math.max(Math.abs(a), Math.abs(b))
  if (field === 'deltaCeEur' || field === 'ceStdErrEur' || field === 'deltaCeStdErrEur') {
    return Math.max(own, Math.abs(result.certaintyEquivalentEur[index] ?? 0))
  }
  if (field === 'ceAnnualizedReturn') return Math.max(own, 1 + a)
  return own
}

const compareToOracle = (
  label: string,
  oracle: ScenarioCubeResult,
  candidate: ScenarioCubeResult
) => {
  for (const field of FIELDS) {
    const expected = arrayOf(oracle, field)
    const actual = arrayOf(candidate, field)
    if (expected === null || actual === null) {
      if (expected !== actual) failures.push(`${label}: ${field} presence differs`)
      continue
    }
    const entry = stats.get(field) as { compared: number; identical: number; maxRelative: number }
    for (let index = 0; index < expected.length; index += 1) {
      const a = expected[index] ?? Number.NaN
      const b = actual[index] ?? Number.NaN
      entry.compared += 1
      if (Object.is(a, b)) {
        entry.identical += 1
        continue
      }
      const scale = scaleFor(field, oracle, index, a, b)
      const relative = scale === 0 ? Number.POSITIVE_INFINITY : Math.abs(a - b) / scale
      entry.maxRelative = Math.max(entry.maxRelative, relative)
      if (!(relative <= TOLERANCE))
        failures.push(
          `${label}: ${field}[${String(index)}] ts=${String(a)} rust=${String(b)} rel=${String(relative)}`
        )
    }
  }
}

const bitIdentical = (left: ScenarioCubeResult, right: ScenarioCubeResult) =>
  FIELDS.every(field => {
    const a = arrayOf(left, field)
    const b = arrayOf(right, field)
    if (a === null || b === null) return a === b
    if (a.length !== b.length) return false
    for (let index = 0; index < a.length; index += 1)
      if (!Object.is(a[index], b[index])) return false
    return true
  })

const GAMMAS = [0, 0.3, 1, 1 - 1e-12, 1 + 1e-9, 2, 3.7, 8, 25, 50]
const SCENARIO_COUNTS = [1, 2, 19, 20, 21, 137, 1000, 2500]
const YEARS = [1 / 12, 0.25, 1, 3, 5, 10, 30]

const randomShape = (seed: number): WorkloadShape => {
  const prng = createPrng(seed)
  const pick = (values: readonly number[]) => values[prng.integer(values.length)] ?? Number.NaN
  const horizonCount = 1 + prng.integer(4)
  const candidates = 1 + prng.integer(30)
  return {
    instruments: 1 + prng.integer(12),
    horizonsYears: Array.from({ length: horizonCount }, () => pick(YEARS)),
    scenarios: prng.uniform() < 0.7 ? pick(SCENARIO_COUNTS) : 1 + prng.integer(4000),
    accounts: 1 + prng.integer(4),
    candidates,
    positionsPerCandidate: prng.integer(15),
    gamma: pick(GAMMAS),
    withGoal: prng.uniform() < 0.5,
    withRuin: prng.uniform() < 0.3,
    baselineIndex: prng.integer(candidates),
    indefiniteCorrelation: prng.uniform() < 0.15,
  }
}

const checkCase = async (label: string, input: ScenarioCubeInput) => {
  const oracle = evaluateScenarioCube(input)
  const output = await runCli(binary, toCliInput(input), 'both', 600_000)
  const reference = fromCliResult(output.reference, input)
  const parallel = fromCliResult(output.parallel, input)
  if (output.bitIdentical !== true) failures.push(`${label}: CLI reports parallel ≠ reference`)
  if (!bitIdentical(reference, parallel))
    failures.push(`${label}: parallel is not bit-identical to reference`)
  compareToOracle(label, oracle, reference)
  return oracle
}

if (!(await Bun.file(binary).exists())) {
  console.error(
    `Rust binary not found at ${binary}; build it with:\n  cargo build --release --manifest-path crates/hypercube/Cargo.toml`
  )
  process.exit(1)
}

const started = performance.now()
let cells = 0
let clampedCases = 0
let jitterCases = 0
for (let seed = 1; seed <= caseCount; seed += 1) {
  const shape = randomShape(seed)
  const input = buildWorkload(1000 + seed, shape)
  if (input.appliedJitter > 0) jitterCases += 1
  const oracle = await checkCase(`case ${String(seed)}`, input)
  if (oracle.totalClampedCount > 0) clampedCases += 1
  cells += input.candidates.length * input.scenarioCount * input.horizons.length
}

// Realistic household size, once: C = 200, S = 10 000, N = 40, A = 4, H = 3.
const household = buildWorkload(7, {
  instruments: 40,
  horizonsYears: [1, 3, 10],
  scenarios: 10_000,
  accounts: 4,
  candidates: 200,
  positionsPerCandidate: 12,
  gamma: 3,
  withGoal: true,
  withRuin: false,
  baselineIndex: 0,
  indefiniteCorrelation: false,
})
await checkCase('household C=200 S=10000', household)
cells += 200 * 10_000 * 3

// returnsFile (raw little-endian f64) gives the same bits as inline JSON returns.
const temporary = join(process.env.TMPDIR ?? '/tmp', 'hypercube-equivalence')
mkdirSync(temporary, { recursive: true })
const fileCase = buildWorkload(99, randomShape(99))
const returnsPath = join(temporary, 'returns-99.f64')
writeFileSync(
  returnsPath,
  new Uint8Array(fileCase.returns.buffer, fileCase.returns.byteOffset, fileCase.returns.byteLength)
)
const viaFile = fromCliResult(
  (await runCli(binary, toCliInput(fileCase, returnsPath), 'reference', 60_000)).reference,
  fileCase
)
const inline = fromCliResult(
  (await runCli(binary, toCliInput(fileCase), 'reference', 60_000)).reference,
  fileCase
)
if (!bitIdentical(viaFile, inline)) failures.push('returnsFile result differs from inline returns')

// Both engines reject the same malformed input.
const malformed = { ...fileCase, baselineIndex: fileCase.candidates.length }
let tsRejected = false
try {
  evaluateScenarioCube(malformed)
} catch (error) {
  tsRejected = error instanceof RangeError
}
let rustRejected = false
try {
  await runCli(binary, toCliInput(malformed), 'reference', 60_000)
} catch (error) {
  rustRejected = error instanceof Error && error.message.startsWith('exit 2')
}
if (!(tsRejected && rustRejected))
  failures.push(
    `malformed input: ts rejected=${String(tsRejected)} rust rejected=${String(rustRejected)}`
  )

// Fail-soft wrapper: Rust when healthy, TypeScript otherwise.
const small = buildWorkload(5, randomShape(5))
const fallbacks: Array<{
  name: string
  binaryPath: string
  expect: 'rust-parallel' | 'typescript'
}> = [
  { name: 'healthy binary', binaryPath: binary, expect: 'rust-parallel' },
  { name: 'absent binary', binaryPath: join(temporary, 'does-not-exist'), expect: 'typescript' },
  { name: 'failing binary (/usr/bin/false)', binaryPath: '/usr/bin/false', expect: 'typescript' },
  { name: 'garbage output (/bin/echo)', binaryPath: '/bin/echo', expect: 'typescript' },
]
const fallbackLines: string[] = []
for (const scenario of fallbacks) {
  const outcome = await runHypercube(small, { binaryPath: scenario.binaryPath })
  const ok =
    outcome.engine === scenario.expect &&
    (scenario.expect === 'typescript') === (outcome.fallbackReason !== null)
  if (!ok) failures.push(`fallback ${scenario.name}: engine=${outcome.engine}`)
  compareToOracle(`fallback ${scenario.name}`, evaluateScenarioCube(small), outcome.result)
  fallbackLines.push(
    `  ${ok ? 'ok  ' : 'FAIL'} ${scenario.name} → ${outcome.engine}${outcome.fallbackReason === null ? '' : ` (${outcome.fallbackReason.slice(0, 70)})`}`
  )
}

const elapsed = (performance.now() - started) / 1000
console.log(
  `Scenario Hypercube equivalence — ${String(caseCount)} random workloads + household case, ${(cells / 1e6).toFixed(1)} M candidate·scenario·horizon cells, ${elapsed.toFixed(1)} s`
)
console.log(
  `  clamped-wealth cases: ${String(clampedCases)}, PSD-repaired correlation cases: ${String(jitterCases)}`
)
console.log('  field                      compared  bit-identical  max relative |Δ|')
for (const [field, entry] of stats) {
  console.log(
    `  ${field.padEnd(26)} ${String(entry.compared).padStart(8)}  ${String(entry.identical).padStart(13)}  ${entry.maxRelative.toExponential(2)}`
  )
}
console.log(
  '  Rust parallel vs reference: bit-identical in every case' +
    (failures.some(line => line.includes('bit-identical') || line.includes('parallel ≠'))
      ? ' — NO'
      : '')
)
console.log('  fail-soft wrapper:')
for (const line of fallbackLines) console.log(line)
if (failures.length > 0) {
  console.error(`\n${String(failures.length)} failure(s):`)
  for (const line of failures.slice(0, 30)) console.error(`  ${line}`)
  process.exit(1)
}
console.log(
  '\nPASS: |Δ| ≤ 1e-9 relative on every output, parallel bit-identical to reference, fallback to TypeScript works.'
)
