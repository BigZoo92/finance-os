#!/usr/bin/env node
// FalkorDB runner for the graph bake-off: GRAPH.QUERY over the Redis protocol
// (minimal RESP client in resp.mjs), batched UNWIND loads, Docker-capped.
//   node scripts/graph-bakeoff/falkordb.mjs run --scale 4 --mem 1g [--aof]
//   bun  scripts/graph-bakeoff/falkordb.mjs check --port <p> --scale 4 --reference <result.json> [--client node-redis]
import { spawnSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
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
  REPO_ROOT,
  round,
  runtimeInfo,
  sameRows,
  sleep,
  startContainer,
  steadyMemory,
  workload,
  writeJson,
} from './common.mjs'
import { RespClient } from './resp.mjs'

const SELF = fileURLToPath(import.meta.url)
const REDIS_PORT = 6379
const GRAPH = 'bench'
// The image defaults to `TIMEOUT 1000 RESULTSET_SIZE 10000` (1 s read timeout,
// truncated result sets): lifted so that latency is measured, not the guard.
const FALKORDB_ARGS = 'MAX_QUEUED_QUERIES 25 TIMEOUT_DEFAULT 300000 RESULTSET_SIZE -1'

// ---------------------------------------------------------------- client
// Parameters travel as a `CYPHER k=v ...` prefix of Cypher literals.
export const cypherLiteral = value => {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'string') return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
  if (Array.isArray(value)) return `[${value.map(cypherLiteral).join(',')}]`
  return `{${Object.entries(value)
    .map(([k, v]) => `${k}:${cypherLiteral(v)}`)
    .join(',')}}`
}
const withParams = (query, params) => {
  const entries = Object.entries(params ?? {})
  if (entries.length === 0) return query
  return `CYPHER ${entries.map(([k, v]) => `${k}=${cypherLiteral(v)}`).join(' ')} ${query}`
}
// FalkorDB replies [header, rows, stats] for queries with a RETURN, [stats] otherwise.
const rowsOf = reply => (reply.length === 3 ? reply[1] : [])

export const connectFalkor = async (port, { client = 'resp' } = {}) => {
  if (client === 'node-redis') {
    // The workspace's existing Redis client (packages/redis), to test it under Bun.
    const requireRedis = createRequire(
      join(realpathSync(join(REPO_ROOT, 'packages', 'redis')), 'package.json')
    )
    const { createClient } = requireRedis('redis')
    const redis = createClient({ url: `redis://127.0.0.1:${port}` })
    await redis.connect()
    return {
      send: args => redis.sendCommand(args.map(String)),
      query: async (query, params) =>
        rowsOf(await redis.sendCommand(['GRAPH.QUERY', GRAPH, withParams(query, params)])),
      close: () => redis.quit(),
    }
  }
  const resp = await RespClient.connect(port)
  return {
    send: args => resp.send(args),
    query: async (query, params) =>
      rowsOf(await resp.send(['GRAPH.QUERY', GRAPH, withParams(query, params)])),
    close: () => resp.close(),
  }
}

// ---------------------------------------------------------------- dialect
const tf = (v, t = '$t') => `${v}.vf <= ${t} AND ${v}.vt > ${t} AND ${v}.rec <= ${t}`
const TAIL =
  '(cust:Entity)<-[r3:ISSUED_BY]-(:Entity)<-[r4:HOLDS]-(:Entity)<-[:POSITION_IN]-(p:Entity)'
const TAIL_FILTER = `${tf('r1')} AND ${tf('r3')} AND ${tf('r4')}`
const q2VarLength = t => `MATCH (:Entity {id: $country})<-[r1:OPERATES_IN]-(s:Entity)
MATCH path = (s)-[:SUPPLIES*1..2]->(cust:Entity)
WHERE all(r IN relationships(path) WHERE ${tf('r', t)}) AND ${tf('r1')}
MATCH ${TAIL}
WHERE ${tf('r3')} AND ${tf('r4')}
RETURN p.id AS position, count(*) AS paths ORDER BY position`
// shortestPath() takes no edge predicate in FalkorDB: enumerate filtered paths, keep the minimum.
const q5Paths = t => `MATCH path = (:Entity {id: $position})-[*1..5]->(:Entity {id: $commodity})
WHERE all(r IN relationships(path) WHERE ${tf('r', t)})
RETURN min(length(path)) AS hops`

export const QUERIES = {
  q1: `MATCH (:Entity {kind: 'position'})-[r1:POSITION_IN]->(:Entity)-[r2:HOLDS]->(:Entity)-[r3:ISSUED_BY]->(:Entity)-[r4:OPERATES_IN]->(c:Entity)
WHERE ${tf('r2')} AND ${tf('r3')} AND ${tf('r4')}
RETURN c.id AS country, sum(r1.w * r2.w * r4.w) AS exposure ORDER BY country`,
  q2: q2VarLength('$t'),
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
  q5: q5Paths('$t'),
}
const VARIANTS = {
  q2_literal: { family: 'q2', statement: p => q2VarLength(String(p.t)) },
  q5_literal: { family: 'q5', statement: p => q5Paths(String(p.t)) },
}
const shape = (family, rows) => {
  const normalized = normalizeRows(rows)
  if (family === 'q2x') return mergeCounts(normalized)
  if (family === 'q5') return dropNullRows(normalized)
  return normalized
}
export const execQuery = (client, name, p) =>
  client.query(QUERIES[name], p).then(rows => shape(name, rows))

// ---------------------------------------------------------------- load / wipe
const SCHEMA = ['CREATE INDEX FOR (n:Entity) ON (n.id)', 'CREATE INDEX FOR (n:Entity) ON (n.kind)']
// CSV fields are already valid Cypher literals: rows are spliced as text.
const rowsLiteral = (rows, quoteLast) =>
  `[${rows.map(cols => `[${quoteLast ? `${cols[0]},'${cols[1]}'` : cols.join(',')}]`).join(',')}]`
const load = async (client, dataDir, { nodeBatch = 20000, edgeBatch = 10000, log } = {}) => {
  const start = performance.now()
  for (const statement of SCHEMA) await client.query(statement)
  for await (const rows of csvBatches(join(dataDir, 'entities.csv'), nodeBatch, cols => cols))
    await client.query(
      `CYPHER rows=${rowsLiteral(rows, true)} UNWIND $rows AS r CREATE (:Entity {id: r[0], kind: r[1]})`
    )
  const nodesSeconds = (performance.now() - start) / 1000
  log?.(`nodes loaded in ${round(nodesSeconds, 1)} s`)
  for (const kind of KINDS) {
    for await (const rows of csvBatches(relFile(dataDir, kind), edgeBatch, cols => cols))
      await client.query(
        `CYPHER rows=${rowsLiteral(rows, false)} UNWIND $rows AS r MATCH (a:Entity {id: r[0]}) MATCH (b:Entity {id: r[1]})
CREATE (a)-[:${kind} {vf: r[2], vt: r[3], rec: r[4], w: toFloat(r[5])}]->(b)`
      )
  }
  const seconds = (performance.now() - start) / 1000
  const [[nodes]] = await client.query('MATCH (n:Entity) RETURN count(n)')
  const [[edges]] = await client.query('MATCH ()-[r]->() RETURN count(r)')
  log?.(`loaded ${nodes} nodes / ${edges} edges in ${round(seconds, 1)} s`)
  return {
    seconds: round(seconds, 1),
    nodesSeconds: round(nodesSeconds, 1),
    nodes,
    edges,
    edgesPerSec: round(edges / (seconds - nodesSeconds), 0),
  }
}
const pairs = list => {
  const out = {}
  for (let i = 0; i + 1 < list.length; i += 2)
    out[list[i]] = Array.isArray(list[i + 1]) ? pairs(list[i + 1]) : list[i + 1]
  return out
}
const info = async (client, section) =>
  Object.fromEntries(
    String(await client.send(['INFO', section]))
      .split('\r\n')
      .filter(line => line.includes(':'))
      .map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)])
  )
const engineMemory = async client => {
  const memory = await info(client, 'memory')
  let graph = null
  try {
    graph = pairs(await client.send(['GRAPH.MEMORY', 'USAGE', GRAPH]))
  } catch (error) {
    graph = { error: error.message }
  }
  return {
    usedMemoryMb: round(Number(memory.used_memory) / 2 ** 20, 1),
    usedMemoryRssMb: round(Number(memory.used_memory_rss) / 2 ** 20, 1),
    usedMemoryPeakMb: round(Number(memory.used_memory_peak) / 2 ** 20, 1),
    graphMemoryUsage: graph,
  }
}
// SAVE, then the on-disk footprint (RDB + AOF directory if enabled).
const diskUsage = async (client, name) => {
  const start = performance.now()
  await client.send(['SAVE'])
  const saveSeconds = round((performance.now() - start) / 1000, 1)
  const out = docker(
    ['exec', name, 'sh', '-c', 'du -sk /var/lib/falkordb/data; ls -l /var/lib/falkordb/data'],
    {
      allowFail: true,
    }
  )
  return {
    saveSeconds,
    totalMb: out ? round(Number(out.split(/\s+/)[0]) / 1024, 1) : null,
    listing: out?.split('\n').slice(1),
  }
}

// ---------------------------------------------------------------- crash test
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
const crashSchema = async client => {
  await client.query('CREATE INDEX FOR (x:Assertion) ON (x.aid)')
  await client.query('CREATE INDEX FOR (s:ProjectorState) ON (s.id)')
  for (const [label, prop] of [
    ['Assertion', 'aid'],
    ['ProjectorState', 'id'],
  ]) {
    // Unique constraints are created asynchronously; wait until OPERATIONAL.
    await client.send([
      'GRAPH.CONSTRAINT',
      'CREATE',
      GRAPH,
      'UNIQUE',
      'NODE',
      label,
      'PROPERTIES',
      '1',
      prop,
    ])
  }
  for (let i = 0; i < 100; i += 1) {
    const rows = await client.query('CALL db.constraints() YIELD status RETURN status')
    if (rows.every(([status]) => status === 'OPERATIONAL')) return rows.length
    await sleep(200)
  }
  throw new Error('constraints not operational')
}
const verifyAssertions = async client => {
  const [[watermark] = [0]] = await client.query(
    "MATCH (s:ProjectorState {id: 'bench'}) RETURN s.watermark"
  )
  const [[assertions, distinct, maxAid]] = await client.query(
    'MATCH (x:Assertion) RETURN count(x), count(DISTINCT x.aid), max(x.aid)'
  )
  const [[subject]] = await client.query('MATCH (:Assertion)-[r:SUBJECT]->() RETURN count(r)')
  const [[object]] = await client.query('MATCH (:Assertion)-[r:OBJECT]->() RETURN count(r)')
  return { watermark: watermark ?? 0, assertions, distinct, maxAid: maxAid ?? 0, subject, object }
}

// ---------------------------------------------------------------- container
const containerArgs = ({ mem, image, aof }) => [
  '--memory',
  mem,
  '--memory-swap',
  mem,
  '-p',
  `127.0.0.1::${REDIS_PORT}`,
  '-e',
  'BROWSER=0',
  '-e',
  `FALKORDB_ARGS=${FALKORDB_ARGS}`,
  ...(aof ? ['-e', 'REDIS_ARGS=--appendonly yes --appendfsync everysec'] : []),
  image,
]
const waitReady = async (name, timeoutMs = 600000) => {
  const start = performance.now()
  let lastError
  while (performance.now() - start < timeoutMs) {
    const state = containerState(name)
    if (state && !state.running) throw new Error(`container not running: ${JSON.stringify(state)}`)
    let client
    try {
      const port = hostPort(name, REDIS_PORT)
      client = await connectFalkor(port)
      if ((await client.send(['PING'])) === 'PONG')
        return { port, client, seconds: (performance.now() - start) / 1000 }
    } catch (error) {
      lastError = error
    }
    client?.close()
    await sleep(500)
  }
  throw new Error(`falkordb not ready after ${timeoutMs} ms: ${lastError?.message}`)
}
const bunCheck = ({ port, scale, dataDir, reference, client }) => {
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
      '--client',
      client,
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
  const aof = Boolean(opts.aof)
  const image = opts.image ?? 'falkordb/falkordb:latest'
  const root = opts.root ?? DEFAULT_ROOT
  const dataDir = opts.data ?? join(root, `data-s${scale}`)
  const phases = new Set((opts.phases ?? 'load,queries,params,bun,cold,rebuild,crash').split(','))
  const rounds = Number(opts.rounds ?? 3)
  const budgetMs = Number(opts['budget-ms'] ?? 120000)
  const coldRuns = Number(opts['cold-runs'] ?? 5)
  const tag = `falkordb-s${scale}-${mem}${aof ? '-aof' : ''}`
  const name = opts.container ?? `${BENCH_PREFIX}${tag}`
  const resultPath = opts.out ?? join(root, 'results', `${tag}.json`)
  const manifest = readManifest(dataDir)
  const params = workload(manifest)
  const log = message => console.error(`[${tag}] ${message}`)
  const result = {
    engine: 'falkordb',
    scale,
    mem,
    persistence: aof
      ? 'RDB snapshots + AOF (appendfsync everysec)'
      : 'image default: RDB snapshots (save 3600 1 300 100 60 10000), no AOF',
    falkordbArgs: FALKORDB_ARGS,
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
  const reconnect = async action => {
    ctx?.client.close()
    const start = performance.now()
    docker(action)
    ctx = await waitReady(name)
    return (performance.now() - start) / 1000
  }
  const exec = (queryName, p) => execQuery(ctx.client, queryName, p)
  try {
    startContainer(name, containerArgs({ mem, image, aof }))
    ctx = await waitReady(name)
    result.startupSeconds = round(ctx.seconds, 1)
    const server = await info(ctx.client, 'server')
    const modules = await ctx.client.send(['MODULE', 'LIST'])
    result.version = {
      redis: server.redis_version,
      modules: modules.map(m => pairs(m)).map(m => ({ name: m.name, ver: m.ver })),
    }
    log(`ready on port ${ctx.port}: ${JSON.stringify(result.version)}`)

    if (phases.has('load')) {
      phase = 'load'
      result.load = await load(ctx.client, dataDir, { log })
      result.engineMemoryAfterLoad = await engineMemory(ctx.client)
      result.persistenceAfterLoad = await info(ctx.client, 'persistence')
      sample('after-load')
      result.diskAfterLoad = await diskUsage(ctx.client, name)
      sample('after-save')
      log(
        `disk: ${JSON.stringify(result.diskAfterLoad)} memory: ${JSON.stringify(result.engineMemoryAfterLoad)}`
      )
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
      result.engineMemorySteady = await engineMemory(ctx.client)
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
          exec: p => ctx.client.query(statement(p), p).then(rows => shape(family, rows)),
        })
        log(`variant ${variant}: ${JSON.stringify(result.paramVariants[variant])}`)
      }
      save()
    }
    if (phases.has('bun')) {
      phase = 'bun'
      result.bun = {
        resp: bunCheck({ port: ctx.port, scale, dataDir, reference: resultPath, client: 'resp' }),
        nodeRedis: bunCheck({
          port: ctx.port,
          scale,
          dataDir,
          reference: resultPath,
          client: 'node-redis',
        }),
      }
      log(
        `bun check: ${JSON.stringify({ resp: result.bun.resp.ok, nodeRedis: result.bun.nodeRedis.ok })}`
      )
      save()
    }
    if (phases.has('cold')) {
      phase = 'cold'
      sample('before-cold')
      result.cold = await coldProtocol({
        runs: coldRuns,
        restart: () => reconnect(['restart', '-t', '300', name]),
        names: QUERY_NAMES,
        exec,
        params,
        log,
      })
      log(`cold: ${JSON.stringify(result.cold)}`)
      sample('after-cold')
      save()
    }
    if (phases.has('rebuild')) {
      phase = 'rebuild (wipe)'
      const start = performance.now()
      await ctx.client.send(['GRAPH.DELETE', GRAPH])
      const wipeSeconds = (performance.now() - start) / 1000
      phase = 'rebuild (reload)'
      const reload = await load(ctx.client, dataDir, { log })
      result.rebuild = {
        method: 'GRAPH.DELETE + reload',
        wipeSeconds: round(wipeSeconds, 1),
        reload,
        seconds: round((performance.now() - start) / 1000, 1),
        countsMatch: reload.nodes === manifest.nodes && reload.edges === manifest.edges,
      }
      sample('after-rebuild')
      log(`rebuild: ${JSON.stringify(result.rebuild)}`)
      save()
    }
    if (phases.has('crash')) {
      phase = 'crash'
      await crashSchema(ctx.client)
      // Baseline snapshot, as an operator would take after a rebuild.
      await ctx.client.send(['SAVE'])
      const rows = assertionRows(manifest, CRASH.total)
      const batches = crashBatches(rows, CRASH.batchSize)
      const apply = batch => ctx.client.query(APPLY, { rows: batch.rows, hi: batch.hi })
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
        restart: () => reconnect(['start', name]),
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
    ctx?.client.close()
    result.finalState = containerState(name)
    result.finalCgroup = cgroupMemory(name)
    result.finishedAt = new Date().toISOString()
    save()
    if (!opts.keep) removeContainer(name)
    log(`result written to ${resultPath}`)
  }
}

const check = async opts => {
  const root = opts.root ?? DEFAULT_ROOT
  const dataDir = opts.data ?? join(root, `data-s${opts.scale ?? 1}`)
  const client = await connectFalkor(Number(opts.port), { client: opts.client ?? 'resp' })
  const params = workload(readManifest(dataDir))
  const reference = opts.reference ? JSON.parse(readFileSync(opts.reference, 'utf8')).queries : null
  const out = { ...runtimeInfo(), client: opts.client ?? 'resp', ok: true, queries: {} }
  try {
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
  } catch (error) {
    out.ok = false
    out.error = String(error.message ?? error).slice(0, 300)
  } finally {
    await client.close()
  }
  console.log(JSON.stringify(out))
}

const { command, opts } = parseArgs(process.argv.slice(2))
if (command === 'run') await run(opts)
else if (command === 'check') await check(opts)
else if (command === 'rm') removeContainer(opts.container)
else {
  console.error('usage: falkordb.mjs run|check|rm [options] (see README.md)')
  process.exitCode = 1
}
