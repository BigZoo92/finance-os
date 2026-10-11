#!/usr/bin/env node
// Aggregates bake-off result files into Markdown tables: runs, latency, result
// equality across engines (per parameter set, 1e-9 relative tolerance on floats),
// capabilities and crash recovery.
//   node scripts/graph-bakeoff/compare.mjs [--results <dir>]
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_ROOT,
  firstDifference,
  parseArgs,
  QUERY_NAMES,
  round,
  sameRows,
} from './common.mjs'

const { opts } = parseArgs(['compare', ...process.argv.slice(2)])
const dir = opts.results ?? join(opts.root ?? DEFAULT_ROOT, 'results')
const ENGINE_ORDER = ['neo4j', 'falkordb', 'ladybug']
const runs = readdirSync(dir)
  .filter(file => file.endsWith('.json'))
  .map(file => ({
    id: file.replace(/\.json$/, ''),
    ...JSON.parse(readFileSync(join(dir, file), 'utf8')),
  }))
  .sort(
    (a, b) =>
      a.scale - b.scale ||
      ENGINE_ORDER.indexOf(a.engine) - ENGINE_ORDER.indexOf(b.engine) ||
      a.id.localeCompare(b.id)
  )

const cell = value =>
  value === undefined || value === null || Number.isNaN(value) ? '—' : String(value)
const table = (headers, rows) =>
  [
    `| ${headers.join(' | ')} |`,
    `|${headers.map(() => '---').join('|')}|`,
    ...rows.map(r => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n')
const cap = run =>
  run.engine === 'ladybug'
    ? `embedded, buffer ${run.bufferMb} MB`
    : `${run.mem}${run.id.endsWith('-aof') ? ' AOF' : ''}`
const peakMb = run =>
  run.engine === 'ladybug'
    ? Math.max(
        run.load?.maxRssMb ?? 0,
        run.processMemory?.end?.maxRssMb ?? 0,
        run.cold?.maxRssMb ?? 0
      ) || null
    : Math.max(...[...(run.memorySamples ?? []), run.finalCgroup ?? {}].map(s => s?.peakMb ?? 0)) ||
      null
const steadyMb = run =>
  run.engine === 'ladybug' ? run.processMemory?.steady?.rssMb : run.steadyMemory?.dockerStatsMb
const diskMb = run =>
  run.engine === 'neo4j'
    ? run.diskAfterLoad?.totalMb
    : run.engine === 'falkordb'
      ? run.diskAfterLoad?.totalMb
      : run.load?.diskMb
const oom = run =>
  run.engine === 'ladybug'
    ? '—'
    : run.finalState?.oomKilled ||
        run.failure?.state?.oomKilled ||
        (run.finalCgroup?.oomKill ?? 0) > 0
      ? 'yes'
      : 'no'

const out = []
out.push(`# Graph bake-off — aggregated results (${runs.length} runs from ${dir})`)

out.push('\n## Runs\n')
out.push(
  table(
    [
      'run',
      'engine',
      'scale',
      'cap',
      'nodes',
      'edges',
      'load s',
      'edges/s',
      'rebuild s',
      'disk MB',
      'steady MB',
      'peak MB',
      'OOM',
      'failure',
    ],
    runs.map(r => [
      r.id,
      r.engine,
      r.scale,
      cap(r),
      r.load?.nodes,
      r.load?.edges,
      r.load?.seconds,
      r.load?.edgesPerSec,
      r.rebuild?.seconds,
      diskMb(r),
      steadyMb(r),
      peakMb(r),
      oom(r),
      r.failure ? `${r.failure.phase}: ${r.failure.error.slice(0, 120)}` : '',
    ])
  )
)

out.push('\n## Latency (ms): warm p50 / p95, cold p50 / p95\n')
out.push(
  table(
    ['run', ...QUERY_NAMES.map(q => `${q} warm`), ...QUERY_NAMES.map(q => `${q} cold`)],
    runs
      .filter(r => r.queries)
      .map(r => [
        r.id,
        ...QUERY_NAMES.map(q => {
          const entry = r.queries[q]
          if (!entry) return '—'
          if (entry.error && !entry.warm?.n) return `error`
          const w = entry.warm?.n ? entry.warm : entry.firstPass
          return `${w.p50} / ${w.p95}${entry.truncated ? '*' : ''}`
        }),
        ...QUERY_NAMES.map(q => {
          const c = r.cold?.queries?.[q]
          return c?.n ? `${c.p50} / ${c.p95}` : '—'
        }),
      ])
  )
)
out.push(
  '\n`*` = budget reached, fewer samples. Cold = first execution after a restart (server) or in a fresh process (embedded).'
)

out.push('\n## Result equality (all 20 parameter sets)\n')
for (const scale of new Set(runs.map(r => r.scale))) {
  const withRows = runs.filter(r => r.scale === scale && r.queries)
  if (withRows.length < 2) continue
  const reference = withRows[0]
  out.push(`\n### Scale ${scale} — reference: ${reference.id}\n`)
  const rows = []
  for (const run of withRows.slice(1)) {
    rows.push([
      run.id,
      ...QUERY_NAMES.map(q => {
        const a = reference.queries[q]?.rows
        const b = run.queries[q]?.rows
        if (!a || !b) return 'n/a'
        const n = Math.min(a.length, b.length)
        const bad = Array.from({ length: n }, (_, i) => i).filter(i => !sameRows(a[i], b[i]))
        if (n === 0) return 'n/a (no rows)'
        if (bad.length === 0) return n === 20 ? 'identical' : `identical (${n}/20)`
        return `DIFF ${bad.length}/${n} [${bad.join(',')}] ${firstDifference(a[bad[0]], b[bad[0]])}`
      }),
    ])
  }
  out.push(table(['run', ...QUERY_NAMES], rows))
  const internal = withRows.map(r => {
    const q2 = r.queries.q2?.rows ?? []
    const q2x = r.queries.q2x?.rows ?? []
    const bad = q2
      .map((rowsA, i) => (q2x[i] === undefined || sameRows(rowsA, q2x[i]) ? null : i))
      .filter(i => i !== null)
    return `${r.id}: q2 vs q2x ${bad.length === 0 ? 'identical' : `differ on [${bad.join(',')}]`}`
  })
  out.push(`\n${internal.join('; ')}`)
  const trail = withRows.find(r => r.paramVariants?.q2_trail?.rows)
  const trailRef = withRows.find(r => r.engine !== 'ladybug')
  if (trail && trailRef) {
    const a = trailRef.queries.q2.rows
    const b = trail.paramVariants.q2_trail.rows
    const bad = a.map((rowsA, i) => (sameRows(rowsA, b[i]) ? null : i)).filter(i => i !== null)
    out.push(
      `\n${trail.id} q2 with TRAIL semantics vs ${trailRef.id} q2: ${bad.length === 0 ? 'identical' : `differ on [${bad.join(',')}]`}`
    )
  }
}

out.push('\n## Parameters inside variable-length / shortest-path temporal filters\n')
out.push(
  table(
    ['run', 'variant', 'accepted', 'identical to main query', 'p50 ms', 'error'],
    runs.flatMap(r =>
      Object.entries(r.paramVariants ?? {}).map(([variant, v]) => [
        r.id,
        variant,
        v.accepted ? 'yes' : 'NO',
        !v.accepted || v.identicalToReference === null
          ? '—'
          : v.identicalToReference
            ? 'yes'
            : `no ${v.firstDifference ?? ''}`,
        v.latency?.p50,
        v.error?.slice(0, 140) ?? '',
      ])
    )
  )
)

out.push('\n## Client under Bun\n')
out.push(
  table(
    ['run', 'client', 'runtime', 'ok', 'detail'],
    runs.flatMap(r => {
      if (!r.bun) return []
      const entries =
        r.engine === 'falkordb'
          ? Object.entries(r.bun)
          : [[r.engine === 'neo4j' ? 'fetch (HTTP API)' : '@ladybugdb/core', r.bun]]
      return entries.map(([client, b]) => [
        r.id,
        client,
        b.runtime,
        b.ok ? 'yes' : 'NO',
        b.error ??
          Object.entries(b.queries ?? {})
            .filter(([, q]) => q.mismatches?.length)
            .map(([q]) => q)
            .join(',') ??
          '',
      ])
    })
  )
)

out.push('\n## Crash test (kill -9 during a 20,000-assertion burst, 500 per transaction)\n')
out.push(
  table(
    [
      'run',
      'acked before kill',
      'assertions/s',
      'restart s',
      'state after restart (wm/assertions)',
      'consistent',
      'acked lost',
      'resume s',
      'final',
      'no loss',
      'no duplicate',
    ],
    runs
      .filter(r => r.crash)
      .map(r => [
        r.id,
        r.crash.burst.lastAck,
        r.crash.burst.assertionsPerSec,
        round(r.crash.restartSeconds || (r.crash.reopen?.openMs ?? 0) / 1000, 2),
        `${r.crash.afterRestart?.watermark}/${r.crash.afterRestart?.assertions}`,
        r.crash.consistentAfterRestart ? 'yes' : 'NO',
        r.crash.lostAckedAssertions,
        r.crash.resumeSeconds,
        `${r.crash.afterFullReplay?.assertions} (distinct ${r.crash.afterFullReplay?.distinct})`,
        r.crash.noLoss ? 'yes' : 'NO',
        r.crash.noDuplicate ? 'yes' : 'NO',
      ])
  )
)

const concurrency = runs.find(r => r.concurrency)
if (concurrency) {
  out.push(`\n## LadybugDB multi-process access (${concurrency.id})\n`)
  out.push(
    table(
      ['case', 'second process opened', 'error'],
      concurrency.concurrency.map(c => [
        c.case,
        c.secondOpened ? 'yes' : 'no',
        (c.error ?? '').split('\n')[0].slice(0, 120),
      ])
    )
  )
}

out.push('\n## Memory detail\n')
out.push(
  table(
    ['run', 'steady', 'peak', 'detail'],
    runs.map(r => {
      if (r.engine === 'ladybug')
        return [
          r.id,
          steadyMb(r),
          peakMb(r),
          `RSS after open ${r.processMemory?.afterOpen?.rssMb ?? '—'} MB, load max RSS ${r.load?.maxRssMb ?? '—'} MB`,
        ]
      const c = r.steadyMemory?.cgroup
      const engine =
        r.engine === 'falkordb' && r.engineMemorySteady
          ? `, used_memory ${r.engineMemorySteady.usedMemoryMb} MB, rss ${r.engineMemorySteady.usedMemoryRssMb} MB`
          : ''
      return [
        r.id,
        steadyMb(r),
        peakMb(r),
        c ? `anon ${c.anonMb} MB, file ${c.fileMb} MB${engine}` : '',
      ]
    })
  )
)
console.log(out.join('\n'))
console.error(
  `compare: ${runs.length} runs, ${round(runs.filter(r => r.failure).length, 0)} with failures`
)
