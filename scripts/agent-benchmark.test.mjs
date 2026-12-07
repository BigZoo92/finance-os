import assert from 'node:assert/strict'
import test from 'node:test'
import { meanOf, parseStream, SCENARIOS, summarize, toRow } from './agent-benchmark.mjs'

const stream = (result, tools = 0) =>
  [
    ...Array.from({ length: tools }, () =>
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', name: 'Read' }] },
      })
    ),
    JSON.stringify({ type: 'result', ...result }),
  ].join('\n')

const success = {
  subtype: 'success',
  is_error: false,
  num_turns: 4,
  total_cost_usd: 0.1,
  duration_ms: 9000,
  result: 'See powens-state.ts:42, timingSafeEqual after a length check.',
  usage: {
    input_tokens: 10,
    cache_creation_input_tokens: 2000,
    cache_read_input_tokens: 30000,
    output_tokens: 400,
  },
}

test('stream parsing counts tool calls and keeps the full answer', () => {
  const { result, toolCalls } = parseStream(stream(success, 3))
  assert.equal(toolCalls, 3)
  assert.equal(result.result, success.result)
  const row = toRow({
    label: 'after',
    scenario: SCENARIOS[0],
    rep: 1,
    model: 'sonnet',
    exit: 0,
    stream: stream(success, 3),
    durationMs: 1,
    initialContext: 30000,
  })
  assert.equal(row.ok, true)
  assert.equal(row.expectHits, 2)
  assert.equal(row.answer, success.result)
})

test('failed runs are flagged and excluded from consumption means; missing values are not zeros', () => {
  const ok = toRow({
    label: 'a',
    scenario: SCENARIOS[0],
    rep: 1,
    model: 'm',
    exit: 0,
    stream: stream(success),
    durationMs: 1,
    initialContext: null,
  })
  const failed = toRow({
    label: 'a',
    scenario: SCENARIOS[1],
    rep: 1,
    model: 'm',
    exit: 0,
    stream: stream({ ...success, subtype: 'error_max_turns', is_error: true, total_cost_usd: 9 }),
    durationMs: 1,
    initialContext: null,
  })
  const missing = { ...ok, costUsd: null }
  assert.equal(failed.ok, false)
  assert.equal(meanOf([ok, failed], 'costUsd'), 0.1)
  assert.equal(meanOf([ok, missing], 'costUsd'), 0.1)
  assert.equal(meanOf([failed], 'costUsd'), null)
  assert.deepEqual(summarize([ok, failed]).a.failed, 1)
})

test('the benchmark stays proportionate: three scenarios, two configurations', () => {
  assert.equal(SCENARIOS.length, 3)
})
