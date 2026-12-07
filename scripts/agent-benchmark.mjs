#!/usr/bin/env node
// Agent-configuration benchmark: the SAME code with two agent configurations.
//
//   node scripts/agent-benchmark.mjs prepare --base <ref> [--dir ../fos-bench]   two worktrees at HEAD;
//        "before" gets the agent configuration of <ref> (CLAUDE.md, AGENTS.md, skills, settings, routing);
//        both get a fresh GitNexus index, so neither has an unfair advantage.
//   node scripts/agent-benchmark.mjs plan  [--model sonnet] [--budget 0.5] [--turns 12]   prints the protocol
//        and the maximum spend; launches nothing.
//   node scripts/agent-benchmark.mjs run --dir ../fos-bench [--model sonnet] [--budget 0.5] [--turns 12] [--out file]
//   node scripts/agent-benchmark.mjs summary [--out file]
//   node scripts/agent-benchmark.mjs cleanup [--dir ../fos-bench]   unregister both indexes, remove the worktrees
//
// Read-only is enforced by the tool set (Read, Grep, Glob and GitNexus read tools only; no Bash, Edit or
// Write), not by an instruction. Failed runs are excluded from consumption means; missing values are never
// counted as zero. Answers are stored in full for grading.

import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

// Paths that make up the agent configuration (everything else is code and stays identical).
export const AGENT_CONFIG_PATHS = [
  'CLAUDE.md',
  'AGENTS.md',
  'docs/AGENTS.md',
  'docs/agentic.md',
  '.agentic/source/skills',
  '.claude/skills',
  '.agents/skills',
  '.claude/settings.json',
  'skills-lock.json',
]

// Scenarios on code this mission did not change (checked with git diff against the base ref).
export const SCENARIOS = [
  {
    id: 'auth-state',
    prompt:
      'How does the API verify the Powens connect state (signature, expiry, payload)? Answer with file:line references.',
    expect: ['powens-state.ts', 'timingSafeEqual'],
    rubric:
      'apps/api/src/auth/powens-state.ts; HMAC-SHA256 with a powens: prefix, timingSafeEqual after a length check, exp with skew, 10 min TTL, payload {admin, exp}',
  },
  {
    id: 'demo-mode',
    prompt:
      'Where is the demo versus admin branching for API routes implemented, and what happens to a write in demo? Cite files.',
    expect: ['demo-mode.ts', 'demoOrReal'],
    rubric:
      'apps/api/src/auth/demo-mode.ts demoOrReal; demo serves deterministic fixtures, writes are refused (403 / DemoModeForbiddenError)',
  },
  {
    id: 'amount-sign',
    prompt:
      'In the UI package, how is the explicit +/- sign of financial amounts produced, and which Intl option controls it? Cite file:line.',
    expect: ['amount.tsx', 'exceptZero'],
    rubric:
      "packages/ui/src/components/finance/amount.tsx; signed prop -> signDisplay: 'exceptZero'",
  },
]

const READ_ONLY_TOOLS = 'Read,Grep,Glob'
const ALLOWED = [
  'Read',
  'Grep',
  'Glob',
  'mcp__gitnexus__context',
  'mcp__gitnexus__cypher',
  'mcp__gitnexus__impact',
]
const DENIED = ['Bash', 'Edit', 'Write', 'NotebookEdit', 'Task', 'Agent']

const arg = (args, name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? fallback : args[index + 1]
}

const git = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`)
  return result.stdout.trim()
}

const prepare = args => {
  const base = arg(args, 'base', 'main')
  const dir = resolve(arg(args, 'dir', join(REPO_ROOT, '..', 'fos-bench')))
  const head = git(REPO_ROOT, 'rev-parse', 'HEAD')
  for (const label of ['before', 'after']) {
    const tree = join(dir, label)
    if (existsSync(tree))
      throw new Error(`${tree} exists; remove it with git worktree remove first`)
    git(REPO_ROOT, 'worktree', 'add', '--detach', tree, head)
  }
  const before = join(dir, 'before')
  // Restore the base agent configuration and drop agent files the base did not have.
  const added = git(
    before,
    'diff',
    '--name-only',
    '--diff-filter=A',
    base,
    head,
    '--',
    ...AGENT_CONFIG_PATHS
  )
  for (const path of added.split('\n').filter(Boolean))
    rmSync(join(before, path), { recursive: true, force: true })
  git(
    before,
    'checkout',
    base,
    '--',
    ...AGENT_CONFIG_PATHS.filter(path => git(REPO_ROOT, 'ls-tree', '--name-only', base, path))
  )
  // Fresh GitNexus index per worktree (the registry is keyed by path). GitNexus appends blocks to
  // AGENTS.md and CLAUDE.md and writes generated skills: snapshot and restore so each configuration
  // stays exactly as prepared.
  const cli = join(REPO_ROOT, 'node_modules', 'gitnexus', 'dist', 'cli', 'index.js')
  for (const label of ['before', 'after']) {
    const tree = join(dir, label)
    const snapshots = ['AGENTS.md', 'CLAUDE.md'].map(name => {
      const path = join(tree, name)
      return { path, content: existsSync(path) ? readFileSync(path) : null }
    })
    const analyze = spawnSync(process.execPath, [cli, 'analyze', '--force', tree], {
      cwd: tree,
      stdio: 'inherit',
    })
    for (const { path, content } of snapshots) {
      if (content === null) rmSync(path, { force: true })
      else writeFileSync(path, content)
    }
    rmSync(join(tree, '.claude', 'skills', 'gitnexus'), { recursive: true, force: true })
    console.log(`${label}: GitNexus analyze exit ${analyze.status}`)
  }
  console.log(
    `prepared ${dir}/before (agent config of ${base}) and ${dir}/after (HEAD ${head.slice(0, 8)})`
  )
}

// Unregisters both GitNexus indexes (otherwise every GitNexus call needs a repo argument) and
// removes the worktrees.
const cleanup = args => {
  const dir = resolve(arg(args, 'dir', join(REPO_ROOT, '..', 'fos-bench')))
  const cli = join(REPO_ROOT, 'node_modules', 'gitnexus', 'dist', 'cli', 'index.js')
  for (const label of ['before', 'after']) {
    const tree = join(dir, label)
    if (!existsSync(tree)) continue
    spawnSync(process.execPath, [cli, 'clean', '--force'], { cwd: tree, stdio: 'inherit' })
    git(REPO_ROOT, 'worktree', 'remove', '--force', tree)
  }
}

const plan = args => {
  const model = arg(args, 'model', 'sonnet')
  const budget = Number(arg(args, 'budget', '0.5'))
  const turns = Number(arg(args, 'turns', '12'))
  const sessions = SCENARIOS.length * 2
  console.log(
    `Model ${model}, ${SCENARIOS.length} scenarios x 2 configurations = ${sessions} sessions, max ${turns} turns each.`
  )
  console.log(
    `Tools: ${ALLOWED.join(', ')} (denied: ${DENIED.join(', ')}). No session persistence.`
  )
  console.log(
    `Hard ceiling: ${sessions} x $${budget.toFixed(2)} = $${(sessions * budget).toFixed(2)} (--max-budget-usd per session, a client-side estimate that can be overshot slightly).`
  )
  for (const scenario of SCENARIOS) console.log(`- ${scenario.id}: ${scenario.prompt}`)
}

// Parses claude -p --output-format stream-json --verbose: the final result event plus tool_use blocks.
export const parseStream = text => {
  let result = null
  let toolCalls = 0
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event.type === 'assistant') {
      toolCalls += (event.message?.content ?? []).filter(block => block.type === 'tool_use').length
    }
    if (event.type === 'result') result = event
  }
  return { result, toolCalls }
}

export const toRow = ({
  label,
  scenario,
  rep,
  model,
  exit,
  stream,
  durationMs,
  initialContext,
}) => {
  const { result, toolCalls } = parseStream(stream)
  const usage = result?.usage ?? {}
  const answer = typeof result?.result === 'string' ? result.result : null
  const ok =
    exit === 0 && result !== null && result.is_error !== true && result.subtype === 'success'
  return {
    label,
    scenario: scenario.id,
    rep,
    model,
    ok,
    subtype: result?.subtype ?? null,
    initialContext,
    input: usage.input_tokens ?? null,
    cacheCreate: usage.cache_creation_input_tokens ?? null,
    cacheRead: usage.cache_read_input_tokens ?? null,
    output: usage.output_tokens ?? null,
    turns: result?.num_turns ?? null,
    toolCalls,
    costUsd: result?.total_cost_usd ?? null,
    durationMs: result?.duration_ms ?? durationMs,
    expectHits: answer ? scenario.expect.filter(term => answer.includes(term)).length : 0,
    expectTotal: scenario.expect.length,
    answer,
  }
}

const initialContextTokens = cwd => {
  const out = spawnSync('claude', ['-p', '/context', '--output-format', 'text'], {
    cwd,
    encoding: 'utf8',
  })
  const match = out.stdout.match(/\*\*Tokens:\*\*\s*([\d.]+)k/)
  return match ? Math.round(Number(match[1]) * 1000) : null
}

const run = args => {
  const dir = resolve(arg(args, 'dir', join(REPO_ROOT, '..', 'fos-bench')))
  const model = arg(args, 'model', 'sonnet')
  const budget = arg(args, 'budget', '0.5')
  const turns = arg(args, 'turns', '12')
  const out = resolve(arg(args, 'out', 'agent-benchmark.jsonl'))
  // Hard ceiling on the estimated spend of the whole run: a session starts only if the spend so
  // far plus its own per-session budget stays within it.
  const totalBudget = Number(
    arg(args, 'total-budget', String(SCENARIOS.length * 2 * Number(budget)))
  )
  let spent = 0
  for (const label of ['before', 'after']) {
    const cwd = join(dir, label)
    if (!existsSync(cwd)) throw new Error(`${cwd} missing: run prepare first`)
    const initialContext = initialContextTokens(cwd)
    for (const scenario of SCENARIOS) {
      if (spent + Number(budget) > totalBudget + 1e-9) {
        console.log(
          `stop: ${spent.toFixed(3)} USD spent, the next session could exceed ${totalBudget} USD`
        )
        return
      }
      const started = Date.now()
      const child = spawnSync(
        'claude',
        [
          '-p',
          scenario.prompt,
          '--model',
          model,
          '--output-format',
          'stream-json',
          '--verbose',
          '--max-turns',
          turns,
          '--max-budget-usd',
          budget,
          '--no-session-persistence',
          '--tools',
          READ_ONLY_TOOLS,
          '--allowedTools',
          ...ALLOWED,
          '--disallowedTools',
          ...DENIED,
        ],
        { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
      )
      const row = toRow({
        label,
        scenario,
        rep: 1,
        model,
        exit: child.status,
        stream: child.stdout,
        durationMs: Date.now() - started,
        initialContext,
      })
      spent += typeof row.costUsd === 'number' ? row.costUsd : Number(budget)
      appendFileSync(out, `${JSON.stringify(row)}\n`)
      console.log(
        `${label} ${scenario.id}: ok=${row.ok} turns=${row.turns} tools=${row.toolCalls} cost=${row.costUsd}`
      )
    }
  }
}

// Mean over values that exist, on successful runs only; null when nothing remains.
export const meanOf = (rows, field) => {
  const values = rows
    .filter(row => row.ok)
    .map(row => row[field])
    .filter(value => typeof value === 'number')
  return values.length
    ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000
    : null
}

export const summarize = rows => {
  const fields = [
    'initialContext',
    'input',
    'cacheCreate',
    'cacheRead',
    'output',
    'turns',
    'toolCalls',
    'costUsd',
    'durationMs',
  ]
  const byLabel = {}
  for (const label of new Set(rows.map(row => row.label))) {
    const own = rows.filter(row => row.label === label)
    byLabel[label] = {
      runs: own.length,
      failed: own.filter(row => !row.ok).length,
      expectHitRate: own.length
        ? own.reduce((sum, row) => sum + row.expectHits / row.expectTotal, 0) / own.length
        : null,
      ...Object.fromEntries(fields.map(field => [field, meanOf(own, field)])),
    }
  }
  return byLabel
}

const summary = args => {
  const out = resolve(arg(args, 'out', 'agent-benchmark.jsonl'))
  const rows = readFileSync(out, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
  console.log(JSON.stringify(summarize(rows), null, 2))
  console.log('\nGrade every answer by hand against the rubric (expectHits is only a hint):')
  for (const scenario of SCENARIOS) console.log(`- ${scenario.id}: ${scenario.rubric}`)
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2)
  const commands = { prepare, plan, run, summary, cleanup }
  if (!commands[command]) {
    console.error('usage: agent-benchmark.mjs prepare|plan|run|summary|cleanup [options]')
    process.exitCode = 1
  } else commands[command](rest)
}
