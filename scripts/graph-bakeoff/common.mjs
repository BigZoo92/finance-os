// Shared helpers for the Finance-OS graph-engine bake-off (see README.md).
// Deterministic data generator, workload, result normalization/fingerprinting,
// latency measurement and Docker helpers restricted to `finance-os-bench-*`.
import { execFile, execFileSync } from 'node:child_process'
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export const SEED = 20261010
export const WORKLOAD_SEED = 42
export const INF = 99999
export const BENCH_PREFIX = 'finance-os-bench-'
export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DEFAULT_ROOT = join(process.env.TMPDIR ?? tmpdir(), 'finance-os-graph-bakeoff')
export const KINDS = [
  'INCORPORATED_IN',
  'OPERATES_IN',
  'IN_INDUSTRY',
  'SUPPLIES',
  'DEPENDS_ON',
  'EXPOSED_TO',
  'ISSUED_BY',
  'HOLDS',
  'POSITION_IN',
  'HOLDS_POSITION',
  'AFFECTS',
  'LOCATED_IN',
  'ABOUT',
  'SOURCED_FROM',
  'SUPPORTS',
  'CONTRADICTS',
]
// Query families: every engine answers the same logical question under these names.
export const QUERY_NAMES = ['q1', 'q2', 'q2x', 'q3', 'q4', 'q5']

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits
export const mb = bytes => round(bytes / 2 ** 20, 1)

export const mulberry32 = seed => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// `--key value` and `--flag` options after a leading command word.
export const parseArgs = argv => {
  const [command, ...rest] = argv
  const opts = {}
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`)
    const next = rest[index + 1]
    if (next === undefined || next.startsWith('--')) opts[arg.slice(2)] = true
    else {
      opts[arg.slice(2)] = next
      index += 1
    }
  }
  return { command, opts }
}

// ---------------------------------------------------------------- generation
// Port of the study generator (02 §10): same seed, same draw order, same CSV
// text, but relationships are written directly into one file per type.
class LineWriter {
  constructor(path, header) {
    this.fd = openSync(path, 'w')
    this.chunks = [header]
    this.size = header.length
  }
  push(line) {
    this.chunks.push(line)
    this.size += line.length + 1
    if (this.size > 1 << 20) this.flush()
  }
  flush() {
    if (this.chunks.length === 0) return
    writeSync(this.fd, `${this.chunks.join('\n')}\n`)
    this.chunks = []
    this.size = 0
  }
  close() {
    this.flush()
    closeSync(this.fd)
  }
}

export const generate = (scale, dir) => {
  mkdirSync(join(dir, 'rels'), { recursive: true })
  const rand = mulberry32(SEED)
  const randInt = (a, b) => a + Math.floor(rand() * (b - a + 1))
  let next = 0
  const ranges = {}
  const alloc = (kind, n) => {
    ranges[kind] = [next, next + n]
    next += n
  }
  alloc('country', 250)
  alloc('industry', 160)
  alloc('commodity', 60)
  alloc('route', 30)
  alloc('issuer', 5000 * scale)
  alloc('instrument', 8000 * scale)
  alloc('account', 6)
  alloc('position', 60)
  alloc('event', 20000 * scale)
  alloc('source', 30000 * scale)
  alloc('claim', 50000 * scale)
  alloc('thesis', 200)
  const pick = kind => randInt(ranges[kind][0], ranges[kind][1] - 1)
  const etfCount = 300 * scale
  const etfStart = ranges.instrument[0]

  const entities = new LineWriter(join(dir, 'entities.csv'), 'id,kind')
  for (const [kind, [a, b]] of Object.entries(ranges)) {
    for (let id = a; id < b; id += 1) entities.push(`${id},${kind}`)
  }
  entities.close()

  const writers = Object.fromEntries(
    KINDS.map(kind => [
      kind,
      new LineWriter(join(dir, 'rels', `${kind}.csv`), 'from,to,vf,vt,rec,w'),
    ])
  )
  const edgesByKind = Object.fromEntries(KINDS.map(kind => [kind, 0]))
  let selfLoops = 0
  const write = (s, d, kind, vf, vt, rec, w) => {
    writers[kind].push(`${s},${d},${vf},${vt},${rec},${w.toFixed(6)}`)
    edgesByKind[kind] += 1
    if (s === d) selfLoops += 1
  }
  // Temporal assertion with optional supersession (a relationship that changes over time).
  const edge = (s, d, kind, w, redirect) => {
    const vf = randInt(0, 6000)
    const late = rand() < 0.05 ? randInt(90, 400) : randInt(0, 30)
    if (rand() < 0.2) {
      const vt = vf + randInt(30, 3000)
      write(s, d, kind, vf, vt, vf + late, w)
      if (rand() < 0.5) {
        const d2 = redirect ? redirect() : d
        write(s, d2, kind, vt, INF, vt + randInt(0, 30), w)
      }
    } else {
      write(s, d, kind, vf, INF, vf + late, w)
    }
  }
  for (let iss = ranges.issuer[0]; iss < ranges.issuer[1]; iss += 1) {
    edge(iss, pick('country'), 'INCORPORATED_IN', 1)
    const k = randInt(2, 6)
    for (let j = 0; j < k; j += 1)
      edge(iss, pick('country'), 'OPERATES_IN', 1 / k, () => pick('country'))
    edge(iss, pick('industry'), 'IN_INDUSTRY', 1)
    const sup = randInt(1, 5)
    for (let j = 0; j < sup; j += 1)
      edge(iss, pick('issuer'), 'SUPPLIES', rand() * 0.3, () => pick('issuer'))
    const dep = randInt(0, 3)
    for (let j = 0; j < dep; j += 1)
      edge(iss, pick('commodity'), 'DEPENDS_ON', rand(), () => pick('commodity'))
    if (rand() < 0.3) edge(iss, pick('route'), 'EXPOSED_TO', rand())
  }
  for (let ins = ranges.instrument[0]; ins < ranges.instrument[1]; ins += 1) {
    edge(ins, pick('issuer'), 'ISSUED_BY', 1)
  }
  for (let etf = etfStart; etf < etfStart + etfCount; etf += 1) {
    const weights = Array.from({ length: 300 }, () => rand() ** 2)
    const total = weights.reduce((a, b) => a + b, 0)
    for (const w of weights) {
      const held = randInt(etfStart + etfCount, ranges.instrument[1] - 1)
      edge(etf, held, 'HOLDS', w / total)
    }
  }
  for (let p = ranges.position[0]; p < ranges.position[1]; p += 1) {
    write(p, etfStart + randInt(0, etfCount - 1), 'POSITION_IN', 0, INF, 0, randInt(1000, 20000))
    write(ranges.account[0] + (p % 6), p, 'HOLDS_POSITION', 0, INF, 0, 1)
  }
  for (let ev = ranges.event[0]; ev < ranges.event[1]; ev += 1) {
    const r = rand()
    const target = r < 0.4 ? pick('country') : r < 0.8 ? pick('issuer') : pick('commodity')
    edge(ev, target, 'AFFECTS', rand())
    edge(ev, pick('country'), 'LOCATED_IN', 1)
  }
  for (let cl = ranges.claim[0]; cl < ranges.claim[1]; cl += 1) {
    edge(cl, pick('event'), 'ABOUT', 1)
    edge(cl, pick('source'), 'SOURCED_FROM', 1)
    if (rand() < 0.1) edge(cl, pick('thesis'), rand() < 0.7 ? 'SUPPORTS' : 'CONTRADICTS', rand())
  }
  for (const writer of Object.values(writers)) writer.close()
  const edges = Object.values(edgesByKind).reduce((a, b) => a + b, 0)
  const manifest = {
    scale,
    seed: SEED,
    nodes: next,
    edges,
    edgesByKind,
    selfLoops,
    ranges,
    etfStart,
    etfCount,
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  return manifest
}

export const readManifest = dataDir =>
  JSON.parse(readFileSync(join(dataDir, 'manifest.json'), 'utf8'))
export const relFile = (dataDir, kind) => join(dataDir, 'rels', `${kind}.csv`)

// Streams a CSV (header skipped) as batches of mapped rows.
export async function* csvBatches(path, size, mapRow) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
  let batch = []
  let header = true
  for await (const line of lines) {
    if (header) {
      header = false
      continue
    }
    if (!line) continue
    batch.push(mapRow(line.split(',')))
    if (batch.length >= size) {
      yield batch
      batch = []
    }
  }
  if (batch.length > 0) yield batch
}
export const entityRow = ([id, kind]) => [Number(id), kind]
export const edgeRow = cols => cols.map(Number)

// ---------------------------------------------------------------- workload
export const workload = manifest => {
  const rand = mulberry32(WORKLOAD_SEED)
  const pickIn = ([a, b]) => a + Math.floor(rand() * (b - a))
  return Array.from({ length: 20 }, () => ({
    t: 3000 + Math.floor(rand() * 5000),
    t2: 3000 + Math.floor(rand() * 5000),
    country: pickIn(manifest.ranges.country),
    issuer: pickIn(manifest.ranges.issuer),
    position: pickIn(manifest.ranges.position),
    commodity: pickIn(manifest.ranges.commodity),
  }))
}

// Assertions written by the crash-test projector: aid 1..n, deterministic.
export const assertionRows = (manifest, count) => {
  const rand = mulberry32(7)
  const [i0, i1] = manifest.ranges.issuer
  const [c0, c1] = manifest.ranges.country
  return Array.from({ length: count }, (_, index) => {
    const vf = Math.floor(rand() * 6000)
    return {
      aid: index + 1,
      s: i0 + Math.floor(rand() * (i1 - i0)),
      d: c0 + Math.floor(rand() * (c1 - c0)),
      vf,
      vt: rand() < 0.2 ? vf + 30 + Math.floor(rand() * 3000) : INF,
      rec: vf + Math.floor(rand() * 30),
      w: round(rand(), 6),
    }
  })
}

// ---------------------------------------------------------------- results
const numericString = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/
export const normalizeValue = value => {
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string' && numericString.test(value)) return Number(value)
  return value ?? null
}
export const normalizeRows = rows => rows.map(row => row.map(normalizeValue))

// Q2x is a UNION ALL of the 1-hop and 2-hop walks: sum partial counts per position.
export const mergeCounts = rows => {
  const totals = new Map()
  for (const [key, count] of rows) totals.set(key, (totals.get(key) ?? 0) + count)
  return [...totals.entries()].sort((a, b) => a[0] - b[0])
}
// Shortest path: "no path" is an empty result whatever the engine returns.
export const dropNullRows = rows => rows.filter(row => row.every(value => value !== null))

const stringHash = text => {
  let h = 7
  for (const ch of text) h = (h * 33 + ch.charCodeAt(0)) % 1e9
  return h
}
// Summary hash, same arithmetic as the study harness (floats rounded to 1e-4).
export const fingerprint = rows => {
  let h = 0
  for (const row of rows)
    for (const value of row) {
      const n = Number(value)
      const x = Number.isFinite(n) ? Math.round(n * 1e4) : stringHash(String(value))
      h = (h * 31 + x) % 1e9
    }
  return `${rows.length}:${h}`
}
export const combineFingerprints = fingerprints => {
  let rows = 0
  let h = 7
  for (const fp of fingerprints) {
    rows += Number(fp.split(':')[0])
    for (const ch of fp) h = (h * 33 + ch.charCodeAt(0)) % 1e9
  }
  return `${fingerprints.length}x${rows}:${h}`
}
// Authoritative equality: exact for integers and strings, 1e-9 relative for floats.
export const sameRows = (a, b) => {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].length !== b[i].length) return false
    for (let j = 0; j < a[i].length; j += 1) {
      const x = a[i][j]
      const y = b[i][j]
      if (typeof x === 'number' && typeof y === 'number') {
        if (Math.abs(x - y) > 1e-9 * Math.max(1, Math.abs(x), Math.abs(y))) return false
      } else if (x !== y) return false
    }
  }
  return true
}
export const firstDifference = (a, b) => {
  if (!a || !b) return 'missing result'
  if (a.length !== b.length) return `row count ${a.length} vs ${b.length}`
  for (let i = 0; i < a.length; i += 1)
    if (!sameRows([a[i]], [b[i]]))
      return `row ${i}: ${JSON.stringify(a[i])} vs ${JSON.stringify(b[i])}`
  return null
}

// ---------------------------------------------------------------- measurement
export const percentile = (values, p) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]
}
export const summarize = values =>
  values.length === 0
    ? { n: 0 }
    : {
        n: values.length,
        p50: round(percentile(values, 50), 2),
        p95: round(percentile(values, 95), 2),
        max: round(Math.max(...values), 2),
      }

const errorText = error => String(error?.message ?? error).slice(0, 600)

// Warm protocol: one first pass over the 20 parameter sets (results kept for
// fingerprinting), then `rounds` measured passes over the same sets. Each stage
// stops once it has spent `budgetMs`; the query is then flagged `truncated`.
export const measureQueries = async ({
  names,
  exec,
  params,
  rounds = 3,
  budgetMs = 120000,
  log,
}) => {
  const results = {}
  for (const name of names) {
    const firstPassMs = []
    const warmMs = []
    const rows = []
    let truncated = false
    let error
    try {
      let spent = 0
      for (const p of params) {
        const start = performance.now()
        const result = await exec(name, p)
        const ms = performance.now() - start
        spent += ms
        firstPassMs.push(ms)
        rows.push(result)
        if (spent > budgetMs) {
          truncated = rows.length < params.length
          break
        }
      }
      spent = 0
      warm: for (let round_ = 0; round_ < rounds; round_ += 1) {
        for (const p of params.slice(0, rows.length)) {
          const start = performance.now()
          await exec(name, p)
          const ms = performance.now() - start
          spent += ms
          warmMs.push(ms)
          if (spent > budgetMs) {
            truncated = true
            break warm
          }
        }
      }
    } catch (caught) {
      error = errorText(caught)
    }
    const fingerprints = rows.map(fingerprint)
    results[name] = {
      firstPass: summarize(firstPassMs),
      warm: summarize(warmMs),
      fingerprint: combineFingerprints(fingerprints),
      fingerprints,
      rows,
      ...(truncated ? { truncated: true } : {}),
      ...(error ? { error } : {}),
    }
    log?.(
      `${name}: first p50 ${results[name].firstPass.p50 ?? '-'} ms, warm p50 ${results[name].warm.p50 ?? '-'} / p95 ${results[name].warm.p95 ?? '-'} ms${truncated ? ' (truncated)' : ''}${error ? ` ERROR ${error}` : ''}`
    )
  }
  return results
}

// Runs a variant over the parameter sets (until `budgetMs` is spent) and compares
// it with a reference result.
export const checkVariant = async ({ exec, params, reference, budgetMs = 120000 }) => {
  const times = []
  const rows = []
  try {
    for (const p of params) {
      const start = performance.now()
      rows.push(await exec(p))
      times.push(performance.now() - start)
      if (times.reduce((a, b) => a + b, 0) > budgetMs) break
    }
  } catch (caught) {
    return { accepted: false, error: errorText(caught) }
  }
  const mismatches = reference
    ? rows.flatMap((r, index) =>
        reference[index] === undefined || sameRows(r, reference[index]) ? [] : [index]
      )
    : []
  return {
    compared: reference ? rows.filter((_, index) => reference[index] !== undefined).length : 0,
    accepted: true,
    identicalToReference: reference ? mismatches.length === 0 : null,
    ...(mismatches.length > 0
      ? {
          mismatches,
          firstDifference: firstDifference(rows[mismatches[0]], reference[mismatches[0]]),
        }
      : {}),
    latency: summarize(times),
    rows,
  }
}

// Cold protocol: `runs` restarts; after each one every query runs once with
// parameter set i (first execution after a restart, plan and data caches empty).
export const coldProtocol = async ({ runs, restart, names, exec, params, log }) => {
  const samples = Object.fromEntries(names.map(name => [name, []]))
  const restarts = []
  for (let i = 0; i < runs; i += 1) {
    restarts.push(round(await restart(), 2))
    for (const name of names) {
      const start = performance.now()
      try {
        await exec(name, params[i])
        samples[name].push(performance.now() - start)
      } catch (caught) {
        samples[name].push(null)
        log?.(`cold ${name} #${i}: ${errorText(caught)}`)
      }
    }
  }
  return {
    restartSeconds: restarts,
    queries: Object.fromEntries(
      names.map(name => [name, summarize(samples[name].filter(v => v !== null))])
    ),
  }
}

// ---------------------------------------------------------------- crash test
export const CRASH = { total: 20000, batchSize: 500, killAfterAcks: 10 }
export const crashBatches = (rows, size) => {
  const batches = []
  for (let i = 0; i < rows.length; i += size) {
    const slice = rows.slice(i, i + size)
    batches.push({ lo: slice[0].aid, hi: slice.at(-1).aid, rows: slice })
  }
  return batches
}
// Sequential single-writer burst; `kill` fires (unawaited) once `killAfterAcks`
// batches are acknowledged, so it lands while later batches are in flight.
export const crashBurst = async ({ batches, apply, kill, killAfterAcks }) => {
  let acked = 0
  let lastAck = 0
  let killPromise = null
  let failure = null
  const start = performance.now()
  for (const batch of batches) {
    if (killPromise === null && acked >= killAfterAcks) killPromise = kill()
    try {
      await apply(batch)
      acked += 1
      lastAck = batch.hi
    } catch (caught) {
      failure = { batchLo: batch.lo, error: errorText(caught).slice(0, 200) }
      break
    }
  }
  const seconds = (performance.now() - start) / 1000
  const killResult = killPromise ? await killPromise : null
  return {
    ackedBatches: acked,
    lastAck,
    failure,
    killed: killResult,
    seconds: round(seconds, 2),
    assertionsPerSec: round(lastAck / seconds, 0),
  }
}
export const consistentState = state =>
  state !== null &&
  state.assertions === state.watermark &&
  state.distinct === state.assertions &&
  state.subject === state.assertions &&
  state.object === state.assertions &&
  (state.assertions === 0 || state.maxAid === state.watermark)
// Restart, verify, resume from the stored watermark (2-batch overlap), then a
// full replay: idempotent MERGE must leave exactly `total` assertions.
// `applyFrom(index)` replays batches[index..] in order.
export const crashRecovery = async ({ burst, batches, total, restart, verify, applyFrom }) => {
  const restartSeconds = await restart()
  const afterRestart = await verify()
  const watermark = afterRestart?.watermark ?? 0
  const pending = batches.findIndex(b => b.hi > watermark)
  const resumeFrom = Math.max(0, (pending < 0 ? batches.length : pending) - 2)
  const resumeStart = performance.now()
  await applyFrom(resumeFrom)
  const resumeSeconds = (performance.now() - resumeStart) / 1000
  const afterResume = await verify()
  await applyFrom(0)
  const afterFullReplay = await verify()
  return {
    burst,
    restartSeconds: round(restartSeconds, 2),
    afterRestart,
    consistentAfterRestart: consistentState(afterRestart),
    ackedWritesDurable: watermark >= burst.lastAck,
    lostAckedAssertions: Math.max(0, burst.lastAck - watermark),
    resumedFromBatch: resumeFrom,
    resumeSeconds: round(resumeSeconds, 2),
    afterResume,
    afterFullReplay,
    noLoss: afterResume?.assertions === total && afterFullReplay?.assertions === total,
    noDuplicate:
      consistentState(afterResume) &&
      consistentState(afterFullReplay) &&
      afterFullReplay.distinct === total,
  }
}

// ---------------------------------------------------------------- files
export const dirSize = path => {
  if (!existsSync(path)) return 0
  const stats = statSync(path)
  if (stats.isFile()) return stats.size
  return readdirSync(path).reduce((sum, file) => sum + dirSize(join(path, file)), 0)
}
export const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}
// Node reports maxRSS in KiB; Bun (1.3) reports it in bytes.
export const processMemory = () => ({
  rssMb: mb(process.memoryUsage().rss),
  maxRssMb: process.versions.bun
    ? mb(process.resourceUsage().maxRSS)
    : round(process.resourceUsage().maxRSS / 1024, 1),
})
export const runtimeInfo = () => ({
  runtime: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
  platform: `${process.platform}/${process.arch}`,
})

// ---------------------------------------------------------------- docker
export const assertBenchName = name => {
  if (!name.startsWith(BENCH_PREFIX))
    throw new Error(
      `Refusing to touch container "${name}": only ${BENCH_PREFIX}* containers are managed`
    )
}
export const docker = (args, { allowFail = false, timeout = 900000 } = {}) => {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    }).trim()
  } catch (error) {
    if (allowFail) return null
    throw new Error(
      `docker ${args.slice(0, 3).join(' ')}: ${String(error.stderr ?? error.message).trim()}`,
      {
        cause: error,
      }
    )
  }
}
export const dockerAsync = args =>
  new Promise(resolve => {
    execFile('docker', args, { encoding: 'utf8' }, (error, stdout, stderr) =>
      resolve({ ok: !error, stdout: stdout.trim(), stderr: stderr.trim() })
    )
  })
export const removeContainer = name => {
  assertBenchName(name)
  docker(['rm', '-f', '-v', name], { allowFail: true })
}
export const startContainer = (name, args) => {
  assertBenchName(name)
  removeContainer(name)
  return docker(['run', '-d', '--name', name, ...args])
}
export const hostPort = (name, port) => {
  const lines = docker(['port', name, `${port}/tcp`]).split('\n')
  const line = lines.find(l => l.startsWith('127.0.0.1:')) ?? lines[0]
  return Number(line.split(':').pop())
}
export const containerState = name => {
  const raw = docker(['inspect', '--format', '{{json .State}}', name], { allowFail: true })
  if (!raw) return null
  const s = JSON.parse(raw)
  return {
    status: s.Status,
    running: s.Running,
    oomKilled: s.OOMKilled,
    exitCode: s.ExitCode,
    error: s.Error,
  }
}
export const imageInfo = image => {
  const raw = docker(['image', 'inspect', '--format', '{{json .}}', image], { allowFail: true })
  if (!raw) return { image }
  const info = JSON.parse(raw)
  return { image, id: info.Id, repoDigests: info.RepoDigests, created: info.Created }
}
// cgroup v2 counters of the container: memory.current/peak and anon/file split.
export const cgroupMemory = name => {
  const raw = docker(
    [
      'exec',
      name,
      'sh',
      '-c',
      'cat /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.peak; cat /sys/fs/cgroup/memory.stat; echo ---; cat /sys/fs/cgroup/memory.events',
    ],
    { allowFail: true, timeout: 30000 }
  )
  if (!raw) return null
  const [head, events] = raw.split('---')
  const lines = head.trim().split('\n')
  const stat = Object.fromEntries(
    lines
      .slice(2)
      .map(line => line.split(' '))
      .map(([k, v]) => [k, Number(v)])
  )
  const ev = Object.fromEntries(
    events
      .trim()
      .split('\n')
      .map(line => line.split(' '))
      .map(([k, v]) => [k, Number(v)])
  )
  return {
    currentMb: mb(Number(lines[0])),
    peakMb: mb(Number(lines[1])),
    anonMb: mb(stat.anon ?? 0),
    fileMb: mb(stat.file ?? 0),
    oomKill: ev.oom_kill ?? 0,
    maxEvents: ev.max ?? 0,
  }
}
// What `docker stats` shows (usage excludes inactive file cache).
export const dockerStats = name => {
  const raw = docker(['stats', '--no-stream', '--format', '{{json .}}', name], {
    allowFail: true,
    timeout: 30000,
  })
  if (!raw) return null
  const s = JSON.parse(raw)
  return { memUsage: s.MemUsage, memPerc: s.MemPerc, cpu: s.CPUPerc }
}
export const parseDockerMem = text => {
  const match = /^([\d.]+)\s*([KMG]i?B)/.exec(text ?? '')
  if (!match) return null
  const unit = { KiB: 1 / 1024, KB: 1 / 1024, MiB: 1, MB: 1, GiB: 1024, GB: 1024 }[match[2]]
  return round(Number(match[1]) * unit, 1)
}
// Samples memory a few times after an idle pause and keeps the median usage.
export const steadyMemory = async (name, { idleMs = 5000, samples = 3 } = {}) => {
  await sleep(idleMs)
  const stats = []
  for (let i = 0; i < samples; i += 1) {
    stats.push(dockerStats(name))
    await sleep(1000)
  }
  const usages = stats.map(s => parseDockerMem(s?.memUsage)).filter(v => v !== null)
  return {
    dockerStatsMb: percentile(usages, 50),
    dockerStats: stats.at(-1),
    cgroup: cgroupMemory(name),
  }
}
