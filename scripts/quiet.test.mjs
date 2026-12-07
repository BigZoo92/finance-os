import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { format, runQuiet, summarize, DEFAULT_MATCH } from './quiet.mjs'

const run = async (t, script) => {
  const logRoot = await mkdtemp(join(tmpdir(), 'quiet-test-'))
  t.after(() => rm(logRoot, { recursive: true, force: true }))
  return runQuiet({
    command: process.execPath,
    args: ['-e', script],
    tail: 3,
    max: 5,
    match: DEFAULT_MATCH,
    logRoot,
  })
}

test('a noisy success prints a short summary and keeps the full log', async t => {
  const result = await run(t, 'for (let i = 0; i < 5000; i++) console.log("ok line " + i)')
  assert.equal(result.code, 0)
  assert.deepEqual(result.relevant, [])
  assert.equal(result.last.length, 3)
  assert.ok(format(result).split('\n').length <= 6)
  assert.match(await readFile(result.logPath, 'utf8'), /ok line 4999/)
})

test('a failure surfaces the error lines and preserves the exit code', async t => {
  const result = await run(
    t,
    'for (let i = 0; i < 2000; i++) console.log("noise " + i); console.error("Error: boom at step 7"); process.exit(3)'
  )
  assert.equal(result.code, 3)
  assert.deepEqual(result.relevant, ['Error: boom at step 7'])
})

test('repeated matches are deduplicated and capped with an omitted count', () => {
  const lines = [
    ...Array.from({ length: 3 }, () => 'error: same thing (12ms)'),
    ...Array.from({ length: 10 }, (_, i) => `error: case ${String.fromCharCode(97 + i)}`),
    'ℹ fail 0',
    '0 errors',
  ]
  const summary = summarize({ lines, max: 5, tail: 0 })
  assert.equal(summary.relevant.length, 5)
  assert.equal(summary.relevant[0], 'error: same thing (12ms)')
  assert.equal(summary.omitted, 6)
})

test('a missing command reports exit 127 instead of throwing', async t => {
  const logRoot = await mkdtemp(join(tmpdir(), 'quiet-test-'))
  t.after(() => rm(logRoot, { recursive: true, force: true }))
  const result = await runQuiet({
    command: 'definitely-not-a-command-xyz',
    args: [],
    tail: 3,
    max: 5,
    match: DEFAULT_MATCH,
    logRoot,
  })
  assert.equal(result.code, 127)
})

test('passing test names that mention failure are not reported as relevant', () => {
  const lines = [
    '✔ analyzer failure still restores files (4ms)',
    'ok 3 - handles error case',
    '(pass) error path',
  ]
  assert.deepEqual(summarize({ lines, tail: 0 }).relevant, [])
})

test('on success, warning-like lines are counted, not listed', () => {
  const text = format({
    code: 0,
    durationMs: 10,
    lineCount: 3,
    logPath: '/tmp/x.log',
    relevant: ['warn: expected'],
    omitted: 2,
    last: ['done'],
  })
  assert.match(text, /3 warning-like lines/)
  assert.doesNotMatch(text, /warn: expected/)
})

test('an explicit --match always lists its matches, even on success', () => {
  const text = format({
    code: 0,
    explicitMatch: true,
    durationMs: 1,
    lineCount: 1,
    logPath: '/tmp/x.log',
    relevant: ['FTS load failed'],
    omitted: 0,
    last: [],
  })
  assert.match(text, /FTS load failed/)
})
