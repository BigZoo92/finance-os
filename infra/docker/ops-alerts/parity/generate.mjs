// Cross-language contract for the ops-alerts decision logic. The Node library is the
// oracle: this script evaluates it on fixed inputs and `cases.json` stores the result.
// monitor.test.mjs fails when the library drifts from cases.json; the Go port's tests
// (go/internal/alerts) fail when the port disagrees with it.
//
//   node infra/docker/ops-alerts/parity/generate.mjs > infra/docker/ops-alerts/parity/cases.json
//   pnpm exec oxfmt infra/docker/ops-alerts/parity/cases.json
//
// Non-finite numbers travel as the strings "NaN" and "Infinity" (JSON has no literal).

import {
  buildAlertPayload,
  evaluateBackupStatus,
  evaluateDiskFreePercent,
  evaluateWorkerHeartbeat,
  formatPercent,
  is5xxBurstActive,
  parseBackupStatus,
  parseBooleanEnv,
  parseHeaderEntries,
  parsePositiveNumberEnv,
  register5xxEvent,
} from '../monitor-lib.mjs'

const num = value => (value === 'NaN' ? Number.NaN : value === 'Infinity' ? Infinity : value)
const out = value => (typeof value === 'number' && !Number.isFinite(value) ? String(value) : value)

const NOW = Date.parse('2026-12-07T12:00:00.000Z')
const HOUR = 3_600_000

export const buildParityCases = () => ({
  booleanEnv: [
    [null, false],
    ['', true],
    ['1', false],
    ['TRUE', false],
    [' yes ', false],
    ['on', false],
    ['0', true],
    ['off', true],
    ['no', true],
    ['maybe', true],
    ['maybe', false],
  ].map(([value, fallback]) => ({ value, fallback, expected: parseBooleanEnv(value, fallback) })),

  positiveNumberEnv: [
    '30000',
    '',
    null,
    '0',
    '-3',
    'abc',
    '1e3',
    ' 42 ',
    '0x10',
    'Infinity',
    '12.5',
    '5.',
    '+7',
    '.5',
  ].map(value => ({ value, fallback: 5, expected: parsePositiveNumberEnv(value ?? undefined, 5) })),

  fiveXx: (() => {
    const windowMs = 60_000
    const threshold = 2
    const events = [
      { now: 0, status: 200 },
      { now: 1_000, status: 503 },
      { now: 2_000, status: 0 },
      { now: 30_000, status: 500 },
      { now: 61_500, status: 502 },
      { now: 125_000, status: 404 },
    ]
    let timestamps = []
    return {
      windowMs,
      threshold,
      steps: events.map(event => {
        timestamps = register5xxEvent(timestamps, event.now, windowMs, event.status)
        return {
          ...event,
          timestamps: [...timestamps],
          active: is5xxBurstActive(timestamps, event.now, windowMs, threshold),
        }
      }),
    }
  })(),

  heartbeat: [
    { heartbeat: 'NaN', staleAfterMs: 120_000 },
    { heartbeat: NOW - 1_000, staleAfterMs: 120_000 },
    { heartbeat: NOW - 120_000, staleAfterMs: 120_000 },
    { heartbeat: NOW - 120_001, staleAfterMs: 120_000 },
    { heartbeat: 0, staleAfterMs: 120_000 },
  ].map(input => ({
    now: NOW,
    ...input,
    expected: evaluateWorkerHeartbeat({
      now: NOW,
      heartbeatTimestamp: num(input.heartbeat),
      staleAfterMs: input.staleAfterMs,
    }),
  })),

  disk: ['NaN', 'Infinity', 0, 9.99, 10, 10.01, 50].map(freePercent => ({
    freePercent,
    thresholdPercent: 10,
    expected: evaluateDiskFreePercent({ freePercent: num(freePercent), thresholdPercent: 10 }),
  })),

  backup: [
    null,
    {},
    { latestBackup: { completedAt: 'not a date' } },
    { latestBackup: { completedAt: '2026-12-05T12:00:00.000Z' } },
    { latestBackup: { completedAt: '2026-12-07T02:00:00.000Z' } },
    {
      latestBackup: { completedAt: '2026-12-07T02:00:00.000Z' },
      latestVerify: { completedAt: '2026-12-06T03:00:00.000Z', passed: false },
    },
    {
      latestBackup: { completedAt: '2026-12-07T02:00:00Z' },
      latestVerify: { completedAt: '2026-11-20T03:00:00.000Z', passed: true },
    },
    {
      latestBackup: { completedAt: '2026-12-07T02:00:00.000Z' },
      latestVerify: { completedAt: '2026-12-06T03:00:00.000Z', passed: 'yes' },
    },
    {
      latestBackup: { completedAt: '2026-12-07T02:00:00.000Z' },
      latestVerify: { completedAt: '2026-12-06T03:00:00.000Z', passed: true },
    },
  ].map(status => ({
    now: NOW,
    status,
    backupMaxAgeMs: 26 * HOUR,
    verifyMaxAgeMs: 8 * 24 * HOUR,
    expected: evaluateBackupStatus({
      now: NOW,
      status,
      backupMaxAgeMs: 26 * HOUR,
      verifyMaxAgeMs: 8 * 24 * HOUR,
    }),
  })),

  parseBackupStatus: ['{"a":1}', '{}', '[]', 'null', '"x"', 'not json', '42'].map(raw => ({
    raw,
    expected: parseBackupStatus(raw),
  })),

  formatPercent: ['NaN', 0, 0.25, 0.75, 1.15, 12.345, 99.95, 100, 33.333333, 2.05].map(value => ({
    value,
    expected: formatPercent(num(value)),
  })),

  payload: [
    {
      status: 'triggered',
      family: '5xx_burst',
      severity: 'warning',
      summary: '3 reponses 5xx observees sur 5 min',
      timestamp: '2026-12-07T12:00:00.000Z',
      details: [
        ['threshold', 3],
        ['windowMs', 300000],
        ['ratio', 12.5],
        ['empty', ''],
        ['missing', null],
        ['enabled', true],
        [
          'probes',
          [
            {
              url: 'http://web:3000/api/x?range=30d&a=<b>',
              ok: false,
              statusCode: null,
              error: 'boom',
            },
          ],
        ],
        ['long', 'é'.repeat(1100)],
      ],
    },
    {
      status: 'resolved',
      family: 'disk_low',
      severity: 'critical',
      summary: 'Espace disque revenu a la normale sur /mnt/postgres',
      timestamp: '2026-12-07T12:00:00.000Z',
      details: Array.from({ length: 30 }, (_, index) => [`detail_${index}`, index]),
    },
    {
      status: 'triggered',
      family: 'custom',
      severity: 'unknown',
      summary: 'x'.repeat(5000),
      timestamp: '2026-12-07T12:00:00.000Z',
      details: [],
    },
  ].map(input => ({
    ...input,
    expected: buildAlertPayload({ ...input, details: Object.fromEntries(input.details) }),
  })),

  headers: [
    '',
    '   ',
    '{"Authorization":"Bearer secret","Empty":"","Num":5,"X-Team":"ops"}',
    'not json {secret}',
    '[1]',
    '"str"',
    'null',
  ].map(raw => {
    try {
      return { raw, expected: { headers: parseHeaderEntries(raw) } }
    } catch (error) {
      return { raw, expected: { error: error.message } }
    }
  }),
})

const serialize = value => JSON.stringify(value, (_key, inner) => out(inner), 2)

export const renderParityCases = () => `${serialize(buildParityCases())}\n`

if (import.meta.url === `file://${process.argv[1]}`) process.stdout.write(renderParityCases())
