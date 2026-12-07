import assert from 'node:assert/strict'
/**
 * Switch-over gate for the Go port: runs the real Node monitor and the real Go binary against the
 * same fake probe and webhook servers, through a failure phase and a recovery phase, and requires
 * the same webhook calls (order, headers, payloads). Only the documented accepted differences are
 * normalized: timestamps, ephemeral ports and paths, measured ages (the probes answer 503, so no
 * network error text is compared).
 *
 * Needs a Go toolchain; skipped without one. Run: node --test infra/docker/ops-alerts/equivalence.test.mjs
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const here = new URL('.', import.meta.url).pathname
const hasGo = spawnSync('go', ['version'], { stdio: 'ignore' }).status === 0

const listen = handler =>
  new Promise(resolve => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => resolve(server))
  })

const waitFor = async (predicate, timeoutMs, label, describe = () => '') => {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}: ${describe()}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

/** One monitor run: 3 firing alerts while everything is down, then 3 resolutions. */
const runScenario = async command => {
  const work = mkdtempSync(join(tmpdir(), 'ops-alerts-eq-'))
  const heartbeat = join(work, 'heartbeat')
  let healthy = false
  const calls = []
  const logs = []
  const titles = () =>
    calls.map(call => call.body.embeds?.[0]?.title).join(' | ') + ' // ' + logs.join('').slice(-800)

  const probe = await listen((_request, response) => {
    response.writeHead(healthy ? 200 : 503).end()
  })
  const webhook = await listen((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      calls.push({
        method: request.method,
        contentType: request.headers['content-type'],
        auth: request.headers['x-alert-token'],
        body: JSON.parse(body),
      })
      response.writeHead(204).end()
    })
  })
  const probeUrl = `http://127.0.0.1:${probe.address().port}/health`

  const child = spawn(command[0], command.slice(1), {
    cwd: here,
    env: {
      PATH: process.env.PATH,
      ALERTS_ENABLED: 'true',
      ALERTS_POLL_INTERVAL_MS: '150',
      ALERTS_HTTP_TIMEOUT_MS: '1000',
      ALERTS_WEBHOOK_URL: `http://127.0.0.1:${webhook.address().port}/hook`,
      ALERTS_WEBHOOK_HEADERS_JSON: JSON.stringify({ 'X-Alert-Token': 'test-token' }),
      ALERTS_5XX_PROBE_URLS: probeUrl,
      ALERTS_5XX_THRESHOLD: '2',
      ALERTS_5XX_WINDOW_MS: '60000',
      ALERTS_HEALTHCHECK_URLS: probeUrl,
      ALERTS_HEALTHCHECK_FAILURE_THRESHOLD: '2',
      ALERTS_WORKER_HEARTBEAT_FILE: heartbeat,
      ALERTS_WORKER_STALE_AFTER_MS: '60000',
      ALERTS_DISK_PATHS: work,
      ALERTS_DISK_FREE_PERCENT_THRESHOLD: '0.0001',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', chunk => logs.push(String(chunk)))
  child.stderr.on('data', chunk => logs.push(String(chunk)))

  try {
    await waitFor(() => calls.length >= 3, 15_000, `3 firing alerts (${command[0]})`, titles)
    healthy = true
    writeFileSync(heartbeat, String(Date.now())) // the worker writes epoch milliseconds
    // The 5xx window keeps its events for 60 s, so only health and heartbeat resolve.
    await waitFor(() => calls.length >= 5, 15_000, `2 resolutions (${command[0]})`, titles)
    await new Promise(resolve => setTimeout(resolve, 600)) // no extra (duplicate) calls
  } finally {
    child.kill('SIGTERM')
    probe.close()
    webhook.close()
  }
  return { calls, logs: logs.join('') }
}

// Measured ages (`ageMs`, `backupAgeMs`, ...) depend on scheduling, not on behavior.
const isMeasuredAge = name => /agems$/i.test(name)

const normalize = call => {
  const text = JSON.stringify(call.body)
    .replace(/"timestamp":"[^"]+"/g, '"timestamp":"<ts>"')
    .replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>')
    .replace(/ops-alerts-eq-[A-Za-z0-9]+/g, 'ops-alerts-eq-<dir>')
  const body = JSON.parse(text)
  for (const embed of body.embeds ?? []) {
    for (const field of embed.fields ?? []) if (isMeasuredAge(field.name)) field.value = '<age>'
  }
  return { ...call, body }
}

test(
  'Go port sends the same webhook calls as the Node monitor',
  { skip: !hasGo && 'no Go toolchain' },
  async () => {
    const binDir = mkdtempSync(join(tmpdir(), 'ops-alerts-bin-'))
    const bin = join(binDir, 'ops-alerts')
    const build = spawnSync('go', ['build', '-o', bin, './cmd/ops-alerts'], {
      cwd: join(here, 'go'),
      encoding: 'utf8',
    })
    assert.equal(build.status, 0, build.stderr)

    const node = await runScenario([process.execPath, 'monitor.mjs'])
    const go = await runScenario([bin])

    assert.equal(node.calls.length, 5, node.logs)
    assert.equal(go.calls.length, node.calls.length, go.logs)
    for (const call of [...node.calls, ...go.calls]) {
      assert.equal(call.method, 'POST')
      assert.match(call.contentType ?? '', /^application\/json/)
      assert.equal(call.auth, 'test-token')
    }
    assert.deepEqual(go.calls.map(normalize), node.calls.map(normalize))
    // Secrets never reach the logs.
    assert.doesNotMatch(node.logs + go.logs, /test-token/)
  }
)
