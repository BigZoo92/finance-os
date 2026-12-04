import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { load } from 'js-yaml'

/**
 * infra/docker/docker-compose.dev.yml: the API and worker run on the host in
 * local dev (`pnpm dev:apps`), so every backing service they call must be
 * published on a configurable host port, and services without their own
 * authentication boundary stay on loopback.
 */
const compose = load(
  readFileSync(new URL('../infra/docker/docker-compose.dev.yml', import.meta.url), 'utf8')
)

const portsOf = name => compose.services[name]?.ports ?? []

test('PostgreSQL and Redis host ports are configurable', () => {
  assert.ok(portsOf('postgres').includes('${POSTGRES_PORT:-54322}:5432'))
  assert.ok(portsOf('redis').includes('${REDIS_PORT:-6379}:6379'))
})

test('Neo4j HTTP is published on loopback for the host API and worker', () => {
  assert.deepEqual(portsOf('neo4j'), ['127.0.0.1:${NEO4J_HTTP_PORT:-7474}:7474'])
  // Bolt stays internal: only the knowledge service, inside Compose, uses it.
  assert.ok(!portsOf('neo4j').some(port => String(port).endsWith(':7687')))
})
