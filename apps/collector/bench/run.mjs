#!/usr/bin/env node
// Q-03 benchmark harness: Go collector pipeline versus the minimal TypeScript loop,
// against the same loopback fake server (bench/fakeserver), pacing disabled.
// Usage (from apps/collector): node bench/run.mjs [--runs 5] [--months 60] [--kib 512] [--ts-runtime node|bun]
// Writes nothing; prints a Markdown table. Needs go, node (and bun if selected), and /usr/bin/time.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    runs: { type: 'string', default: '5' },
    months: { type: 'string', default: '60' },
    kib: { type: 'string', default: '512' },
    'ts-runtime': { type: 'string', default: 'node' },
  },
})
const runs = Number(values.runs)
const out = mkdtempSync(join(tmpdir(), 'collector-bench-'))
const bin = name => join(out, name)

for (const [name, pkg] of [
  ['fakeserver', './bench/fakeserver'],
  ['gobench', './bench/gobench'],
  ['collector', './cmd/collector'],
]) {
  execFileSync('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', bin(name), pkg], {
    stdio: 'inherit',
  })
}

const startServer = (months, kib) =>
  new Promise((resolve, reject) => {
    const child = spawn(bin('fakeserver'), ['-months', String(months), '-kib', String(kib)])
    child.stdout.once('data', chunk =>
      resolve({ child, base: `http://${chunk.toString().trim()}/pub` })
    )
    child.once('error', reject)
  })

// /usr/bin/time -l (macOS) reports the peak RSS in bytes; GNU time -v reports KiB.
const timed = (cmd, args) => {
  const start = process.hrtime.bigint()
  const res = execFileSync('/usr/bin/time', ['-l', cmd, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
  return { stdout: res, wallMs: Number(process.hrtime.bigint() - start) / 1e6 }
}
const timedWithRss = (cmd, args) =>
  new Promise((resolve, reject) => {
    const start = process.hrtime.bigint()
    const child = spawn('/usr/bin/time', ['-l', cmd, ...args])
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => (stdout += d))
    child.stderr.on('data', d => (stderr += d))
    child.on('close', code => {
      if (code !== 0) return reject(new Error(`${cmd} exited ${code}: ${stderr}`))
      const rss = /(\d+)\s+maximum resident set size/.exec(stderr)
      resolve({
        result: JSON.parse(stdout.trim().split('\n').at(-1)),
        rssMiB: rss ? Number(rss[1]) / 2 ** 20 : NaN,
        wallMs: Number(process.hrtime.bigint() - start) / 1e6,
      })
    })
  })

const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const tsCmd =
  values['ts-runtime'] === 'bun'
    ? { cmd: 'bun', args: ['run', 'bench/ts/loop.mts'] }
    : { cmd: 'node', args: ['bench/ts/loop.mts'] }
const impls = { go: { cmd: bin('gobench'), args: [] }, ts: tsCmd }

const throughput = async () => {
  const { child, base } = await startServer(values.months, values.kib)
  const rows = {}
  try {
    for (const [name, { cmd, args }] of Object.entries(impls)) {
      await timedWithRss(cmd, [...args, base]) // warm-up (file cache, JIT, loopback)
      const samples = []
      for (let i = 0; i < runs; i++) samples.push(await timedWithRss(cmd, [...args, base]))
      rows[name] = {
        impl: samples[0].result.impl,
        documents: samples[0].result.documents,
        storedMiB: samples[0].result.storedMiB.toFixed(1),
        docsPerSec: median(samples.map(s => s.result.docsPerSec)).toFixed(0),
        elapsedMs: median(samples.map(s => s.result.elapsedMs)).toFixed(0),
        p50Ms: median(samples.map(s => s.result.p50Ms)).toFixed(2),
        p95Ms: median(samples.map(s => s.result.p95Ms)).toFixed(2),
        rssMiB: median(samples.map(s => s.rssMiB)).toFixed(1),
      }
    }
  } finally {
    child.kill()
  }
  return rows
}

// Startup: whole process wall time on an empty account (3 tiny requests), median of 10.
const startup = async () => {
  const { child, base } = await startServer(0, 1)
  const rows = {}
  try {
    for (const [name, { cmd, args }] of Object.entries(impls)) {
      const samples = []
      for (let i = 0; i < 10; i++) samples.push((await timedWithRss(cmd, [...args, base])).wallMs)
      rows[name] = median(samples).toFixed(0)
    }
  } finally {
    child.kill()
  }
  return rows
}

const t = await throughput()
const s = await startup()
const versionMs = median(
  Array.from({ length: 10 }, () => timed(bin('collector'), ['version']).wallMs)
).toFixed(0)
const nodeNoop = median(
  Array.from({ length: 10 }, () => timed(tsCmd.cmd, ['-e', '0']).wallMs)
).toFixed(0)

console.log(
  `months=${values.months} kib=${values.kib} runs=${runs} (median), pacing disabled, loopback fake server\n`
)
console.log('| | Go collector pipeline | TypeScript loop |')
console.log('|---|---|---|')
console.log(
  `| runtime | go (${execFileSync('go', ['version'], { encoding: 'utf8' }).trim().split(' ')[2]}) | ${t.ts.impl} |`
)
for (const [label, key] of [
  ['documents stored', 'documents'],
  ['stored payload (MiB)', 'storedMiB'],
  ['throughput (docs/s)', 'docsPerSec'],
  ['run wall time (ms)', 'elapsedMs'],
  ['request p50 (ms)', 'p50Ms'],
  ['request p95 (ms)', 'p95Ms'],
  ['peak RSS (MiB)', 'rssMiB'],
])
  console.log(`| ${label} | ${t.go[key]} | ${t.ts[key]} |`)
console.log(`| process wall time, empty account (ms) | ${s.go} | ${s.ts} |`)
console.log(
  `| bare start (ms): \`collector version\` vs \`${tsCmd.cmd} -e 0\` | ${versionMs} | ${nodeNoop} |`
)
console.log(
  `| artifact | collector binary ${(statSync(bin('collector')).size / 2 ** 20).toFixed(1)} MiB (darwin, stripped) | loop.mts + runtime |`
)
