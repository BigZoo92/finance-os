import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  checkClientBundle,
  checkHeavyDependencyIsolation,
  FORBIDDEN_CLIENT_TOKENS,
  findForbiddenClientTokens,
  findHeavyDependencyLeaks,
} from './check-client-bundle.mjs'

// Minified-looking chunks for the isolation check (BigZoo-OS P-09).
const THREE = 'class R{constructor(){this.isWebGLRenderer=!0}}'
const FIBER = 'e.__r3f={root:t}'
const CHESS = 'const s="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"'

const isolationFixture = overrides => {
  const chunks = new Map(
    Object.entries({
      '/assets/index.js':
        'import{a}from"./shared.js";()=>import(`./rift.js`);()=>import("./finance.js")',
      '/assets/shared.js': 'export const a=1',
      '/assets/finance.js': 'import{a}from"./shared.js";import"./index.js"',
      '/assets/maison.js': 'import{a}from"./shared.js"',
      '/assets/rift.js': `import{a}from"./shared.js";const s=()=>import("./rift-scene.js")`,
      '/assets/rift-scene.js': `${THREE};${FIBER}`,
      '/assets/chess.js': CHESS,
      '/assets/memoire.js': 'const g=()=>import(`./graph-runtime.js`)',
      '/assets/graph-runtime.js': THREE,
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
    '/_app/finance/': { preloads: ['/assets/finance.js'] },
    '/_app/maison/': { preloads: ['/assets/maison.js'] },
    '/_app/rift/': { preloads: ['/assets/rift.js'] },
    '/_app/chess/': { preloads: ['/assets/chess.js'] },
    '/_app/ia/memoire/': { preloads: ['/assets/memoire.js'] },
  }
  return { routes, chunks }
}

test('isolation passes when three, fiber and chess UI load only from rift and chess routes', () => {
  assert.deepEqual(findHeavyDependencyLeaks(isolationFixture({})), [])
})

test('isolation fails when the shell statically imports a heavy chunk', () => {
  const findings = findHeavyDependencyLeaks(
    isolationFixture({ '/assets/shared.js': `export const a=1;${THREE}` })
  )
  assert.deepEqual(
    findings.map(finding => [finding.scope, finding.path, finding.dependency]),
    [['shell', '/assets/shared.js', 'three']]
  )
})

test('isolation fails when Finance or Maison reach a heavy chunk, statically or lazily', () => {
  const findings = findHeavyDependencyLeaks(
    isolationFixture({
      '/assets/finance.js': `import"./chess.js"`,
      '/assets/maison.js': 'const s=()=>import("./rift-scene.js")',
    })
  )
  assert.deepEqual(
    findings.map(finding => [finding.scope, finding.dependency]),
    [
      ['/_app/finance/', 'chess-ui'],
      ['/_app/maison/', 'three'],
      ['/_app/maison/', '@react-three'],
    ]
  )
})

test('the legacy Mémoire exception allows lazy three core only', () => {
  const findings = findHeavyDependencyLeaks(
    isolationFixture({ '/assets/graph-runtime.js': `${THREE};${FIBER}` })
  )
  assert.deepEqual(
    findings.map(finding => [finding.scope, finding.dependency]),
    [['/_app/ia/memoire/', '@react-three']]
  )
  const preloaded = isolationFixture({})
  preloaded.routes['/_app/ia/memoire/'].preloads.push('/assets/graph-runtime.js')
  assert.deepEqual(
    findHeavyDependencyLeaks(preloaded).map(finding => finding.scope),
    ['/_app/ia/memoire/']
  )
})

test('checkHeavyDependencyIsolation reads the TanStack Start manifest next to the client build', async () => {
  const output = mkdtempSync(join(tmpdir(), 'bundle-isolation-'))
  mkdirSync(join(output, 'public', 'assets'), { recursive: true })
  mkdirSync(join(output, 'server'), { recursive: true })
  const { routes, chunks } = isolationFixture({ '/assets/maison.js': `import"./rift-scene.js"` })
  for (const [path, content] of chunks) writeFileSync(join(output, 'public', path), content)
  writeFileSync(
    join(output, 'server', '_tanstack-start-manifest_v-test.mjs'),
    `export const tsrStartManifest = () => (${JSON.stringify({ routes })})`
  )

  const result = await checkHeavyDependencyIsolation(join(output, 'public'))
  assert.equal(result.routeCount, Object.keys(routes).length)
  assert.deepEqual(
    result.findings.map(finding => [finding.scope, finding.path]),
    [
      ['/_app/maison/', '/assets/rift-scene.js'],
      ['/_app/maison/', '/assets/rift-scene.js'],
    ]
  )
})

test('findForbiddenClientTokens reports every server-only token with its file', () => {
  const findings = findForbiddenClientTokens([
    { path: 'a.js', content: 'const x = 1' },
    {
      path: 'b.js',
      content: 'import { createDbClient } from "@finance-os/db"; process.env.DATABASE_URL',
    },
  ])

  assert.deepEqual(
    findings.map(finding => [finding.path, finding.token]),
    [
      ['b.js', '@finance-os/db'],
      ['b.js', 'DATABASE_URL'],
    ]
  )
})

test('the denylist covers the secret-bearing environment names', () => {
  for (const token of [
    'AUTH_SESSION_SECRET',
    'APP_ENCRYPTION_KEY',
    'PRIVATE_ACCESS_TOKEN',
    'INTERNAL_SERVICE_TOKEN',
    'IBKR_FLEX_TOKEN',
    'BINANCE_SPOT_API_SECRET',
  ]) {
    assert.ok(FORBIDDEN_CLIENT_TOKENS.includes(token), `${token} must be denied`)
  }
})

test('checkClientBundle scans nested client files and passes a clean build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'client-bundle-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'assets', 'main-abc.js'), 'export const ok = true')
  writeFileSync(join(dir, 'assets', 'chunk.mjs'), 'export const alsoOk = 1')

  const result = checkClientBundle(dir)
  assert.equal(result.fileCount, 2)
  assert.deepEqual(result.findings, [])
})

test('checkClientBundle fails when the build output is missing', () => {
  assert.throws(() => checkClientBundle(join(tmpdir(), 'does-not-exist-finance-os')), /not found/)
})
