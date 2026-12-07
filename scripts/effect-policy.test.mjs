// Ratchet for the Effect-first rule (finance-os-engineering-optimization, "Effect"):
// server code must not hand-roll timeouts or retry loops; it goes through
// @finance-os/provider-runtime/policy (runProviderOperation). Files that predate the
// rule are listed below and migrate when a change rewrites them. The list can only
// shrink: a listed file that no longer matches fails until it is removed.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SERVER_ROOTS = ['apps/api/src', 'apps/worker/src', 'packages']

export const PRE_EFFECT_FILES = new Set([
  'apps/api/src/routes/dashboard/domain/advisor/investment-strategy-use-cases.ts',
  'apps/api/src/routes/dashboard/routes/trading-lab.ts',
  'apps/api/src/routes/dashboard/services/advisor-graph-ingest.ts',
  'apps/api/src/routes/dashboard/services/providers/knowledge-context-bundle-provider.ts',
  'apps/api/src/routes/dashboard/services/providers/quant-patterns-detect-provider.ts',
  'apps/api/src/routes/dashboard/services/trading-lab-graph-ingest.ts',
  'apps/api/src/routes/ops/knowledge-enrichment-status.ts',
  'apps/api/src/routes/ops/refresh-registry.ts',
  'packages/broker/src/ibkr-paper-adapter.ts',
  'packages/market-data/src/http.ts',
])

// A hand-rolled timeout pairs an AbortController with setTimeout; a hand-rolled
// retry is an attempt-counting loop. A loop that waits for a resource to become ready
// (not a retry of a failed call) is exempt when the loop line or the line above it
// carries `effect-policy: readiness-poll` with its reason.
export const handRolledPlumbing = source => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const findings = []
  if (/new AbortController\(/.test(code) && /setTimeout\(/.test(code)) findings.push('timeout')
  const lines = source.split('\n')
  const retryLoop = lines.some(
    (line, index) =>
      /^\s*for\s*\(\s*let\s+attempt\b/.test(line) &&
      !/effect-policy: readiness-poll/.test(`${lines[index - 1] ?? ''}${line}`) &&
      !/effect-policy: readiness-poll/.test(lines[index - 2] ?? '')
  )
  if (retryLoop) findings.push('retry-loop')
  return findings
}

const isServerSource = path =>
  path.endsWith('.ts') &&
  !path.endsWith('.d.ts') &&
  !/\.(test|spec|integration\.test)\.ts$/.test(path) &&
  !path.includes('/__tests__/') &&
  !path.includes('/node_modules/') &&
  (!path.startsWith('packages/') || /^packages\/[^/]+\/src\//.test(path))

const walk = dir => {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'generated' || entry.name.startsWith('.'))
      continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(relative(REPO_ROOT, full))
  }
  return out
}

const offenders = () =>
  SERVER_ROOTS.flatMap(root => walk(join(REPO_ROOT, root)))
    .filter(isServerSource)
    .filter(path => handRolledPlumbing(readFileSync(join(REPO_ROOT, path), 'utf8')).length > 0)

test('the detector flags hand-rolled timeouts and retry loops, not the policy or comments', () => {
  assert.deepEqual(
    handRolledPlumbing('const c = new AbortController(); const t = setTimeout(() => c.abort(), 5)'),
    ['timeout']
  )
  assert.deepEqual(handRolledPlumbing('for (let attempt = 1; attempt <= 3; attempt += 1) {}'), [
    'retry-loop',
  ])
  assert.deepEqual(handRolledPlumbing('await runProviderOperation({ policy, run })'), [])
  assert.deepEqual(handRolledPlumbing('const c = new AbortController(); c.abort()'), [])
  assert.deepEqual(handRolledPlumbing('// new AbortController() with setTimeout( is banned'), [])
  assert.deepEqual(
    handRolledPlumbing(
      '// effect-policy: readiness-poll. Waits for the export.\nfor (let attempt = 1; ; attempt += 1) {}'
    ),
    []
  )
})

test('new server code uses runProviderOperation instead of hand-rolled timeouts or retries', () => {
  const unexpected = offenders().filter(path => !PRE_EFFECT_FILES.has(path))
  assert.deepEqual(
    unexpected,
    [],
    'use @finance-os/provider-runtime/policy (runProviderOperation); see finance-os-engineering-optimization'
  )
})

test('migrated files leave the pre-Effect list (the ratchet only tightens)', () => {
  const current = new Set(offenders())
  const migrated = [...PRE_EFFECT_FILES].filter(path => !current.has(path))
  assert.deepEqual(
    migrated,
    [],
    'remove these from PRE_EFFECT_FILES in scripts/effect-policy.test.mjs'
  )
})
