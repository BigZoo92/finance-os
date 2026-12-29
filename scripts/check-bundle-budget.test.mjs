import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  BUDGETED_SCOPES,
  checkBundleBudget,
  DEFAULT_BUDGET_FILE,
  domainOfRoute,
  evaluateBudget,
  measureScopes,
  scopeChunks,
} from './check-bundle-budget.mjs'

// Route graph: the entry lazily imports every route; Finance and Rift share `three.js`.
const graphFixture = (overrides = {}, extraRoutes = {}) => {
  const chunks = new Map(
    Object.entries({
      '/assets/index.js':
        'import{a}from"./shared.js";()=>import("./finance.js");()=>import("./rift.js")',
      '/assets/shared.js': 'export const a=1',
      '/assets/finance.js': 'import{a}from"./shared.js";const g=()=>import("./three.js")',
      '/assets/three.js': 'export const THREE=1;'.repeat(50),
      '/assets/maison.js': 'import{a}from"./shared.js"',
      '/assets/rift.js': 'import"./rift-lib.js";const s=()=>import("./three.js")',
      '/assets/rift-lib.js': 'export const r=2;'.repeat(400),
      '/assets/chess.js': 'export const c=3',
      '/assets/orphan.js': 'export const o=4',
      ...overrides,
    })
  )
  const routes = {
    __root__: {
      preloads: ['/assets/index.js', '/assets/shared.js'],
      scripts: [{ attrs: { src: '/assets/index.js' } }],
    },
    '/_app': { preloads: [] },
    '/_app/': { preloads: [] },
    '/_app/depenses/': { preloads: ['/assets/finance.js'] },
    '/_app/maison/': { preloads: ['/assets/maison.js'] },
    '/_app/rift/': { preloads: ['/assets/rift.js'] },
    '/_app/chess/parties': { preloads: ['/assets/chess.js'] },
    ...extraRoutes,
  }
  return { routes, chunks }
}

const sorted = set => [...set].sort()

test('routes map to domains by prefix, everything else is Finance', () => {
  assert.equal(domainOfRoute('/_app/maison/'), 'maison')
  assert.equal(domainOfRoute('/_app/rift/records'), 'rift')
  assert.equal(domainOfRoute('/_app/chess/parties/$gameId'), 'chess')
  assert.equal(domainOfRoute('/_app/depenses/'), 'finance')
  assert.equal(domainOfRoute('/login'), 'finance')
})

test('scopeChunks splits the shell, each domain closure and core', () => {
  const scopes = scopeChunks(graphFixture())
  assert.deepEqual(sorted(scopes.shell), ['/assets/index.js', '/assets/shared.js'])
  assert.deepEqual(sorted(scopes.finance), ['/assets/finance.js', '/assets/three.js'])
  assert.deepEqual(sorted(scopes.maison), ['/assets/maison.js'])
  assert.deepEqual(sorted(scopes.rift), [
    '/assets/rift-lib.js',
    '/assets/rift.js',
    '/assets/three.js',
  ])
  assert.deepEqual(sorted(scopes.chess), ['/assets/chess.js'])
  // Core keeps the chunk Rift shares with Finance and the unattributed chunk.
  assert.deepEqual(sorted(scopes.core), [
    '/assets/finance.js',
    '/assets/index.js',
    '/assets/maison.js',
    '/assets/orphan.js',
    '/assets/shared.js',
    '/assets/three.js',
  ])
})

test('without Rift and Chess routes, core is the old all-chunk total', () => {
  const { routes, chunks } = graphFixture()
  delete routes['/_app/rift/']
  delete routes['/_app/chess/parties']
  const measurement = measureScopes({ routes, chunks })
  assert.equal(measurement.scopes.core.jsGzipBytes, measurement.total.jsGzipBytes)
  assert.equal(measurement.scopes.core.jsFiles, chunks.size)
})

const generous = () =>
  Object.fromEntries(
    BUDGETED_SCOPES.map(name => [
      name,
      { jsGzipBytes: 1e9, jsRawBytes: 1e9, largestJsChunkGzipBytes: 1e9 },
    ])
  )

test('evaluateBudget passes within budget and lists only the exceeded scope metrics', () => {
  const measurement = { ...measureScopes(graphFixture()), cssGzipBytes: 10 }
  assert.deepEqual(evaluateBudget(measurement, { cssGzipBytes: 100, scopes: generous() }), [])

  const scopes = generous()
  scopes.rift = { jsRawBytes: 1, largestJsChunkGzipBytes: 1 }
  const violations = evaluateBudget(measurement, { cssGzipBytes: 1, scopes })
  assert.deepEqual(
    violations.map(violation => violation.metric),
    ['rift.jsRawBytes', 'rift.largestJsChunkGzipBytes', 'cssGzipBytes']
  )
})

test('evaluateBudget fails when a scope has no budget or a budget names no scope', () => {
  const measurement = { ...measureScopes(graphFixture()), cssGzipBytes: 0 }
  const scopes = generous()
  delete scopes.chess
  scopes.legacy = { jsGzipBytes: 1 }
  assert.deepEqual(
    evaluateBudget(measurement, { scopes }).map(violation => violation.metric),
    ['chess.budget', 'legacy.scope']
  )
})

test('growth reachable from a Finance route counts against Finance and core, not Rift', () => {
  const big = 'export const big="'.concat('x'.repeat(5000), '"')
  const measurement = measureScopes(
    graphFixture({
      '/assets/finance.js':
        'import"./big.js";import{a}from"./shared.js";const g=()=>import("./three.js")',
      '/assets/big.js': big,
    })
  )
  const base = measureScopes(graphFixture())
  assert.ok(measurement.scopes.finance.jsRawBytes > base.scopes.finance.jsRawBytes + 5000)
  assert.ok(measurement.scopes.core.jsRawBytes > base.scopes.core.jsRawBytes + 5000)
  assert.equal(measurement.scopes.rift.jsRawBytes, base.scopes.rift.jsRawBytes)
})

const writeBuild = ({ routes, chunks }) => {
  const output = mkdtempSync(join(tmpdir(), 'bundle-budget-'))
  mkdirSync(join(output, 'public', 'assets'), { recursive: true })
  mkdirSync(join(output, 'server'), { recursive: true })
  for (const [path, content] of chunks) writeFileSync(join(output, 'public', path), content)
  writeFileSync(join(output, 'public', 'assets', 'styles.css'), 'body{margin:0}')
  writeFileSync(
    join(output, 'server', '_tanstack-start-manifest_v-test.mjs'),
    `export const tsrStartManifest = () => (${JSON.stringify({ routes })})`
  )
  return output
}

test('checkBundleBudget reads the manifest, passes a generous budget and fails a tight one', async () => {
  const output = writeBuild(graphFixture())
  const budgetFile = join(output, 'budget.json')
  writeFileSync(budgetFile, JSON.stringify({ cssGzipBytes: 1000, scopes: generous() }))
  const passing = await checkBundleBudget({ clientDir: join(output, 'public'), budgetFile })
  assert.deepEqual(passing.violations, [])
  assert.ok(passing.measurement.cssGzipBytes > 0)
  assert.equal(passing.measurement.scopes.rift.jsFiles, 3)

  const tight = generous()
  tight.chess = { jsGzipBytes: 1 }
  writeFileSync(budgetFile, JSON.stringify({ scopes: tight }))
  const failing = await checkBundleBudget({ clientDir: join(output, 'public'), budgetFile })
  assert.deepEqual(
    failing.violations.map(violation => violation.metric),
    ['chess.jsGzipBytes']
  )
})

test('checkBundleBudget fails clearly when the build is missing', async () => {
  await assert.rejects(
    checkBundleBudget({ clientDir: join(tmpdir(), 'no-such-build'), budgetFile: '/dev/null' }),
    /Client assets not found/
  )
})

test('the committed budget file budgets every scope with numeric limits', () => {
  const budget = JSON.parse(readFileSync(DEFAULT_BUDGET_FILE, 'utf8'))
  for (const name of BUDGETED_SCOPES) {
    const scope = budget.scopes[name]
    assert.ok(scope, `missing budget for ${name}`)
    for (const metric of ['jsGzipBytes', 'jsRawBytes', 'largestJsChunkGzipBytes']) {
      assert.equal(typeof scope[metric], 'number', `${name}.${metric}`)
    }
  }
  assert.equal(typeof budget.cssGzipBytes, 'number')
})
