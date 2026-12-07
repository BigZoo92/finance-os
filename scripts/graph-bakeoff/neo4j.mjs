#!/usr/bin/env node
// Neo4j 5 Community runner for the graph bake-off: HTTP transactional API
// (POST /db/neo4j/tx/commit) through fetch, batched UNWIND loads, Docker-capped.
//   node scripts/graph-bakeoff/neo4j.mjs run --scale 4 --mem 1g [--image neo4j:5-community]
//   bun  scripts/graph-bakeoff/neo4j.mjs check --port <p> --scale 4 --reference <result.json>
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assertionRows,
  BENCH_PREFIX,
  checkVariant,
  cgroupMemory,
  coldProtocol,
  CRASH,
  crashBatches,
  crashBurst,
  crashRecovery,
  containerState,
  csvBatches,
  DEFAULT_ROOT,
  docker,
  dockerAsync,
  dropNullRows,
  edgeRow,
  entityRow,
  hostPort,
  imageInfo,
  KINDS,
  measureQueries,
  mergeCounts,
  normalizeRows,
  parseArgs,
  QUERY_NAMES,
  readManifest,
  relFile,
  removeContainer,
  round,
  runtimeInfo,
  sameRows,
  sleep,
  startContainer,
  steadyMemory,
  workload,
  writeJson,
} from './common.mjs'

const SELF = fileURLToPath(import.meta.url)
const HTTP_PORT = 7474

// ---------------------------------------------------------------- client
export const connectNeo4j = baseUrl => {
  const endpoint = `${baseUrl}/db/neo4j/tx/commit`
  const run = async (statement, parameters = {}, { timeoutMs = 900000 } = {}) => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        statements: [{ statement, parameters, resultDataContents: ['row'] }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok)
      throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
    const body = await response.json()
    if (body.errors?.length > 0)
      throw new Error(`${body.errors[0].code}: ${body.errors[0].message}`)
    return body.results[0].data.map(item => item.row)
  }
  return { run }
}

// ---------------------------------------------------------------- dialect
const tf = (v, t = '$t') => `${v}.vf <= ${t} AND ${v}.vt > ${t} AND ${v}.rec <= ${t}`
const TAIL =
  '(cust:Entity)<-[r3:ISSUED_BY]-(:Entity)<-[r4:HOLDS]-(:Entity)<-[:POSITION_IN]-(p:Entity)'
const TAIL_FILTER = `${tf('r1')} AND ${tf('r3')} AND ${tf('r4')}`
const q2Qpp = t => `MATCH (c:Entity {id: $country})<-[r1:OPERATES_IN]-(s:Entity)
  ((:Entity)-[r:SUPPLIES]->(:Entity) WHERE ${tf('r', t)}){1,2}
  ${TAIL}
WHERE ${TAIL_FILTER}
RETURN p.id AS position, count(*) AS paths ORDER BY position`
const q5Shortest = t => `MATCH path = SHORTEST 1 (:Entity {id: $position})
  (()-[r]->() WHERE ${tf('r', t)}){1,5}
  (:Entity {id: $commodity})
RETURN length(path) AS hops`

export const QUERIES = {
  q1: `MATCH (:Entity {kind: 'position'})-[r1:POSITION_IN]->(:Entity)-[r2:HOLDS]->(:Entity)-[r3:ISSUED_BY]->(:Entity)-[r4:OPERATES_IN]->(c:Entity)
WHERE ${tf('r2')} AND ${tf('r3')} AND ${tf('r4')}
RETURN c.id AS country, sum(r1.w * r2.w * r4.w) AS exposure ORDER BY country`,
  // Quantified path pattern, query parameter inside the repeated temporal filter.
  q2: q2Qpp('$t'),
  // Explicit 1-hop UNION ALL 2-hop walks; partial counts merged client-side.
  q2x: `MATCH (:Entity {id: $country})<-[r1:OPERATES_IN]-(:Entity)-[a:SUPPLIES]->${TAIL}
WHERE ${tf('a')} AND ${TAIL_FILTER}
RETURN p.id AS position, count(*) AS paths
UNION ALL
MATCH (:Entity {id: $country})<-[r1:OPERATES_IN]-(:Entity)-[a:SUPPLIES]->(:Entity)-[b:SUPPLIES]->${TAIL}
WHERE ${tf('a')} AND ${tf('b')} AND ${TAIL_FILTER}
RETURN p.id AS position, count(*) AS paths`,
  q3: `MATCH (:Entity {id: $issuer})-[r]-(:Entity) WHERE ${tf('r')}
RETURN type(r) AS kind, count(*) AS n ORDER BY kind`,
  q4: `MATCH ()-[r]->()
WHERE (r.vf <= $t AND r.vt > $t) <> (r.vf <= $t2 AND r.vt > $t2)
RETURN type(r) AS kind, count(*) AS n ORDER BY kind`,
  q5: q5Shortest('$t'),
}
// Capability variants: literal vs parameter inside variable-length filters, and
// the classic var-length / shortestPath forms with all() predicates.
const VARIANTS = {
  q2_literal: { family: 'q2', statement: p => q2Qpp(String(p.t)) },
  q2_varlength_all: {
    family: 'q2',
    statement:
      () => `MATCH (:Entity {id: $country})<-[r1:OPERATES_IN]-(:Entity)-[e:SUPPLIES*1..2]->${TAIL}
WHERE all(r IN e WHERE ${tf('r')}) AND ${TAIL_FILTER}
RETURN p.id AS position, count(*) AS paths ORDER BY position`,
  },
  // Same answer, planned from the 60 positions: per (position, customer) path
  // multiplicity first, then the supply walk into the already-bound customer.
  q2_anchored: {
    family: 'q2',
    statement:
      () => `MATCH (p:Entity {kind: 'position'})-[:POSITION_IN]->(:Entity)-[r4:HOLDS]->(:Entity)-[r3:ISSUED_BY]->(cust:Entity)
WHERE ${tf('r4')} AND ${tf('r3')}
WITH p, cust, count(*) AS mult
MATCH (:Entity {id: $country})<-[r1:OPERATES_IN]-(:Entity)
  ((:Entity)-[r:SUPPLIES]->(:Entity) WHERE ${tf('r')}){1,2}
  (cust)
WHERE ${tf('r1')}
RETURN p.id AS position, sum(mult) AS paths ORDER BY position`,
  },
  q5_literal: { family: 'q5', statement: p => q5Shortest(String(p.t)) },
  q5_shortestpath_all: {
    family: 'q5',
    statement:
      () => `MATCH path = shortestPath((:Entity {id: $position})-[*1..5]->(:Entity {id: $commodity}))
WHERE all(r IN relationships(path) WHERE ${tf('r')})
RETURN length(path) AS hops`,
  },
}

const shape = (family, rows) => {
  const normalized = normalizeRows(rows)
  if (family === 'q2x') return mergeCounts(normalized)
  if (family === 'q5') return dropNullRows(normalized)
  return normalized
}
export const execQuery = (client, name, p) =>
  client.run(QUERIES[name], p).then(rows => shape(name, rows))

// ---------------------------------------------------------------- load / wipe
const SCHEMA = [
  'CREATE CONSTRAINT entity_id IF NOT EXISTS FOR (n:Entity) REQUIRE n.id IS UNIQUE',
  'CREATE INDEX entity_kind IF NOT EXISTS FOR (n:Entity) ON (n.kind)',
]
const load = async (client, dataDir, { nodeBatch = 20000, edgeBatch = 10000, log } = {}) => {
  const start = performance.now()
  for (const statement of SCHEMA) await client.run(statement)
  await client.run('CALL db.awaitIndexes(600)')
  for await (const rows of csvBatches(join(dataDir, 'entities.csv'), nodeBatch, entityRow))
    await client.run('UNWIND $rows AS r CREATE (:Entity {id: r[0], kind: r[1]})', { rows })
  const nodesSeconds = (performance.now() - start) / 1000
  log?.(`nodes loaded in ${round(nodesSeconds, 1)} s`)
  for (const kind of KINDS) {
    for await (const rows of csvBatches(relFile(dataDir, kind), edgeBatch, edgeRow))
      await client.run(
        `UNWIND $rows AS r MATCH (a:Entity {id: r[0]}) MATCH (b:Entity {id: r[1]})
CREATE (a)-[:${kind} {vf: r[2], vt: r[3], rec: r[4], w: toFloat(r[5])}]->(b)`,
        { rows }
      )
  }
  const seconds = (performance.now() - start) / 1000
  const [[nodes]] = await client.run('MATCH (n:Entity) RETURN count(n)')
  const [[edges]] = await client.run('MATCH ()-[r]->() RETURN count(r)')
  log?.(`loaded ${nodes} nodes / ${edges} edges in ${round(seconds, 1)} s`)
  return {
    seconds: round(seconds, 1),
    nodesSeconds: round(nodesSeconds, 1),
    nodes,
    edges,
    edgesPerSec: round(edges / (seconds - nodesSeconds), 0),
  }
}
// With a 512 MiB heap the transaction memory pool is 358 MiB (70 % of heap).
// Node-batched DETACH DELETE exceeds it at scale 4 (server-side CALL {} IN
// TRANSACTIONS or client-side, even 1,000 nodes per transaction): the first nodes
// are the dense countries/industries. Relationships go first, 10,000 per
// transaction, then nodes; one HTTP request = one transaction.
const WIPE_BATCHES = [
  'MATCH ()-[r]->() WITH r LIMIT 10000 DELETE r RETURN count(*)',
  'MATCH (n) WITH n LIMIT 10000 DELETE n RETURN count(*)',
]
const wipe = async client => {
  for (const statement of WIPE_BATCHES) {
    let deleted = 0
    do {
      ;[[deleted]] = await client.run(statement)
    } while (deleted > 0)
  }
  return 'client-batched DELETE: relationships then nodes, 10,000 per transaction, then reload'
}
// Store files are only written at checkpoints. Community has no db.checkpoint()
// procedure, so the size right after a load can be stale; the size measured after
// the cold phase (clean shutdowns checkpoint) is the reliable one. Transaction logs
// are kept by the default retention policy and reported apart.
const diskUsage = async (name, client) => {
  const checkpointed = await client.run('CALL db.checkpoint()').then(
    () => true,
    () => false
  )
  const out = docker(
    ['exec', name, 'du', '-sk', '/data/databases/neo4j', '/data/transactions/neo4j'],
    {
      allowFail: true,
    }
  )
  if (!out) return null
  const [store, txLogs] = out.split('\n').map(line => round(Number(line.split(/\s+/)[0]) / 1024, 1))
  return { storeMb: store, txLogsMb: txLogs, totalMb: round(store + txLogs, 1), checkpointed }
}

// ---------------------------------------------------------------- crash test
const CRASH_SCHEMA = [
  'CREATE CONSTRAINT assertion_aid IF NOT EXISTS FOR (x:Assertion) REQUIRE x.aid IS UNIQUE',
  'CREATE CONSTRAINT projector_id IF NOT EXISTS FOR (s:ProjectorState) REQUIRE s.id IS UNIQUE',
]
const APPLY = `UNWIND $rows AS r
MERGE (x:Assertion {aid: r.aid})
ON CREATE SET x.vf = r.vf, x.vt = r.vt, x.rec = r.rec, x.w = toFloat(r.w)
WITH x, r
MATCH (a:Entity {id: r.s})
MATCH (b:Entity {id: r.d})
MERGE (x)-[:SUBJECT]->(a)
MERGE (x)-[:OBJECT]->(b)
WITH count(*) AS applied
MERGE (s:ProjectorState {id: 'bench'})
SET s.watermark = CASE WHEN coalesce(s.watermark, 0) < $hi THEN $hi ELSE s.watermark END
RETURN applied`
const verifyAssertions = async client => {
  const [[watermark] = [0]] = await client.run(
    "MATCH (s:ProjectorState {id: 'bench'}) RETURN s.watermark"
  )
  const [[assertions, distinct, maxAid]] = await client.run(
    'MATCH (x:Assertion) RETURN count(x), count(DISTINCT x.aid), max(x.aid)'
  )
  const [[subject]] = await client.run('MATCH (:Assertion)-[r:SUBJECT]->() RETURN count(r)')
  const [[object]] = await client.run('MATCH (:Assertion)-[r:OBJECT]->() RETURN count(r)')
  return { watermark, assertions, distinct, maxAid: maxAid ?? 0, subject, object }
}

// ---------------------------------------------------------------- container
const containerArgs = ({ mem, heap, pagecache, image }) => [
  '--memory',
  mem,
  '--memory-swap',
  mem,
  '-p',
  `127.0.0.1::${HTTP_PORT}`,
  '-e',
  'NEO4J_AUTH=none',
  '-e',
  `NEO4J_server_memory_heap_initial__size=${heap}`,
  '-e',
  `NEO4J_server_memory_heap_max__size=${heap}`,
  '-e',
  `NEO4J_server_memory_pagecache_size=${pagecache}`,
  '-e',
  'NEO4J_db_transaction_timeout=900s',
  image,
]
const waitReady = async (name, timeoutMs = 240000) => {
  const start = performance.now()
  let lastError
  while (performance.now() - start < timeoutMs) {
    const state = containerState(name)
    if (state && !state.running) throw new Error(`container not running: ${JSON.stringify(state)}`)
    try {
      const port = hostPort(name, HTTP_PORT)
      const client = connectNeo4j(`http://127.0.0.1:${port}`)
      await client.run('RETURN 1', {}, { timeoutMs: 5000 })
      return { port, client, seconds: (performance.now() - start) / 1000 }
    } catch (error) {
      lastError = error
      await sleep(500)
    }
  }
  throw new Error(`neo4j not ready after ${timeoutMs} ms: ${lastError?.message}`)
}

const bunCheck = ({ port, scale, dataDir, reference }) => {
  const child = spawnSync(
    'bun',
    [
      SELF,
      'check',
      '--port',
      String(port),
      '--data',
      dataDir,
      '--scale',
      String(scale),
      '--reference',
      reference,
    ],
    { cwd: dataDir, encoding: 'utf8', timeout: 900000 }
  )
  const line = child.stdout?.trim().split('\n').at(-1)
  try {
    return JSON.parse(line)
  } catch {
    return { ok: false, error: (child.stderr || child.error?.message || 'no output').slice(0, 500) }
  }
}

// ---------------------------------------------------------------- commands
const run = async opts => {
  const scale = Number(opts.scale ?? 1)
  const mem = opts.mem ?? '1g'
  const heap = opts.heap ?? '512m'
  const pagecache = opts.pagecache ?? '512m'
  const image = opts.image ?? 'neo4j:5-community'
  const root = opts.root ?? DEFAULT_ROOT
  const dataDir = opts.data ?? join(root, `data-s${scale}`)
  const phases = new Set((opts.phases ?? 'load,params,queries,bun,cold,rebuild,crash').split(','))
  const rounds = Number(opts.rounds ?? 3)
  const budgetMs = Number(opts['budget-ms'] ?? 120000)
  const coldRuns = Number(opts['cold-runs'] ?? 5)
  const name = opts.container ?? `${BENCH_PREFIX}neo4j-s${scale}-${mem}`
  const resultPath = opts.out ?? join(root, 'results', `neo4j-s${scale}-${mem}.json`)
  const manifest = readManifest(dataDir)
  const params = workload(manifest)
  const log = message => console.error(`[neo4j s${scale} ${mem}] ${message}`)
  const result = {
    engine: 'neo4j',
    scale,
    mem,
    heap,
    pagecache,
    startedAt: new Date().toISOString(),
    client: runtimeInfo(),
    image: imageInfo(image),
    dataset: { nodes: manifest.nodes, edges: manifest.edges },
    memorySamples: [],
  }
  const save = () => writeJson(resultPath, result)
  const sample = label => {
    const memory = cgroupMemory(name)
    result.memorySamples.push({ label, ...memory })
    return memory
  }
  let phase = 'start'
  let ctx
  const restart = async () => {
    const start = performance.now()
    docker(['restart', '-t', '120', name])
    ctx = await waitReady(name)
    return (performance.now() - start) / 1000
  }
  const exec = (queryName, p) => execQuery(ctx.client, queryName, p)
  try {
    startContainer(name, containerArgs({ mem, heap, pagecache, image }))
    ctx = await waitReady(name)
    result.startupSeconds = round(ctx.seconds, 1)
    result.version = await ctx.client.run(
      'CALL dbms.components() YIELD name, versions, edition RETURN name, versions, edition'
    )
    log(`ready on port ${ctx.port}: ${JSON.stringify(result.version)}`)

    if (phases.has('load')) {
      phase = 'load'
      result.load = await load(ctx.client, dataDir, { log })
      result.diskAfterLoad = await diskUsage(name, ctx.client)
      sample('after-load')
      save()
    }
    if (phases.has('queries')) {
      phase = 'queries'
      result.queries = await measureQueries({
        names: QUERY_NAMES,
        exec,
        params,
        rounds,
        budgetMs,
        log,
      })
      result.steadyMemory = await steadyMemory(name)
      sample('after-queries')
      save()
    }
    if (phases.has('params')) {
      phase = 'params'
      result.paramVariants = {}
      for (const [variant, { family, statement }] of Object.entries(VARIANTS)) {
        result.paramVariants[variant] = await checkVariant({
          params,
          reference: result.queries?.[family]?.rows,
          exec: p => ctx.client.run(statement(p), p).then(rows => shape(family, rows)),
        })
        log(`variant ${variant}: ${JSON.stringify(result.paramVariants[variant])}`)
      }
      save()
    }
    if (phases.has('bun')) {
      phase = 'bun'
      result.bun = bunCheck({ port: ctx.port, scale, dataDir, reference: resultPath })
      log(`bun check: ${JSON.stringify({ ok: result.bun.ok, runtime: result.bun.runtime })}`)
      save()
    }
    if (phases.has('cold')) {
      phase = 'cold'
      sample('before-cold')
      result.cold = await coldProtocol({
        runs: coldRuns,
        restart,
        names: QUERY_NAMES,
        exec,
        params,
        log,
      })
      log(`cold: ${JSON.stringify(result.cold.queries)}`)
      sample('after-cold')
      result.diskAfterCold = await diskUsage(name, ctx.client)
      save()
    }
    if (phases.has('rebuild')) {
      phase = 'rebuild (wipe)'
      const start = performance.now()
      const method = await wipe(ctx.client)
      const wipeSeconds = (performance.now() - start) / 1000
      phase = 'rebuild (reload)'
      const reload = await load(ctx.client, dataDir, { log })
      result.rebuild = {
        method,
        wipeSeconds: round(wipeSeconds, 1),
        reload,
        seconds: round((performance.now() - start) / 1000, 1),
        countsMatch: reload.nodes === manifest.nodes && reload.edges === manifest.edges,
      }
      result.diskAfterRebuild = await diskUsage(name, ctx.client)
      sample('after-rebuild')
      log(`rebuild: ${JSON.stringify(result.rebuild)}`)
      save()
    }
    if (phases.has('crash')) {
      phase = 'crash'
      for (const statement of CRASH_SCHEMA) await ctx.client.run(statement)
      await ctx.client.run('CALL db.awaitIndexes(600)')
      const rows = assertionRows(manifest, CRASH.total)
      const batches = crashBatches(rows, CRASH.batchSize)
      const apply = batch =>
        ctx.client.run(APPLY, { rows: batch.rows, hi: batch.hi }, { timeoutMs: 60000 })
      const burst = await crashBurst({
        batches,
        apply,
        killAfterAcks: CRASH.killAfterAcks,
        kill: () => dockerAsync(['kill', '--signal', 'KILL', name]),
      })
      log(`burst: ${JSON.stringify(burst)}`)
      if (!burst.killed) throw new Error('crash burst ended before the kill')
      result.crash = await crashRecovery({
        burst,
        batches,
        total: CRASH.total,
        restart: async () => {
          const start = performance.now()
          docker(['start', name])
          ctx = await waitReady(name)
          return (performance.now() - start) / 1000
        },
        verify: () => verifyAssertions(ctx.client),
        applyFrom: async index => {
          for (const batch of batches.slice(index)) await apply(batch)
        },
      })
      log(`crash: ${JSON.stringify(result.crash)}`)
      sample('after-crash')
      save()
    }
    phase = 'done'
  } catch (error) {
    result.failure = {
      phase,
      error: String(error.message ?? error).slice(0, 800),
      state: containerState(name),
    }
    log(`FAILED in ${phase}: ${result.failure.error}`)
  } finally {
    result.finalState = containerState(name)
    result.finalCgroup = cgroupMemory(name)
    result.finishedAt = new Date().toISOString()
    save()
    if (!opts.keep) removeContainer(name)
    log(`result written to ${resultPath}`)
  }
}

// Query-only replay against a running container (used to test the client under Bun).
const check = async opts => {
  const root = opts.root ?? DEFAULT_ROOT
  const dataDir = opts.data ?? join(root, `data-s${opts.scale ?? 1}`)
  const client = connectNeo4j(`http://127.0.0.1:${opts.port}`)
  const params = workload(readManifest(dataDir))
  const reference = opts.reference ? JSON.parse(readFileSync(opts.reference, 'utf8')).queries : null
  const out = { ...runtimeInfo(), ok: true, queries: {} }
  for (const name of QUERY_NAMES) {
    const mismatches = []
    const start = performance.now()
    for (const [index, p] of params.entries()) {
      const rows = await execQuery(client, name, p)
      if (reference && !sameRows(rows, reference[name]?.rows?.[index])) mismatches.push(index)
    }
    out.queries[name] = { ms: round(performance.now() - start, 1), mismatches }
    if (mismatches.length > 0) out.ok = false
  }
  console.log(JSON.stringify(out))
}

const { command, opts } = parseArgs(process.argv.slice(2))
if (command === 'run') await run(opts)
else if (command === 'check') await check(opts)
else if (command === 'rm') removeContainer(opts.container)
else {
  console.error('usage: neo4j.mjs run|check|rm [options] (see README.md)')
  process.exitCode = 1
}
