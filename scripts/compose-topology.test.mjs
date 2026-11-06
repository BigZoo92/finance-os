import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { load } from 'js-yaml'

/**
 * docker-compose.prod.yml topology: a service that waits for another one to be
 * healthy or started talks to it, so they must share a network. The one-shot
 * `migrate` service once had no network of its own (Compose's `default`) while
 * PostgreSQL is on `finance_os_internal` only: `postgres` did not resolve, the
 * migration failed and the API never started.
 */
const compose = load(readFileSync(new URL('../docker-compose.prod.yml', import.meta.url), 'utf8'))

const networksOf = service => {
  const networks = service.networks
  if (!networks) return ['default']
  return Array.isArray(networks) ? networks : Object.keys(networks)
}

const dependenciesOf = service => {
  const dependsOn = service.depends_on ?? {}
  return Array.isArray(dependsOn)
    ? dependsOn.map(name => [name, 'service_started'])
    : Object.entries(dependsOn).map(([name, spec]) => [name, spec?.condition ?? 'service_started'])
}

test('a service shares a network with every service it waits to be healthy or started', () => {
  const problems = []
  for (const [name, service] of Object.entries(compose.services)) {
    for (const [dependency, condition] of dependenciesOf(service)) {
      // One-shot init containers (volume ownership, migrations) are only awaited.
      if (condition === 'service_completed_successfully') continue
      const target = compose.services[dependency]
      assert.ok(target, `${name} depends on an unknown service ${dependency}`)
      const shared = networksOf(service).filter(network => networksOf(target).includes(network))
      if (shared.length === 0) problems.push(`${name} -> ${dependency}`)
    }
  }
  assert.deepEqual(problems, [])
})

test('the migration runs on the network PostgreSQL listens on', () => {
  assert.ok(networksOf(compose.services.migrate).includes('finance_os_internal'))
  assert.deepEqual(networksOf(compose.services.postgres), ['finance_os_internal'])
})
