// Minimal TypeScript baseline for the collector benchmark (BENCHMARK.md): the same
// serial PubAPI walk as the Go collector (profile, stats, archive list, every month),
// with the same per-document work (JSON parse, drop `tcn`, canonical sorted-key
// encoding, SHA-256, idempotent in-memory insert). Runs on Bun or Node >= 22.18.
import { createHash } from 'node:crypto'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

const base = process.argv[2]
if (!base) throw new Error('usage: loop.mts <base url, e.g. http://127.0.0.1:1234/pub>')

const canonical = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`
  return JSON.stringify(value)
}

const store = new Map<string, string>()
const latencies: number[] = []

const get = async (url: string): Promise<Json> => {
  const start = performance.now()
  const response = await fetch(url, {
    headers: { 'user-agent': 'bench', accept: 'application/json' },
  })
  const text = await response.text()
  latencies.push(performance.now() - start)
  if (response.status !== 200) throw new Error(`status ${response.status}`)
  return JSON.parse(text) as Json
}

const save = (key: string, payload: Json) => {
  const body = canonical(payload)
  const sha = createHash('sha256').update(body).digest('hex')
  if (!store.has(`${key}\u0000${sha}`)) store.set(`${key}\u0000${sha}`, body)
}

const started = performance.now()
const player = `${base}/player/bench_player`
save('chesscom:profile:bench_player', await get(player))
save('chesscom:stats:bench_player', await get(`${player}/stats`))
const list = (await get(`${player}/games/archives`)) as { archives: string[] }
save('chesscom:archives:bench_player', list)
const months = list.archives
  .map(url => /\/games\/(\d{4})\/(\d{2})$/.exec(url))
  .filter((m): m is RegExpExecArray => m !== null)
  .map(m => `${m[1]}-${m[2]}`)
  .sort()
  .reverse()
for (const month of months) {
  const [year, mm] = month.split('-')
  const archive = (await get(`${player}/games/${year}/${mm}`)) as {
    games: Array<Record<string, Json>>
  }
  for (const game of archive.games) delete game.tcn
  save(`chesscom:archive:bench_player:${month}`, archive)
}
const elapsed = performance.now() - started

latencies.sort((a, b) => a - b)
const pct = (p: number) =>
  latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))] ?? 0
let bytes = 0
for (const body of store.values()) bytes += Buffer.byteLength(body)
console.log(
  JSON.stringify({
    impl: `ts-${typeof (globalThis as { Bun?: unknown }).Bun === 'undefined' ? `node${process.versions.node}` : 'bun'}`,
    documents: store.size,
    requests: latencies.length,
    elapsedMs: Math.round(elapsed),
    docsPerSec: store.size / (elapsed / 1000),
    storedMiB: bytes / 2 ** 20,
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
  })
)
