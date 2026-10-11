#!/usr/bin/env node
// LadybugDB runner for the graph bake-off: embedded @ladybugdb/core (resolved
// through the existing gitnexus dependency, or LBUG_MODULE). Every phase runs in
// its own child process so that RSS is attributable and kill -9 is real.
//   node scripts/graph-bakeoff/ladybug.mjs run --scale 4 [--buffer-mb 512]
//   bun  scripts/graph-bakeoff/ladybug.mjs check --db <file> --scale 4 --reference <result.json>
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import {
  assertionRows,
  CRASH,
  crashBatches,
  crashRecovery,
  DEFAULT_ROOT,
  dirSize,
  dropNullRows,
  KINDS,
  checkVariant,
  measureQueries,
  mergeCounts,
  normalizeRows,
  parseArgs,
  processMemory,
  QUERY_NAMES,
  readManifest,
  relFile,
  REPO_ROOT,
  round,
  runtimeInfo,
  sameRows,
  summarize,
  workload,
  writeJson,
} from './common.mjs'

const SELF = fileURLToPath(import.meta.url)
const PARAM_KEYS = ['t', 't2', 'country', 'issuer', 'position', 'commodity']

// ---------------------------------------------------------------- client
const ladybugModule = () => {
  const path =
    process.env.LBUG_MODULE ??
    createRequire(
      join(realpathSync(join(REPO_ROOT, 'node_modules', 'gitnexus')), 'package.json')
    ).resolve('@ladybugdb/core')
  return createRequire(import.meta.url)(path)
}
const open = async ({ db, bufferMb = 512, readOnly = false, throwOnWalReplayFailure = true }) => {
  const lbug = ladybugModule()
  const database = new lbug.Database(
    db,
    bufferMb * 2 ** 20,
    true,
    readOnly,
    0,
    true,
    -1,
    throwOnWalReplayFailure
  )
  await database.init()
  const conn = new lbug.Connection(database)
  await conn.init()
  const run = async (statement, params) => {
    let result
    if (params) {
      const prepared = await conn.prepare(statement)
      if (!prepared.isSuccess()) throw new Error(prepared.getErrorMessage())
      result = await conn.execute(prepared, params)
    } else result = await conn.query(statement)
    return (await result.getAll()).map(row => Object.values(row))
  }
  return {
    run,
    conn,
    version: lbug.VERSION,
    close: async () => {
      await conn.close()
      await database.close()
    },
  }
}
const bind = (statement, p) =>
  Object.fromEntries(
    PARAM_KEYS.filter(key => statement.includes(`$${key}`)).map(key => [key, p[key]])
  )

// ---------------------------------------------------------------- dialect
const tf = (v, t = '$t') => `${v}.vf <= ${t} AND ${v}.vt > ${t} AND ${v}.rec <= ${t}`
const TAIL =
  '(cust:Entity)<-[r3:ISSUED_BY]-(:Entity)<-[r4:HOLDS]-(:Entity)<-[:POSITION_IN]-(p:Entity)'
const TAIL_FILTER = `${tf('r1')} AND ${tf('r3')} AND ${tf('r4')}`
// LadybugDB 0.15.3 refuses query parameters inside recursive-pattern filters
// (binder error), so the native forms inline the as-of date and recompile per run.
const q2Recursive = (
  t,
  semantics = ''
) => `MATCH (:Entity {id: $country})<-[r1:OPERATES_IN]-(:Entity)-[e:SUPPLIES*${semantics} 1..2 (r, n | WHERE ${tf('r', t)})]->${TAIL}
WHERE ${TAIL_FILTER}
RETURN p.id AS position, count(*) AS paths ORDER BY position`
const q5Shortest =
  t => `MATCH (:Entity {id: $position})-[e* SHORTEST 1..5 (r, n | WHERE ${tf('r', t)})]->(:Entity {id: $commodity})
RETURN length(e) AS hops`

export const QUERIES = {
  q1: () => `MATCH (p:Entity)-[r1:POSITION_IN]->(:Entity)-[r2:HOLDS]->(:Entity)-[r3:ISSUED_BY]->(:Entity)-[r4:OPERATES_IN]->(c:Entity)
WHERE p.kind = 'position' AND ${tf('r2')} AND ${tf('r3')} AND ${tf('r4')}
RETURN c.id AS country, sum(r1.w * r2.w * r4.w) AS exposure ORDER BY country`,
  q2: p => q2Recursive(String(p.t)),
  q2x: () => `MATCH (:Entity {id: $country})<-[r1:OPERATES_IN]-(:Entity)-[a:SUPPLIES]->${TAIL}
WHERE ${tf('a')} AND ${TAIL_FILTER}
RETURN p.id AS position, count(*) AS paths
UNION ALL
MATCH (:Entity {id: $country})<-[r1:OPERATES_IN]-(:Entity)-[a:SUPPLIES]->(:Entity)-[b:SUPPLIES]->${TAIL}
WHERE ${tf('a')} AND ${tf('b')} AND ${TAIL_FILTER}
RETURN p.id AS position, count(*) AS paths`,
  q3: () => `MATCH (:Entity {id: $issuer})-[r]-(:Entity) WHERE ${tf('r')}
RETURN label(r) AS kind, count(*) AS n ORDER BY kind`,
  q4: () => `MATCH (:Entity)-[r]->(:Entity)
WHERE (r.vf <= $t AND r.vt > $t) <> (r.vf <= $t2 AND r.vt > $t2)
RETURN label(r) AS kind, count(*) AS n ORDER BY kind`,
  q5: p => q5Shortest(String(p.t)),
}
const VARIANTS = {
  q2_params: { family: 'q2', statement: () => q2Recursive('$t') },
  q5_params: { family: 'q5', statement: () => q5Shortest('$t') },
  // TRAIL = no repeated relationship, the path semantics of Neo4j and FalkorDB.
  q2_trail: { family: 'q2', statement: p => q2Recursive(String(p.t), ' TRAIL') },
}
const shape = (family, rows) => {
  const normalized = normalizeRows(rows)
  if (family === 'q2x') return mergeCounts(normalized)
  if (family === 'q5') return dropNullRows(normalized)
  return normalized
}
const execWith = (graph, family, statement, p) =>
  graph.run(statement, bind(statement, p)).then(rows => shape(family, rows))
const execQuery = (graph, name, p) => execWith(graph, name, QUERIES[name](p), p)

// ---------------------------------------------------------------- crash-test projector
const CRASH_SCHEMA = [
  'CREATE NODE TABLE Assertion(aid INT64, vf INT64, vt INT64, rec INT64, w DOUBLE, PRIMARY KEY(aid))',
  'CREATE NODE TABLE ProjectorState(id STRING, watermark INT64, PRIMARY KEY(id))',
  'CREATE REL TABLE SUBJECT(FROM Assertion TO Entity)',
  'CREATE REL TABLE OBJECT(FROM Assertion TO Entity)',
]
// One explicit transaction per batch. In 0.15.3 `MATCH (x {aid: r.aid}) ... MERGE
// (x)-[]->()` and two relationship MERGEs in one statement both raise an internal
// error (`unordered_map::at`): one relationship MERGE per statement, WHERE lookups.
const mergeRel = (type, end) => `UNWIND $rows AS r MATCH (x:Assertion) WHERE x.aid = r.aid
MATCH (e:Entity) WHERE e.id = r.${end} MERGE (x)-[:${type}]->(e) RETURN count(*)`
const APPLY = [
  `UNWIND $rows AS r MERGE (x:Assertion {aid: r.aid})
ON CREATE SET x.vf = r.vf, x.vt = r.vt, x.rec = r.rec, x.w = r.w RETURN count(*)`,
  mergeRel('SUBJECT', 's'),
  mergeRel('OBJECT', 'd'),
]
const WATERMARK = `MERGE (s:ProjectorState {id: 'bench'})
SET s.watermark = CASE WHEN s.watermark IS NULL OR s.watermark < $hi THEN $hi ELSE s.watermark END RETURN s.watermark`
const applyBatch = async (graph, batch) => {
  await graph.run('BEGIN TRANSACTION')
  try {
    for (const statement of APPLY) await graph.run(statement, { rows: batch.rows })
    await graph.run(WATERMARK, { hi: batch.hi })
    await graph.run('COMMIT')
  } catch (error) {
    await graph.run('ROLLBACK').catch(() => {})
    throw error
  }
}
const verifyAssertions = async graph => {
  const [[watermark] = [0]] = await graph.run(
    "MATCH (s:ProjectorState {id: 'bench'}) RETURN s.watermark"
  )
  const [[assertions, distinct, maxAid]] = await graph.run(
    'MATCH (x:Assertion) RETURN count(x), count(DISTINCT x.aid), max(x.aid)'
  )
  const [[subject]] = await graph.run('MATCH (:Assertion)-[r:SUBJECT]->() RETURN count(r)')
  const [[object]] = await graph.run('MATCH (:Assertion)-[r:OBJECT]->() RETURN count(r)')
  return { watermark: watermark ?? 0, assertions, distinct, maxAid: maxAid ?? 0, subject, object }
}
const crashBatchesFor = dataDir =>
  crashBatches(assertionRows(readManifest(dataDir), CRASH.total), CRASH.batchSize)

// ---------------------------------------------------------------- child commands
const emit = value => console.log(JSON.stringify(value))
const dbSize = db => round((dirSize(db) + dirSize(`${db}.wal`)) / 2 ** 20, 1)
const removeDb = db => {
  for (const file of [db, `${db}.wal`, `${db}.shadow`]) rmSync(file, { force: true })
}

const commands = {
  async load(opts) {
    removeDb(opts.db)
    const start = performance.now()
    const graph = await open({ db: opts.db, bufferMb: Number(opts['buffer-mb'] ?? 512) })
    await graph.run('CREATE NODE TABLE Entity(id INT64, kind STRING, PRIMARY KEY(id))')
    for (const kind of KINDS)
      await graph.run(
        `CREATE REL TABLE ${kind}(FROM Entity TO Entity, vf INT64, vt INT64, rec INT64, w DOUBLE)`
      )
    await graph.run(`COPY Entity FROM "${join(opts.data, 'entities.csv')}" (header=true)`)
    const nodesSeconds = (performance.now() - start) / 1000
    for (const kind of KINDS)
      await graph.run(`COPY ${kind} FROM "${relFile(opts.data, kind)}" (header=true)`)
    const seconds = (performance.now() - start) / 1000
    const [[nodes]] = await graph.run('MATCH (n:Entity) RETURN count(n)')
    const [[edges]] = await graph.run('MATCH ()-[r]->() RETURN count(r)')
    await graph.close()
    emit({
      ok: true,
      version: graph.version,
      seconds: round(seconds, 1),
      nodesSeconds: round(nodesSeconds, 1),
      nodes,
      edges,
      edgesPerSec: round(edges / (seconds - nodesSeconds), 0),
      diskMb: dbSize(opts.db),
      ...processMemory(),
    })
  },

  async queries(opts) {
    const params = workload(readManifest(opts.data))
    const graph = await open({
      db: opts.db,
      bufferMb: Number(opts['buffer-mb'] ?? 512),
      readOnly: true,
    })
    graph.conn.setQueryTimeout(Number(opts['timeout-ms'] ?? 120000))
    const afterOpen = processMemory()
    const log = message => console.error(`[ladybug queries] ${message}`)
    const queries = await measureQueries({
      names: QUERY_NAMES,
      exec: (name, p) => execQuery(graph, name, p),
      params,
      rounds: Number(opts.rounds ?? 3),
      budgetMs: Number(opts['budget-ms'] ?? 120000),
      log,
    })
    const steady = processMemory()
    const paramVariants = {}
    for (const [variant, { family, statement }] of Object.entries(VARIANTS)) {
      paramVariants[variant] = await checkVariant({
        params,
        reference: queries[family]?.rows,
        exec: p => execWith(graph, family, statement(p), p),
      })
      log(`variant ${variant}: ${JSON.stringify({ ...paramVariants[variant], rows: undefined })}`)
    }
    await graph.close()
    writeJson(opts.out, {
      queries,
      paramVariants,
      memory: { afterOpen, steady, end: processMemory() },
    })
    emit({ ok: true, out: opts.out })
  },

  async 'cold-one'(opts) {
    const p = workload(readManifest(opts.data))[Number(opts.index)]
    const start = performance.now()
    const graph = await open({
      db: opts.db,
      bufferMb: Number(opts['buffer-mb'] ?? 512),
      readOnly: true,
    })
    graph.conn.setQueryTimeout(Number(opts['timeout-ms'] ?? 120000))
    const openMs = performance.now() - start
    const queries = {}
    for (const name of QUERY_NAMES) {
      const t0 = performance.now()
      try {
        await execQuery(graph, name, p)
        queries[name] = performance.now() - t0
      } catch (error) {
        queries[name] = null
        console.error(`[ladybug cold] ${name}: ${error.message}`)
      }
    }
    await graph.close()
    emit({ ok: true, openMs, queries, ...processMemory() })
  },

  async check(opts) {
    const dataDir = opts.data ?? join(opts.root ?? DEFAULT_ROOT, `data-s${opts.scale ?? 1}`)
    const params = workload(readManifest(dataDir))
    const reference = opts.reference
      ? JSON.parse(readFileSync(opts.reference, 'utf8')).queries
      : null
    const out = { ...runtimeInfo(), ok: true, queries: {} }
    try {
      const graph = await open({
        db: opts.db,
        bufferMb: Number(opts['buffer-mb'] ?? 512),
        readOnly: true,
      })
      out.version = graph.version
      for (const name of QUERY_NAMES) {
        const mismatches = []
        const start = performance.now()
        for (const [index, p] of params.entries()) {
          const rows = await execQuery(graph, name, p)
          if (reference && !sameRows(rows, reference[name]?.rows?.[index])) mismatches.push(index)
        }
        out.queries[name] = { ms: round(performance.now() - start, 1), mismatches }
        if (mismatches.length > 0) out.ok = false
      }
      await graph.close()
    } catch (error) {
      out.ok = false
      out.error = String(error.message ?? error).slice(0, 300)
    }
    emit({ ...out, ...processMemory() })
  },

  // Opens the database and keeps it open until stdin closes (concurrency tests).
  async hold(opts) {
    const graph = await open({ db: opts.db, bufferMb: 128, readOnly: opts.mode === 'ro' })
    const [[count]] = await graph.run('MATCH (n:Entity) RETURN count(n)')
    console.log(`ready ${count}`)
    process.stdin.resume()
    await new Promise(resolve => process.stdin.on('end', resolve))
    await graph.close()
  },
  async probe(opts) {
    try {
      const graph = await open({ db: opts.db, bufferMb: 128, readOnly: opts.mode === 'ro' })
      const [[count]] = await graph.run('MATCH (n:Entity) RETURN count(n)')
      await graph.close()
      emit({ ok: true, count })
    } catch (error) {
      emit({ ok: false, error: String(error.message ?? error).slice(0, 300) })
    }
  },

  async 'crash-setup'(opts) {
    const graph = await open({ db: opts.db, bufferMb: Number(opts['buffer-mb'] ?? 512) })
    for (const statement of CRASH_SCHEMA) await graph.run(statement)
    await graph.close()
    emit({ ok: true })
  },
  // Writes batches and prints `ack <hi> <ms>` after each commit; the parent kills it.
  async 'crash-burst'(opts) {
    const graph = await open({ db: opts.db, bufferMb: Number(opts['buffer-mb'] ?? 512) })
    const start = performance.now()
    for (const batch of crashBatchesFor(opts.data)) {
      await applyBatch(graph, batch)
      console.log(`ack ${batch.hi} ${round(performance.now() - start, 1)}`)
    }
    await graph.close()
    console.log('done')
  },
  async 'crash-apply'(opts) {
    const graph = await open({ db: opts.db, bufferMb: Number(opts['buffer-mb'] ?? 512) })
    for (const batch of crashBatchesFor(opts.data).slice(Number(opts.from ?? 0)))
      await applyBatch(graph, batch)
    await graph.close()
    emit({ ok: true })
  },
  async 'crash-verify'(opts) {
    const start = performance.now()
    try {
      const graph = await open({
        db: opts.db,
        bufferMb: Number(opts['buffer-mb'] ?? 512),
        throwOnWalReplayFailure: !opts['tolerate-wal'],
      })
      const openMs = performance.now() - start
      const state = await verifyAssertions(graph)
      await graph.close()
      emit({ ok: true, openMs: round(openMs, 1), state })
    } catch (error) {
      emit({ ok: false, error: String(error.message ?? error).slice(0, 300) })
    }
  },
}

// ---------------------------------------------------------------- orchestration
// Bun auto-loads `.env` from its working directory: children run from the data
// directory so that no repository environment file is read.
const child = (args, { runtime = process.execPath, timeoutMs = 3600000, cwd = tmpdir() } = {}) => {
  const out = spawnSync(runtime, [SELF, ...args.map(String)], {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 64 * 2 ** 20,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const line = out.stdout?.trim().split('\n').at(-1)
  try {
    return JSON.parse(line)
  } catch {
    return {
      ok: false,
      error: out.error?.message ?? `exit ${out.status} signal ${out.signal}`,
      stdout: line,
    }
  }
}
// Starts a holder process and resolves once it printed `ready`.
const holder = (db, mode) =>
  new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [SELF, 'hold', '--db', db, '--mode', mode], {
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    const lines = createInterface({ input: proc.stdout })
    lines.on('line', line => {
      if (line.startsWith('ready'))
        resolve({ release: () => new Promise(done => proc.on('exit', done).stdin.end()) })
    })
    proc.on('exit', code => reject(new Error(`holder exited with ${code}`)))
  })
const concurrency = async db => {
  const cases = [
    ['writer open (rw), second process opens read-only', 'rw', 'ro'],
    ['reader open (ro), second process opens read-only', 'ro', 'ro'],
    ['reader open (ro), second process opens read-write', 'ro', 'rw'],
    ['writer open (rw), second process opens read-write', 'rw', 'rw'],
  ]
  const out = []
  for (const [label, first, second] of cases) {
    try {
      const held = await holder(db, first)
      const probe = child(['probe', '--db', db, '--mode', second])
      await held.release()
      out.push({
        case: label,
        first,
        second,
        secondOpened: probe.ok,
        ...(probe.ok ? {} : { error: probe.error }),
      })
    } catch (error) {
      out.push({ case: label, first, second, error: String(error.message ?? error) })
    }
  }
  return out
}
// Writer child killed with SIGKILL right after the K-th acknowledged batch.
const killedBurst = (db, dataDir, bufferMb) =>
  new Promise(resolve => {
    const proc = spawn(
      process.execPath,
      [SELF, 'crash-burst', '--db', db, '--data', dataDir, '--buffer-mb', bufferMb],
      {
        stdio: ['ignore', 'pipe', 'inherit'],
      }
    )
    let acked = 0
    let lastAck = 0
    let lastMs = 0
    let killed = null
    createInterface({ input: proc.stdout }).on('line', line => {
      const [kind, hi, ms] = line.split(' ')
      if (kind !== 'ack') return
      acked += 1
      lastAck = Number(hi)
      lastMs = Number(ms)
      if (acked === CRASH.killAfterAcks && !killed)
        killed = { signal: 'SIGKILL', sent: proc.kill('SIGKILL') }
    })
    proc.on('exit', (code, signal) =>
      resolve({
        ackedBatches: acked,
        lastAck,
        killed: killed ? { ...killed, exitSignal: signal, exitCode: code } : null,
        seconds: round(lastMs / 1000, 2),
        assertionsPerSec: lastMs > 0 ? round(lastAck / (lastMs / 1000), 0) : null,
      })
    )
  })

const run = async opts => {
  const scale = Number(opts.scale ?? 1)
  const bufferMb = Number(opts['buffer-mb'] ?? 512)
  const root = opts.root ?? DEFAULT_ROOT
  const dataDir = opts.data ?? join(root, `data-s${scale}`)
  const phases = new Set(
    (opts.phases ?? 'load,queries,bun,cold,concurrency,rebuild,crash').split(',')
  )
  const tag = `ladybug-s${scale}-buf${bufferMb}`
  const dbDir = join(root, 'ladybug', tag)
  mkdirSync(dbDir, { recursive: true })
  const db = join(dbDir, 'graph.lbug')
  const resultPath = opts.out ?? join(root, 'results', `${tag}.json`)
  const manifest = readManifest(dataDir)
  const log = message => console.error(`[${tag}] ${message}`)
  const result = {
    engine: 'ladybug',
    scale,
    bufferMb,
    startedAt: new Date().toISOString(),
    client: runtimeInfo(),
    module: ladybugModule().VERSION,
    dataset: { nodes: manifest.nodes, edges: manifest.edges },
  }
  const save = () => writeJson(resultPath, result)
  const common = ['--data', dataDir, '--buffer-mb', bufferMb]
  let phase = 'start'
  try {
    if (phases.has('load')) {
      phase = 'load'
      result.load = child(['load', '--db', db, ...common])
      log(`load: ${JSON.stringify(result.load)}`)
      if (!result.load.ok) throw new Error(`load failed: ${result.load.error}`)
      save()
    }
    if (phases.has('queries')) {
      phase = 'queries'
      const out = join(dbDir, 'queries.json')
      const status = child([
        'queries',
        '--db',
        db,
        ...common,
        '--out',
        out,
        '--rounds',
        opts.rounds ?? 3,
        '--budget-ms',
        opts['budget-ms'] ?? 120000,
      ])
      if (!status.ok) throw new Error(`queries failed: ${status.error}`)
      const detail = JSON.parse(readFileSync(out, 'utf8'))
      result.queries = detail.queries
      result.paramVariants = detail.paramVariants
      result.processMemory = detail.memory
      save()
    }
    if (phases.has('bun')) {
      phase = 'bun'
      result.bun = child(['check', '--db', db, ...common, '--reference', resultPath], {
        runtime: 'bun',
        cwd: dataDir,
      })
      log(`bun: ${JSON.stringify(result.bun)}`)
      save()
    }
    if (phases.has('cold')) {
      phase = 'cold'
      const runs = Array.from({ length: Number(opts['cold-runs'] ?? 5) }, (_, index) =>
        child(['cold-one', '--db', db, ...common, '--index', index])
      )
      result.cold = {
        openMs: summarize(runs.map(r => r.openMs).filter(Number.isFinite)),
        maxRssMb: Math.max(...runs.map(r => r.maxRssMb ?? 0)),
        queries: Object.fromEntries(
          QUERY_NAMES.map(name => [
            name,
            summarize(runs.map(r => r.queries?.[name]).filter(Number.isFinite)),
          ])
        ),
      }
      log(`cold: ${JSON.stringify(result.cold)}`)
      save()
    }
    if (phases.has('concurrency')) {
      phase = 'concurrency'
      result.concurrency = await concurrency(db)
      log(`concurrency: ${JSON.stringify(result.concurrency)}`)
      save()
    }
    if (phases.has('rebuild')) {
      phase = 'rebuild'
      // Rebuild = a fresh database file written from the source, then swapped in.
      const fresh = join(dbDir, 'rebuild.lbug')
      const start = performance.now()
      const reload = child(['load', '--db', fresh, ...common])
      result.rebuild = {
        method: 'new database file + COPY, then swap',
        reload,
        seconds: round((performance.now() - start) / 1000, 1),
        countsMatch: reload.nodes === manifest.nodes && reload.edges === manifest.edges,
      }
      removeDb(fresh)
      log(`rebuild: ${JSON.stringify(result.rebuild)}`)
      save()
    }
    if (phases.has('crash')) {
      phase = 'crash'
      const crashDb = join(dbDir, 'crash.lbug')
      removeDb(crashDb)
      copyFileSync(db, crashDb)
      if (existsSync(`${db}.wal`)) copyFileSync(`${db}.wal`, `${crashDb}.wal`)
      const setup = child(['crash-setup', '--db', crashDb, '--buffer-mb', bufferMb])
      if (!setup.ok) throw new Error(`crash setup failed: ${setup.error}`)
      const batches = crashBatchesFor(dataDir)
      const burst = await killedBurst(crashDb, dataDir, bufferMb)
      log(`burst: ${JSON.stringify(burst)}`)
      if (!burst.killed) throw new Error('crash burst ended before the kill')
      let reopen = null
      result.crash = await crashRecovery({
        burst,
        batches,
        total: CRASH.total,
        restart: async () => 0,
        verify: async () => {
          let status = child(['crash-verify', '--db', crashDb, '--buffer-mb', bufferMb])
          if (!status.ok) {
            reopen ??= { strictOpenError: status.error }
            status = child([
              'crash-verify',
              '--db',
              crashDb,
              '--buffer-mb',
              bufferMb,
              '--tolerate-wal',
            ])
          }
          reopen ??= { openMs: status.openMs }
          if (!status.ok) throw new Error(`verify failed: ${status.error}`)
          return status.state
        },
        applyFrom: async index => {
          const status = child(['crash-apply', '--db', crashDb, ...common, '--from', index])
          if (!status.ok) throw new Error(`replay failed: ${status.error}`)
        },
      })
      result.crash.reopen = reopen
      result.crash.diskMb = dbSize(crashDb)
      removeDb(crashDb)
      log(`crash: ${JSON.stringify(result.crash)}`)
      save()
    }
    phase = 'done'
  } catch (error) {
    result.failure = { phase, error: String(error.message ?? error).slice(0, 800) }
    log(`FAILED in ${phase}: ${result.failure.error}`)
  } finally {
    result.diskMb = dbSize(db)
    result.finishedAt = new Date().toISOString()
    save()
    log(`result written to ${resultPath}`)
  }
}

const { command, opts } = parseArgs(process.argv.slice(2))
if (command === 'run') await run(opts)
else if (commands[command]) {
  try {
    await commands[command](opts)
  } catch (error) {
    // Child failure (e.g. buffer pool exhausted): reported to the orchestrator.
    emit({ ok: false, error: String(error.message ?? error).slice(0, 500), ...processMemory() })
    process.exitCode = 1
  }
} else {
  console.error('usage: ladybug.mjs run|check|load|queries|... [options] (see README.md)')
  process.exitCode = 1
}
