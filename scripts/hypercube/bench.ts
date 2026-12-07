#!/usr/bin/env bun
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
/**
 * Scenario Hypercube benchmark: TypeScript (production reference) vs Rust
 * reference (1 thread) vs Rust parallel (Rayon), on the pre-registered grid
 * C ∈ {20, 200, 2000} × S ∈ {1 000, 10 000, 100 000}, H = 3, N = 40, A = 4,
 * ≈ 12 positions per candidate. Wall time = median of 5 in-process runs of
 * the evaluation itself (input already in memory); peak RSS of each engine's
 * process via `/usr/bin/time -l`; plus one end-to-end CLI run (spawn, JSON +
 * returns file load, compute, JSON output) for the Rust parallel lane.
 *
 *   cargo build --release --manifest-path crates/hypercube/Cargo.toml
 *   HYPERCUBE_RUSTC="$(rustc --version)" bun scripts/hypercube/bench.ts [--quick] [--repeat 5]
 *
 * Writes crates/hypercube/BENCHMARK.md (or `--out PATH`).
 */
import { cpus, totalmem, release, platform, arch } from 'node:os'
import { join } from 'node:path'
import {
  evaluateScenarioCube,
  type ScenarioCubeInput,
} from '../../packages/finance-engine/src/decision/meta/scenario-cube'
import { DEFAULT_HYPERCUBE_BINARY, toCliInput } from './run-hypercube'
import { buildWorkload } from './workload'

const args = process.argv.slice(2)
const argument = (name: string) => {
  const index = args.indexOf(name)
  return index === -1 ? undefined : args[index + 1]
}
const repeat = Number(argument('--repeat') ?? 5)

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? Number.NaN
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? Number.NaN) + upper) / 2
}

/** Rebuilds a `ScenarioCubeInput` from a CLI document whose returns live in a raw f64 file. */
const loadCliDocument = (path: string): ScenarioCubeInput => {
  const document = JSON.parse(readFileSync(path, 'utf8')) as ReturnType<typeof toCliInput> & {
    returnsFile: string
  }
  const bytes = readFileSync(document.returnsFile)
  const returns = new Float64Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 8)
  return { ...document, returns }
}

// Child mode: evaluate in TypeScript `repeat` times and print the wall times.
const workerPath = argument('--ts-worker')
if (workerPath !== undefined) {
  const input = loadCliDocument(workerPath)
  const timesMs: number[] = []
  let checksum = 0
  for (let run = 0; run < repeat; run += 1) {
    const started = performance.now()
    const result = evaluateScenarioCube(input)
    timesMs.push(performance.now() - started)
    checksum = result.certaintyEquivalentEur.reduce((sum, value) => sum + value, 0)
  }
  console.log(JSON.stringify({ timesMs, checksum }))
  process.exit(0)
}

const binary = argument('--binary') ?? DEFAULT_HYPERCUBE_BINARY
if (!(await Bun.file(binary).exists())) {
  console.error(`Rust binary not found at ${binary}; run cargo build --release first.`)
  process.exit(1)
}
const quick = args.includes('--quick')
const CANDIDATES = quick ? [20, 200] : [20, 200, 2000]
const SCENARIOS = quick ? [1_000, 10_000] : [1_000, 10_000, 100_000]
const outPath = argument('--out') ?? join(import.meta.dir, '../../crates/hypercube/BENCHMARK.md')
const workDir = join(process.env.TMPDIR ?? '/tmp', 'hypercube-bench')
mkdirSync(workDir, { recursive: true })

/**
 * Runs a child process; returns stdout, wall ms and its peak RSS in MiB from
 * getrusage (`ru_maxrss`, reported in bytes on macOS, KiB on Linux).
 */
const measured = async (command: readonly string[]) => {
  const started = performance.now()
  const child = Bun.spawn([...command], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  const wallMs = performance.now() - started
  if (code !== 0)
    throw new Error(`${command.join(' ')} failed (${String(code)}): ${stderr.slice(0, 400)}`)
  const maxRss = child.resourceUsage()?.maxRSS ?? Number.NaN
  const bytes = platform() === 'darwin' ? maxRss : maxRss * 1024
  return { stdout, wallMs, peakRssMiB: bytes / 1024 / 1024 }
}

type Row = {
  candidates: number
  scenarios: number
  cells: number
  tsMs: number
  tsRssMiB: number
  rustRefMs: number
  rustRefRssMiB: number
  rustParMs: number
  rustParRssMiB: number
  rustParseMs: number
  rustEndToEndMs: number
}

const rows: Row[] = []
let lossOffsetAccounts = 0
for (const scenarios of SCENARIOS) {
  const full = buildWorkload(20_261_021 + scenarios, {
    instruments: 40,
    horizonsYears: [1, 3, 10],
    scenarios,
    accounts: 4,
    candidates: Math.max(...CANDIDATES),
    positionsPerCandidate: 12,
    gamma: 3,
    withGoal: true,
    withRuin: false,
    baselineIndex: 0,
    indefiniteCorrelation: false,
  })
  lossOffsetAccounts = full.accounts.filter(account => account.lossOffset).length
  const returnsPath = join(workDir, `returns-${String(scenarios)}.f64`)
  writeFileSync(
    returnsPath,
    new Uint8Array(full.returns.buffer, full.returns.byteOffset, full.returns.byteLength)
  )
  for (const candidates of CANDIDATES) {
    const input: ScenarioCubeInput = { ...full, candidates: full.candidates.slice(0, candidates) }
    const workloadPath = join(workDir, `workload-${String(candidates)}-${String(scenarios)}.json`)
    writeFileSync(workloadPath, JSON.stringify(toCliInput(input, returnsPath)))
    const outputPath = join(workDir, `output-${String(candidates)}-${String(scenarios)}.json`)
    const label = `C=${String(candidates)} S=${String(scenarios)}`

    const ts = await measured([
      process.execPath,
      import.meta.path,
      '--ts-worker',
      workloadPath,
      '--repeat',
      String(repeat),
    ])
    const tsTimes = (JSON.parse(ts.stdout) as { timesMs: number[] }).timesMs

    const rustTimes = async (mode: 'reference' | 'parallel') => {
      const run = await measured([
        binary,
        '--mode',
        mode,
        '--repeat',
        String(repeat),
        '--input',
        workloadPath,
        '--output',
        outputPath,
      ])
      const output = JSON.parse(readFileSync(outputPath, 'utf8')) as {
        timings: { parseMs: number; referenceMs: number[]; parallelMs: number[] }
      }
      return {
        run,
        timings: output.timings,
        times: mode === 'reference' ? output.timings.referenceMs : output.timings.parallelMs,
      }
    }
    const reference = await rustTimes('reference')
    const parallel = await rustTimes('parallel')
    const endToEnd = await measured([
      binary,
      '--mode',
      'parallel',
      '--input',
      workloadPath,
      '--output',
      outputPath,
    ])

    const row: Row = {
      candidates,
      scenarios,
      cells: candidates * scenarios * 3,
      tsMs: median(tsTimes),
      tsRssMiB: ts.peakRssMiB,
      rustRefMs: median(reference.times),
      rustRefRssMiB: reference.run.peakRssMiB,
      rustParMs: median(parallel.times),
      rustParRssMiB: parallel.run.peakRssMiB,
      rustParseMs: parallel.timings.parseMs,
      rustEndToEndMs: endToEnd.wallMs,
    }
    rows.push(row)
    console.log(
      `${label.padEnd(20)} ts ${row.tsMs.toFixed(1)} ms · rust ref ${row.rustRefMs.toFixed(1)} ms · rust par ${row.rustParMs.toFixed(1)} ms · e2e ${row.rustEndToEndMs.toFixed(0)} ms`
    )
  }
}

const sysctl = (key: string) => {
  try {
    const result = Bun.spawnSync(['sysctl', '-n', key])
    return result.exitCode === 0 ? result.stdout.toString().trim() : 'unknown'
  } catch {
    return 'unknown'
  }
}
const cpu = cpus()
const performanceCores = sysctl('hw.perflevel0.physicalcpu')
const efficiencyCores = sysctl('hw.perflevel1.physicalcpu')
const machine = {
  cpu: cpu[0]?.model ?? 'unknown',
  logicalCores: cpu.length,
  // sysctl may be unavailable in a sandbox; HYPERCUBE_CPU_TOPOLOGY can supply it.
  topology:
    performanceCores !== 'unknown'
      ? `${performanceCores} performance + ${efficiencyCores} efficiency`
      : (process.env.HYPERCUBE_CPU_TOPOLOGY ?? 'topology unknown'),
  memoryGiB: (totalmem() / 1024 ** 3).toFixed(0),
  os: `${platform()} ${release()} (${arch()})`,
  bun: Bun.version,
  rustc: process.env.HYPERCUBE_RUSTC ?? 'unknown',
}

const fmt = (value: number) =>
  value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)
const household = rows.find(row => row.candidates === 200 && row.scenarios === 10_000)
const largest = rows.at(-1)
if (largest === undefined) throw new Error('no benchmark cell was measured.')
const gpuThresholdMs = 1000
const gpuWarranted = household !== undefined && household.rustParMs > gpuThresholdMs

const table = [
  '| C | S | cells (C·S·H) | TypeScript ms | Rust ref ms | Rust par ms | TS / par | TS RSS MiB | Rust ref RSS MiB | Rust par RSS MiB | Rust e2e ms (1 run) | Rust load ms |',
  '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...rows.map(
    row =>
      `| ${String(row.candidates)} | ${row.scenarios.toLocaleString('en-US')} | ${row.cells.toExponential(1)} | ${fmt(row.tsMs)} | ${fmt(row.rustRefMs)} | ${fmt(row.rustParMs)} | ${(row.tsMs / row.rustParMs).toFixed(1)}× | ${row.tsRssMiB.toFixed(0)} | ${row.rustRefRssMiB.toFixed(0)} | ${row.rustParRssMiB.toFixed(0)} | ${fmt(row.rustEndToEndMs)} | ${fmt(row.rustParseMs)} |`
  ),
]

const throughput = (row: Row, ms: number) => ((row.cells / ms) * 1000) / 1e6

const markdown = `# Scenario Hypercube — benchmark

> Generated by \`scripts/hypercube/bench.ts\`${quick ? ' (--quick)' : ''} on ${new Date().toISOString().slice(0, 10)}. Status: EXPERIMENTAL.

## Machine

| | |
|---|---|
| CPU | ${machine.cpu}, ${String(machine.logicalCores)} cores (${machine.topology}) |
| Memory | ${machine.memoryGiB} GiB |
| OS | ${machine.os} |
| Bun | ${machine.bun} (JavaScriptCore) |
| Rust | ${machine.rustc}, \`--release\` (lto = thin, codegen-units = 1), Rayon on all cores |

## Workload

N = 40 instruments, H = 3 horizons (1, 3, 10 years), A = 4 accounts (${String(lossOffsetAccounts)} with loss offset), ≈ 12 positions
per candidate (6–18), γ = 3, goal per horizon. Joint returns from the production Gaussian-copula generator
(one-factor correlation), one cube per S shared by every C. Times are the median of ${String(repeat)} runs of the evaluation
alone (input in memory), each engine in its own process. RSS is the peak resident set (getrusage \`ru_maxrss\`) of
that whole process over the ${String(repeat)} runs — Bun runtime included for TypeScript, returns cube included for all.
"Rust e2e" is one CLI invocation: process start, JSON + raw returns-file load, compute, JSON output — the latency a
TypeScript caller would actually see; "Rust load" is the JSON + returns-file part of it.

## Results

${table.join('\n')}

Throughput at the largest cell (C = ${String(largest.candidates)}, S = ${largest.scenarios.toLocaleString('en-US')}): TypeScript
${throughput(largest, largest.tsMs).toFixed(1)} M cells/s, Rust reference ${throughput(largest, largest.rustRefMs).toFixed(1)} M cells/s,
Rust parallel ${throughput(largest, largest.rustParMs).toFixed(1)} M cells/s.

## Rust lane: latency gain vs operating cost

${
  household === undefined
    ? 'The household cell was not measured in this run.'
    : `At the household size the Rust CLI end to end (${fmt(household.rustEndToEndMs)} ms) saves ${fmt(household.tsMs - household.rustEndToEndMs)} ms
over in-process TypeScript (${fmt(household.tsMs)} ms) per decision run. The single-threaded Rust reference is
${(household.tsMs / household.rustRefMs).toFixed(1)}× faster than TypeScript; the rest of the gain is Rayon over ${String(machine.logicalCores)} cores. At the largest
cell (C = ${String(largest.candidates)}, S = ${largest.scenarios.toLocaleString('en-US')}) TypeScript needs ${fmt(largest.tsMs)} ms and Rust parallel ${fmt(largest.rustParMs)} ms.`
}

## Decision: GPU (wgpu/WGSL) backend

Pre-registered rule: build a GPU backend only if the CPU parallel time of the realistic household workload
(C ≈ 200, S ≈ 10 000) exceeds ~${String(gpuThresholdMs)} ms.

${
  household === undefined
    ? 'The household cell was not measured in this run.'
    : `Measured: Rust parallel ${fmt(household.rustParMs)} ms, Rust reference ${fmt(household.rustRefMs)} ms, TypeScript ${fmt(household.tsMs)} ms
for C = 200, S = 10 000. ${
        gpuWarranted
          ? `This exceeds the ${String(gpuThresholdMs)} ms threshold: a wgpu prototype is warranted, behind the same equivalence harness.`
          : `This is ${(gpuThresholdMs / household.rustParMs).toFixed(0)}× below the ${String(gpuThresholdMs)} ms threshold (and TypeScript itself is ${(gpuThresholdMs / household.tsMs).toFixed(1)}× below it): **GPU backend rejected for now (deferred)**. No wgpu code was written. A GPU would also have to keep the per-candidate sequential reduction order (or give up bit-identity), ship f64 support (WGSL has no f64), and pay host↔device transfers of a ${((10_000 * 3 * 40 * 8) / 1024 / 1024).toFixed(1)} MiB cube per decision run — none of which is justified by a sub-second CPU time. Re-open only if a pre-registered workload (e.g. intraday re-scoring, C ≥ 2 000 with S ≥ 100 000 on every run) makes the CPU parallel time exceed the threshold.`
      }`
}
`

writeFileSync(outPath, markdown)
console.log(`\nwrote ${outPath}`)
