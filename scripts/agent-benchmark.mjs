#!/usr/bin/env node
// Reproducible agent-configuration benchmark. Runs five read-only scenarios with
// `claude -p --output-format json` inside one checkout and appends one JSON line per
// run (tokens, cache, turns, cost, duration, answer) to a results file. Compare a
// baseline checkout with a candidate checkout of the same code: only the agent
// configuration (CLAUDE.md, skills, settings) should differ. It spends real tokens.
//
//   node scripts/agent-benchmark.mjs run --cwd <checkout> --label <name> [--reps 1] [--model sonnet] [--out file]
//   node scripts/agent-benchmark.mjs summary [--out file]
//
// Answers are graded by hand against the rubric printed by `summary`; a cheaper run
// with a wrong answer is a regression, not a saving.

import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const SCENARIOS = [
  {
    id: 'bug',
    prompt:
      'Which function decides whether a knowledge-service request from apps/api is retried, and which statuses are retryable? Answer with file:line and the list. Do not edit files.',
    rubric:
      'shouldRetry in knowledge-service-client.ts; network errors, 408, 429, >=500; reads and three safe POST routes only',
  },
  {
    id: 'ui',
    prompt:
      'In apps/web, which class and tokens must a financial amount and a positive or negative signal use? Cite the rule source and one component that applies it. Do not edit files.',
    rubric:
      '.font-financial; positive/negative/warning tokens; AGENTS.md or DESIGN.md cited; a real component path',
  },
  {
    id: 'multi-package',
    prompt:
      'List every non-test file that calls runProviderOperation or runProviderOperationOrThrow, grouped by package. Do not edit files.',
    rubric:
      'complete list matching `grep -rl runProviderOperation --include=*.ts` minus tests and the definition',
  },
  {
    id: 'ingestion',
    prompt:
      'Explain how a Powens sync job is scheduled, locked and retried in apps/worker. Cite the entry point and the lock mechanism with file paths. Do not edit files.',
    rubric:
      'worker entry, Redis lock or lease, schedule source, retry or idempotency behavior, real paths',
  },
  {
    id: 'review',
    prompt:
      'Review commit e6b0b7e8 (git show e6b0b7e8) for correctness risks. At most five bullets with file:line. Do not edit files.',
    rubric: 'grounded findings on the knowledge client change; no invented issues',
  },
]

const arg = (args, name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? fallback : args[index + 1]
}

const run = args => {
  const cwd = resolve(arg(args, 'cwd', '.'))
  const label = arg(args, 'label', 'unlabeled')
  const reps = Number(arg(args, 'reps', '1'))
  const model = arg(args, 'model', 'sonnet')
  const out = resolve(arg(args, 'out', 'agent-benchmark.jsonl'))
  for (let rep = 1; rep <= reps; rep += 1) {
    for (const scenario of SCENARIOS) {
      const started = Date.now()
      const result = spawnSync(
        'claude',
        ['-p', scenario.prompt, '--output-format', 'json', '--model', model, '--max-turns', '40'],
        { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
      )
      let parsed = {}
      try {
        parsed = JSON.parse(result.stdout)
      } catch {
        parsed = { parse_error: (result.stderr || result.stdout || '').slice(0, 500) }
      }
      const usage = parsed.usage ?? {}
      const row = {
        label,
        scenario: scenario.id,
        rep,
        model,
        exit: result.status,
        input: usage.input_tokens ?? null,
        cacheCreate: usage.cache_creation_input_tokens ?? null,
        cacheRead: usage.cache_read_input_tokens ?? null,
        output: usage.output_tokens ?? null,
        turns: parsed.num_turns ?? null,
        costUsd: parsed.total_cost_usd ?? null,
        durationMs: parsed.duration_ms ?? Date.now() - started,
        answer: typeof parsed.result === 'string' ? parsed.result.slice(0, 2000) : null,
        error: parsed.parse_error ?? null,
      }
      appendFileSync(out, `${JSON.stringify(row)}\n`)
      console.log(
        `${label} ${scenario.id} #${rep}: exit ${row.exit}, turns ${row.turns}, cost ${row.costUsd}`
      )
    }
  }
}

const summary = args => {
  const out = resolve(arg(args, 'out', 'agent-benchmark.jsonl'))
  if (!existsSync(out)) throw new Error(`No results at ${out}`)
  const rows = readFileSync(out, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line))
  const groups = new Map()
  for (const row of rows) {
    const key = `${row.label}\t${row.scenario}`
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const mean = (list, field) =>
    Math.round(list.reduce((sum, row) => sum + (row[field] ?? 0), 0) / list.length)
  console.log('label\tscenario\truns\tinput\tcacheCreate\tcacheRead\toutput\tturns\tcostUsd')
  for (const [key, list] of groups) {
    const cost = list.reduce((sum, row) => sum + (row.costUsd ?? 0), 0) / list.length
    console.log(
      [
        key,
        list.length,
        ...['input', 'cacheCreate', 'cacheRead', 'output', 'turns'].map(f => mean(list, f)),
        cost.toFixed(4),
      ].join('\t')
    )
  }
  console.log('\nRubric (grade answers by hand):')
  for (const scenario of SCENARIOS) console.log(`- ${scenario.id}: ${scenario.rubric}`)
}

const [command, ...rest] = process.argv.slice(2)
if (command === 'run') run(rest)
else if (command === 'summary') summary(rest)
else if (command) {
  console.error('usage: agent-benchmark.mjs run|summary [options]')
  process.exitCode = 1
}
