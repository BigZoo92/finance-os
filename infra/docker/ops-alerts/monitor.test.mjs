import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  buildAlertPayload,
  evaluateBackupStatus,
  evaluateDiskFreePercent,
  evaluateWorkerHeartbeat,
  is5xxBurstActive,
  isHealthcheckAlertActive,
  nextConsecutiveFailures,
  parseBackupStatus,
  parseBooleanEnv,
  parseHeaderEntries,
  parsePositiveNumberEnv,
  postWebhook,
  register5xxEvent,
} from './monitor-lib.mjs'
import { renderParityCases } from './parity/generate.mjs'

test('register5xxEvent tracks only 5xx responses inside the rolling window', () => {
  const windowMs = 60_000
  const base = 1_000_000

  let events = []
  events = register5xxEvent(events, base, windowMs, 502)
  events = register5xxEvent(events, base + 10_000, windowMs, 200)
  events = register5xxEvent(events, base + 20_000, windowMs, 503)
  events = register5xxEvent(events, base + 30_000, windowMs, 500)

  assert.equal(events.length, 3)
  assert.equal(is5xxBurstActive(events, base + 30_000, windowMs, 3), true)
  assert.equal(is5xxBurstActive(events, base + 95_000, windowMs, 3), false)
})

test('nextConsecutiveFailures resets to zero after a healthy probe', () => {
  assert.equal(nextConsecutiveFailures(0, false), 1)
  assert.equal(nextConsecutiveFailures(1, false), 2)
  assert.equal(nextConsecutiveFailures(2, true), 0)
  assert.equal(isHealthcheckAlertActive(2, 2), true)
  assert.equal(isHealthcheckAlertActive(1, 2), false)
})

test('evaluateWorkerHeartbeat detects stale and missing heartbeat files', () => {
  assert.deepEqual(
    evaluateWorkerHeartbeat({
      now: 120_000,
      heartbeatTimestamp: Number.NaN,
      staleAfterMs: 30_000,
    }),
    {
      active: true,
      reason: 'missing_or_invalid_timestamp',
      ageMs: null,
    }
  )

  assert.deepEqual(
    evaluateWorkerHeartbeat({
      now: 120_000,
      heartbeatTimestamp: 60_000,
      staleAfterMs: 30_000,
    }),
    {
      active: true,
      reason: 'stale_heartbeat',
      ageMs: 60_000,
    }
  )

  assert.deepEqual(
    evaluateWorkerHeartbeat({
      now: 120_000,
      heartbeatTimestamp: 100_000,
      staleAfterMs: 30_000,
    }),
    {
      active: false,
      reason: 'healthy',
      ageMs: 20_000,
    }
  )
})

test('evaluateDiskFreePercent detects low free capacity and missing stats', () => {
  assert.deepEqual(evaluateDiskFreePercent({ freePercent: 8, thresholdPercent: 10 }), {
    active: true,
    reason: 'low_disk_free_percent',
  })

  assert.deepEqual(evaluateDiskFreePercent({ freePercent: Number.NaN, thresholdPercent: 10 }), {
    active: true,
    reason: 'missing_disk_metric',
  })

  assert.deepEqual(evaluateDiskFreePercent({ freePercent: 12, thresholdPercent: 10 }), {
    active: false,
    reason: 'healthy',
  })
})

test('env parsers preserve sane fallbacks', () => {
  assert.equal(parseBooleanEnv('true', false), true)
  assert.equal(parseBooleanEnv('off', true), false)
  assert.equal(parseBooleanEnv('invalid', true), true)

  assert.equal(parsePositiveNumberEnv('15000', 1), 15000)
  assert.equal(parsePositiveNumberEnv('-1', 7), 7)
  assert.equal(parsePositiveNumberEnv('nope', 7), 7)
})

test('buildAlertPayload produces a Discord-compatible embed for a triggered alert', () => {
  const payload = buildAlertPayload({
    status: 'triggered',
    family: 'worker_stalled',
    severity: 'critical',
    summary: 'worker stale',
    details: { staleAfterMs: 120_000 },
    timestamp: '2026-03-23T00:00:00.000Z',
  })

  assert.equal(payload.embeds.length, 1)
  const embed = payload.embeds[0]
  assert.match(embed.title, /\[TRIGGERED\] worker_stalled/)
  assert.equal(embed.description, 'worker stale')
  assert.equal(embed.color, 0xed4245)
  assert.equal(embed.timestamp, '2026-03-23T00:00:00.000Z')
  assert.equal(embed.footer.text, 'finance-os')
  const severityField = embed.fields.find(f => f.name === 'Severity')
  assert.equal(severityField.value, 'critical')
  const staleField = embed.fields.find(f => f.name === 'staleAfterMs')
  assert.equal(staleField.value, '120000')
})

test('buildAlertPayload uses the resolved color when status is resolved', () => {
  const payload = buildAlertPayload({
    status: 'resolved',
    family: 'worker_stalled',
    severity: 'critical',
    summary: 'worker back online',
    details: {},
    timestamp: '2026-03-23T00:01:00.000Z',
  })

  assert.equal(payload.embeds[0].color, 0x57f287)
  assert.match(payload.embeds[0].title, /\[RESOLVED\]/)
})

test('evaluateBackupStatus alerts on a missing, old or failed backup or restore verification', () => {
  const now = Date.parse('2026-10-21T12:00:00.000Z')
  const hoursAgo = hours => new Date(now - hours * 3_600_000).toISOString()
  const limits = { now, backupMaxAgeMs: 26 * 3_600_000, verifyMaxAgeMs: 8 * 86_400_000 }
  const status = (backupHours, verifyHours, passed = true) => ({
    format: 'finance-os-backup-status/1',
    latestBackup: {
      completedAt: hoursAgo(backupHours),
      dumpFile: 'a.dump',
      database: 'finance_os',
    },
    ...(verifyHours === null
      ? {}
      : { latestVerify: { completedAt: hoursAgo(verifyHours), dumpFile: 'a.dump', passed } }),
  })

  assert.equal(evaluateBackupStatus({ ...limits, status: status(5, 30) }).active, false)
  assert.equal(
    evaluateBackupStatus({ ...limits, status: null }).reason,
    'missing_or_invalid_status'
  )
  assert.equal(evaluateBackupStatus({ ...limits, status: status(30, 30) }).reason, 'stale_backup')
  assert.equal(
    evaluateBackupStatus({ ...limits, status: status(5, null) }).reason,
    'no_restore_verification'
  )
  assert.equal(
    evaluateBackupStatus({ ...limits, status: status(5, 1, false) }).reason,
    'restore_verification_failed'
  )
  assert.equal(
    evaluateBackupStatus({ ...limits, status: status(5, 24 * 9) }).reason,
    'stale_restore_verification'
  )
  assert.equal(evaluateBackupStatus({ ...limits, status: {} }).reason, 'no_backup_recorded')
})

test('parseBackupStatus refuses anything but a JSON object', () => {
  assert.equal(parseBackupStatus('not json'), null)
  assert.equal(parseBackupStatus('[1]'), null)
  assert.deepEqual(parseBackupStatus('{"format":"finance-os-backup-status/1"}'), {
    format: 'finance-os-backup-status/1',
  })
})

test('parseHeaderEntries never echoes a malformed headers value (it may hold a secret)', () => {
  const secret = 'Bearer sk-live-0123456789'
  for (const raw of [
    `{"Authorization": "${secret}"`,
    `Authorization: ${secret}`,
    `["${secret}"]`,
  ]) {
    assert.throws(
      () => parseHeaderEntries(raw),
      error =>
        error instanceof Error &&
        !error.message.includes('sk-live') &&
        !error.message.includes(secret)
    )
  }
  assert.deepEqual(parseHeaderEntries('{"Authorization":"x","Empty":"","N":1}'), {
    Authorization: 'x',
  })
  assert.deepEqual(parseHeaderEntries('  '), {})
})

test('postWebhook gives up on a hanging receiver after the timeout', async () => {
  const hanging = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason))
    })
  const started = Date.now()
  await assert.rejects(
    postWebhook({
      url: 'https://hooks.invalid/x',
      headers: {},
      payload: { a: 1 },
      timeoutMs: 50,
      fetchImpl: hanging,
    }),
    error => error instanceof Error && error.name === 'TimeoutError'
  )
  assert.ok(Date.now() - started < 2_000)
})

test('postWebhook sends JSON with the configured headers and reports a non-2xx answer', async () => {
  const calls = []
  const answer = status => async (url, init) => {
    calls.push({ url, init })
    return new Response(null, { status })
  }
  await postWebhook({
    url: 'https://hooks.invalid/ok',
    headers: { Authorization: 'x' },
    payload: { a: 1 },
    timeoutMs: 1_000,
    fetchImpl: answer(204),
  })
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers.Authorization, 'x')
  assert.equal(calls[0].init.body, '{"a":1}')
  assert.ok(calls[0].init.signal instanceof AbortSignal)
  await assert.rejects(
    postWebhook({
      url: 'https://hooks.invalid/ko',
      headers: {},
      payload: {},
      timeoutMs: 1_000,
      fetchImpl: answer(500),
    }),
    /webhook returned 500/
  )
})

test('parity/cases.json matches this library (the Go port is tested against it)', () => {
  const committed = readFileSync(new URL('./parity/cases.json', import.meta.url), 'utf8')
  assert.deepEqual(
    JSON.parse(renderParityCases()),
    JSON.parse(committed),
    'regenerate: node infra/docker/ops-alerts/parity/generate.mjs > infra/docker/ops-alerts/parity/cases.json && pnpm exec oxfmt infra/docker/ops-alerts/parity/cases.json'
  )
})
