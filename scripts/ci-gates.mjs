#!/usr/bin/env node
/**
 * Named merge and deploy gates (.github/workflows/ci.yml). Every gate is a
 * list of test files or folders run by their package's own runner, so a
 * gate is visible in CI by name and runs on every pull request, whatever
 * Moon's affected selection skipped. `scripts/ci-gates.test.mjs` checks that
 * every path still exists and that the workflow runs every gate, so renaming
 * a test cannot silently drop it from a gate.
 *
 *   node scripts/ci-gates.mjs <gate-id>   run one gate
 *   node scripts/ci-gates.mjs --list      list the gates
 *
 * `services` gates need the CI PostgreSQL and Neo4j (TEST_DATABASE_URL,
 * TEST_NEO4J_URL, TEST_NEO4J_PASSWORD; the restore drill also TEST_PG_CONTAINER)
 * and run in the `integration` job; the others run in `validate`.
 */
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** @typedef {{ cwd: string, runner: 'bun' | 'vitest' | 'node', paths: string[] }} GateRun */
/** @typedef {{ id: string, name: string, services: boolean, runs: GateRun[] }} Gate */

/** @type {Gate[]} */
export const CI_GATES = [
  {
    id: 'pit-leakage',
    name: 'PIT and leakage canaries',
    services: false,
    runs: [
      {
        cwd: 'packages/finance-engine',
        runner: 'bun',
        paths: [
          'src/canaries',
          'src/market/panel.test.ts',
          'src/backtest/forecast-walk-forward.test.ts',
          'src/regime/engine.test.ts',
        ],
      },
      { cwd: 'packages/db', runner: 'bun', paths: ['src/graph-projection/leakage-canary.test.ts'] },
    ],
  },
  {
    id: 'security',
    name: 'Security (auth, service token, headers, privacy guard, paper boundary, no live)',
    services: false,
    runs: [
      {
        cwd: 'apps/api',
        runner: 'bun',
        paths: [
          'src/auth',
          'src/security',
          'src/observability/logger.test.ts',
          'src/routes/dashboard/routes/paper-execution.test.ts',
          'src/routes/dashboard/domain/execution/paper-boundary.test.ts',
        ],
      },
      {
        cwd: 'packages/broker',
        runner: 'bun',
        paths: [
          'src/authorization.test.ts',
          'src/paper-guard.test.ts',
          'src/live-gate.test.ts',
          'src/types.test.ts',
        ],
      },
      {
        cwd: 'apps/worker',
        runner: 'bun',
        paths: [
          'src/intelligence/privacy-guard.test.ts',
          'src/intelligence/notification-relay.test.ts',
          'src/observability/safe-error-message.test.ts',
        ],
      },
      { cwd: 'packages/prelude', runner: 'bun', paths: ['src/logging/json-logger.test.ts'] },
      { cwd: 'apps/web', runner: 'vitest', paths: ['src/lib/security-headers.test.ts'] },
    ],
  },
  {
    id: 'ssr-privacy',
    name: 'SSR privacy (token never forwarded, no failed query dehydrated, no demo data for admin)',
    services: false,
    runs: [
      {
        cwd: 'apps/web',
        runner: 'vitest',
        paths: [
          'src/lib/api.test.ts',
          'src/lib/api-proxy.test.ts',
          'src/features/ssr-dehydration.test.ts',
          'src/features/auth-ssr.test.ts',
          'src/features/auth-session-loss.test.ts',
          'src/start.test.ts',
        ],
      },
    ],
  },
  {
    id: 'graph-reconstruction',
    name: 'Graph reconstruction (reference model, paths, Neo4j client)',
    services: false,
    runs: [
      {
        cwd: 'packages/db',
        runner: 'bun',
        paths: [
          'src/graph-projection/model.test.ts',
          'src/graph-projection/paths.test.ts',
          'src/graph-projection/neo4j-http.test.ts',
        ],
      },
      {
        cwd: 'apps/api',
        runner: 'bun',
        paths: [
          'src/routes/dashboard/domain/intelligence/graph-journal.test.ts',
          'src/routes/dashboard/routes/graph.test.ts',
        ],
      },
    ],
  },
  {
    id: 'decision-replay',
    name: 'Decision replay (deterministic engine, replay, narrative grounding)',
    services: false,
    runs: [
      { cwd: 'packages/finance-engine', runner: 'bun', paths: ['src/decision'] },
      {
        cwd: 'apps/api',
        runner: 'bun',
        paths: [
          'src/routes/dashboard/domain/advisor/replay/build-replay.test.ts',
          'src/routes/dashboard/routes/advisor-replay.test.ts',
          'src/routes/dashboard/domain/intelligence/narrative.test.ts',
        ],
      },
    ],
  },
  {
    id: 'forecast-scoring',
    name: 'Forecast scoring and governance (scores, calibration, promotion gates incl. group-sequential)',
    services: false,
    runs: [
      {
        cwd: 'packages/finance-engine',
        runner: 'bun',
        paths: ['src/evaluation', 'src/forecast', 'src/backtest/forecast-walk-forward.test.ts'],
      },
      { cwd: 'apps/worker', runner: 'bun', paths: ['src/forecasts/market-cycle.test.ts'] },
    ],
  },
  {
    id: 'simulation-invariants',
    name: 'Simulation and execution invariants (state machine, controls, broker executor)',
    services: false,
    runs: [
      { cwd: 'packages/finance-engine', runner: 'bun', paths: ['src/automation'] },
      { cwd: 'packages/broker', runner: 'bun', paths: ['src'] },
      { cwd: 'apps/api', runner: 'bun', paths: ['src/routes/dashboard/routes/simulation.test.ts'] },
    ],
  },
  {
    id: 'operations',
    name: 'Operations (production health, alert monitor, backup tooling)',
    services: false,
    runs: [
      { cwd: 'packages/db', runner: 'bun', paths: ['src/ops/production-health.test.ts'] },
      { cwd: 'apps/api', runner: 'bun', paths: ['src/routes/ops/production-health.test.ts'] },
      { cwd: 'apps/worker', runner: 'bun', paths: ['src/ops/production-health-alerts.test.ts'] },
      { cwd: '.', runner: 'node', paths: ['infra/docker/ops-alerts/monitor.test.mjs'] },
      { cwd: '.', runner: 'bun', paths: ['scripts/db-backup.test.ts'] },
    ],
  },
  // --- PostgreSQL 16 + Neo4j 5.26 (integration job) ---------------------------------------
  {
    id: 'db-integration',
    name: 'Database integration (repositories, append-only triggers, Neo4j projection)',
    services: true,
    runs: [{ cwd: 'packages/db', runner: 'bun', paths: ['src'] }],
  },
  {
    id: 'api-integration',
    name: 'API integration (decision cycle, simulation, paper journal, market intelligence)',
    services: true,
    runs: [{ cwd: 'apps/api', runner: 'bun', paths: ['.integration.test.ts'] }],
  },
  {
    id: 'worker-integration',
    name: 'Worker integration (ledger double write, registers, forecasts, knowledge)',
    services: true,
    runs: [{ cwd: 'apps/worker', runner: 'bun', paths: ['.integration.test.ts'] }],
  },
  {
    id: 'leakage-canaries-db',
    name: 'Leakage canaries through PostgreSQL and Neo4j',
    services: true,
    runs: [
      {
        cwd: 'packages/db',
        runner: 'bun',
        paths: ['src/graph-projection/leakage-canary.integration.test.ts'],
      },
      {
        cwd: 'apps/worker',
        runner: 'bun',
        paths: ['src/forecasts/leakage-canary.integration.test.ts'],
      },
    ],
  },
  {
    id: 'graph-rebuild',
    name: 'Graph rebuild from PostgreSQL into Neo4j',
    services: true,
    runs: [
      {
        cwd: 'packages/db',
        runner: 'bun',
        paths: [
          'src/graph-projection/projection.integration.test.ts',
          'src/graph-projection/world-projection.integration.test.ts',
        ],
      },
    ],
  },
  {
    id: 'restore-drill',
    name: 'Restore drill (backup, verified restore, decision chain, ledger hashes)',
    services: true,
    runs: [{ cwd: '.', runner: 'bun', paths: ['scripts/db-backup.integration.test.ts'] }],
  },
]

/** A path filter for bun (`.integration.test.ts`) is a name pattern, not a file. */
export const isPathPattern = path => path.startsWith('.') && !path.startsWith('./')

const commandOf = run => {
  switch (run.runner) {
    case 'bun':
      return { command: 'bun', args: ['test', ...run.paths] }
    case 'vitest':
      // The package's own binary: no package-manager hop (pnpm may re-verify the install first).
      return {
        command: 'node_modules/.bin/vitest',
        args: ['run', '--config', 'vitest.config.mjs', ...run.paths],
      }
    case 'node':
      return { command: process.execPath, args: ['--test', ...run.paths] }
    default:
      throw new Error(`unknown runner ${run.runner}`)
  }
}

export function runGate({
  id,
  root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  spawn = spawnSync,
  logger = console,
}) {
  const gate = CI_GATES.find(item => item.id === id)
  if (!gate) throw new Error(`Unknown CI gate: ${id}`)
  logger.log(`==> gate ${gate.id}: ${gate.name}`)
  for (const run of gate.runs) {
    const { command, args } = commandOf(run)
    logger.log(
      `${run.cwd}$ ${[command === process.execPath ? 'node' : command, ...args].join(' ')}`
    )
    const result = spawn(command, args, {
      cwd: resolve(root, run.cwd),
      stdio: 'inherit',
      env: { ...process.env, CI: 'true' },
    })
    if (result.error) throw result.error
    if (result.status !== 0) {
      const error = new Error(
        `gate ${gate.id} failed in ${run.cwd} (${result.signal ? `signal ${result.signal}` : `status ${result.status}`})`
      )
      error.exitCode = typeof result.status === 'number' && result.status > 0 ? result.status : 1
      throw error
    }
  }
  return gate
}

const main = () => {
  const [argument] = process.argv.slice(2)
  if (!argument || argument === '--list') {
    for (const gate of CI_GATES) {
      console.log(`${gate.id}${gate.services ? ' (services)' : ''}: ${gate.name}`)
    }
    return
  }
  try {
    runGate({ id: argument })
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = error?.exitCode ?? 1
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main()
