import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { CI_GATES, isPathPattern, runGate } from './ci-gates.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const workflow = load(readFileSync(resolve(ROOT, '.github/workflows/ci.yml'), 'utf8'))
const release = load(readFileSync(resolve(ROOT, '.github/workflows/release.yml'), 'utf8'))
const runsOf = job => (workflow.jobs[job]?.steps ?? []).map(step => step.run ?? '')

test('gate ids are unique and every gated test path exists', () => {
  const ids = CI_GATES.map(gate => gate.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const gate of CI_GATES) {
    assert.ok(gate.runs.length > 0, gate.id)
    for (const run of gate.runs) {
      for (const path of run.paths) {
        if (isPathPattern(path)) continue
        assert.ok(existsSync(resolve(ROOT, run.cwd, path)), `${gate.id}: ${run.cwd}/${path}`)
      }
    }
  }
})

test('the workflow runs every gate, in the job that has the services it needs', () => {
  for (const gate of CI_GATES) {
    const job = gate.services ? 'integration' : 'validate'
    assert.ok(runsOf(job).includes(`pnpm ci:gate ${gate.id}`), `${job} runs ${gate.id}`)
  }
})

test('merge and deploy are blocked on every required gate', () => {
  const validate = runsOf('validate').join('\n')
  for (const command of [
    'node scripts/check-secrets.mjs',
    'pnpm install --frozen-lockfile',
    'pnpm test',
    'pnpm lint',
    'pnpm format:check',
    'pnpm docker:check',
    'pnpm db:check',
    'pnpm moon:ci',
    'pnpm check:client-bundle',
  ]) {
    assert.ok(validate.includes(command), `validate runs ${command}`)
  }
  assert.ok(runsOf('integration').some(run => run.includes('pnpm db:migrate')))
  assert.ok(runsOf('integration').some(run => run.includes('scripts/db-backup.ts drill')))
  assert.ok(runsOf('e2e-smoke').includes('pnpm test:e2e'))

  const gate = workflow.jobs['ci-gate']
  assert.equal(gate.if, 'always()')
  assert.deepEqual([...gate.needs].sort(), [
    'chess-core',
    'collector-go',
    'docker-build-smoke',
    'e2e-smoke',
    'integration',
    'ops-alerts-go',
    'validate',
  ])
  // ops-alerts runs the Go binary in production: its job is required, never optional.
  assert.equal(workflow.jobs['ops-alerts-go']['continue-on-error'], undefined)
  // The Go collector ships to production too: its job is required.
  assert.equal(workflow.jobs['collector-go']['continue-on-error'], undefined)
  // The optional Rust experiment never blocks a merge or a release.
  assert.equal(workflow.jobs.hypercube['continue-on-error'], true)
  assert.ok(!gate.needs.includes('hypercube'))

  // The release deploys nothing unless this workflow passed.
  assert.equal(release.jobs.ci.uses, './.github/workflows/ci.yml')
  assert.equal(release.jobs.prepare.needs, 'ci')
  // The Go image is published after CI and deployed only once published.
  assert.equal(release.jobs.build_and_push_ops_alerts.needs, 'prepare')
  assert.ok(release.jobs.sync_dokploy.needs.includes('build_and_push_ops_alerts'))
})

test('the integration job has PostgreSQL 16 and Neo4j 5.26 with throwaway credentials', () => {
  const job = workflow.jobs.integration
  assert.match(job.services.postgres.image, /^postgres:16/)
  assert.match(job.services.neo4j.image, /^neo4j:5\.26/)
  for (const key of ['TEST_DATABASE_URL', 'TEST_NEO4J_URL', 'TEST_NEO4J_PASSWORD']) {
    assert.ok(job.env[key], key)
  }
  assert.ok(job.env.TEST_NEO4J_PASSWORD.includes('throwaway'))
  assert.ok(job.services.neo4j.env.NEO4J_AUTH.endsWith(`/${job.env.TEST_NEO4J_PASSWORD}`))
  const drill = job.steps.find(step => step.run === 'pnpm ci:gate restore-drill')
  assert.equal(drill.env.TEST_PG_CONTAINER, '${{ job.services.postgres.id }}')
})

test('a gate runs each package with its own runner and stops at the first failure', () => {
  const calls = []
  const silent = { log() {} }
  runGate({
    id: 'pit-leakage',
    root: '/repo',
    logger: silent,
    spawn: (command, args, options) => {
      calls.push([command, args.join(' '), options.cwd])
      return { status: 0, signal: null }
    },
  })
  assert.deepEqual(calls[0], [
    'bun',
    'test src/canaries src/market/panel.test.ts src/backtest/forecast-walk-forward.test.ts src/regime/engine.test.ts',
    '/repo/packages/finance-engine',
  ])
  assert.equal(calls.length, 2)

  let spawned = 0
  assert.throws(
    () =>
      runGate({
        id: 'security',
        root: '/repo',
        logger: silent,
        spawn: () => {
          spawned += 1
          return { status: 3, signal: null }
        },
      }),
    error => error.exitCode === 3 && /gate security failed in apps\/api/.test(error.message)
  )
  assert.equal(spawned, 1)
  assert.throws(() => runGate({ id: 'nope', logger: silent }), /Unknown CI gate/)
})

test('GHCR cleanup prunes every image the release workflow publishes', () => {
  const cleanup = load(readFileSync(resolve(ROOT, '.github/workflows/ghcr-cleanup.yml'), 'utf8'))
  const pruned = new Set(cleanup.jobs.cleanup.strategy.matrix.package)
  const published = Object.values(release.jobs).flatMap(job => {
    const name = job.env?.IMAGE_NAME
    if (typeof name !== 'string') return []
    const suffix = name.replace(/^\$\{\{ needs\.prepare\.outputs\.image_base \}\}-/, '')
    return suffix === '${{ matrix.target }}' ? job.strategy.matrix.target : [suffix]
  })
  assert.ok(published.includes('collector'))
  for (const image of published) {
    assert.ok(pruned.has(`finance-os-${image}`), `ghcr-cleanup misses finance-os-${image}`)
  }
})
