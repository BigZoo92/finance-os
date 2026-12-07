import { describe, expect, it } from 'bun:test'
import type { StructuredCompletionRequest } from '../types'
import { DETERMINISTIC_EXTRACTORS } from './deterministic'
import { extractorQualityOf, runGoldSet, scoreMultiLabel } from './gold'
import { SEC_8K_GOLD_SET } from './gold/sec-8k-events'
import { chooseLlmTier, createModelRouter } from './router'
import { classify8kItems, SEC_8K_EXTRACTOR_VERSION } from './sec-8k'
import { anchorEvidence, claimsTask, graphQueryPlanTask, marketReturnQuantilesTask } from './tasks'
import type { ExtractionCacheStore, ExtractionDocument, StructuredClient } from './types'

const memoryCache = () => {
  const entries = new Map<string, { output: unknown; status: 'ok' | 'invalid' | 'refused' }>()
  const calls: Array<Parameters<ExtractionCacheStore['logCall']>[0]> = []
  const store: ExtractionCacheStore = {
    keyOf: input =>
      JSON.stringify([
        input.documentSha256,
        input.task,
        input.extractorVersion,
        input.schemaVersion,
        input.modelId,
      ]),
    get: async key => entries.get(key) ?? null,
    put: async input => {
      const key = store.keyOf(input)
      if (!entries.has(key)) entries.set(key, { output: input.output, status: input.status })
    },
    logCall: async input => {
      calls.push(input)
    },
  }
  return { store, entries, calls }
}

const usage = (inputTokens: number, outputTokens: number) => ({
  provider: 'mock' as const,
  model: 'fake',
  feature: 'test',
  endpointType: 'fake',
  status: 'completed' as const,
  inputTokens,
  outputTokens,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  batch: false,
  latencyMs: 12,
  requestId: null,
  responseId: null,
  pricingVersion: 'test',
  estimatedCostUsd: 0.0021,
  estimatedCostEur: 0.002,
  usdToEurRate: 0.92,
  rawUsage: null,
})

/** A fake model: answers with `respond(request)` and counts its calls. */
const fakeClient = (respond: (request: StructuredCompletionRequest) => unknown) => {
  const requests: StructuredCompletionRequest[] = []
  const client: StructuredClient = {
    runStructured: async <TOutput>(request: StructuredCompletionRequest) => {
      requests.push(request)
      return { output: respond(request) as TOutput, usage: usage(800, 120) }
    },
  }
  return { client, requests }
}

const NEWS: ExtractionDocument = {
  sha256: 'doc-news-1',
  kind: 'news',
  text: 'Acme Corp said on Monday that Widget Ltd supplies 40% of its batteries. Acme is incorporated in Delaware.',
}

describe('8-K classifier', () => {
  it('maps items to events, skips exhibits and flags amendments, legacy and unknown codes', () => {
    expect(classify8kItems({ form: '8-K', items: '2.02,9.01' }).events.map(e => e.type)).toEqual([
      'results_of_operations',
    ])
    const amended = classify8kItems({ form: '8-K/A', items: '5.02' })
    expect(amended).toMatchObject({ amendment: true, events: [{ item: '5.02' }] })
    expect(classify8kItems({ form: '8-K', items: '12' }).events[0]).toMatchObject({
      item: '2.02',
      legacy: true,
    })
    expect(classify8kItems({ form: '8-K', items: '10.01' })).toMatchObject({
      events: [],
      unknownItems: ['10.01'],
    })
    expect(classify8kItems({ form: '10-K', items: '2.02' }).currentReport).toBe(false)
  })

  it('is measured on a committed gold set of at least 30 labelled examples', async () => {
    expect(SEC_8K_GOLD_SET.length).toBeGreaterThanOrEqual(30)
    expect(new Set(SEC_8K_GOLD_SET.map(example => example.id)).size).toBe(SEC_8K_GOLD_SET.length)
    const score = await runGoldSet(SEC_8K_GOLD_SET, async example =>
      classify8kItems({ form: example.form, items: example.items }).events.map(event => event.type)
    )
    // Measured: every predicted event is right; the one miss is the report without items metadata.
    expect(score).toMatchObject({
      examples: 40,
      scored: 40,
      abstained: 0,
      truePositives: 41,
      falsePositives: 0,
      falseNegatives: 1,
      precision: 1,
    })
    expect(score.recall).toBeCloseTo(41 / 42, 10)
    expect(score.errors).toEqual([{ id: 'g33', missing: ['other_event'], extra: [] }])
    expect(
      extractorQualityOf({
        extractorVersion: SEC_8K_EXTRACTOR_VERSION,
        predicate: 'AFFECTS',
        score,
      })
    ).toEqual({
      extractorVersion: SEC_8K_EXTRACTOR_VERSION,
      predicate: 'AFFECTS',
      precision: 1,
      sampleSize: 40,
    })
  })

  it('scores a model tier on the same gold set, and counts abstentions apart', async () => {
    const abstaining = await runGoldSet(SEC_8K_GOLD_SET, async () => null)
    expect(abstaining).toMatchObject({ scored: 0, abstained: 40, precision: null, recall: null })
    const { store } = memoryCache()
    // A fake model that labels everything "other_event", quoting the first words of the text.
    const { client } = fakeClient(request => {
      const text = request.userPrompt.split('\n')[1] ?? ''
      return {
        events: [
          { type: 'other_event', evidence: { quote: text.slice(0, 40), start: 0, end: 40 } },
        ],
      }
    })
    const router = createModelRouter({
      cache: store,
      tiers: { cheap: { provider: 'mock', model: 'fake', client } },
    })
    const score = await runGoldSet(SEC_8K_GOLD_SET, async example => {
      const outcome = await router.extract<{ events: Array<{ type: string }> }>('sec_8k_events', {
        sha256: `gold:${example.id}`,
        kind: 'sec_filing',
        text: example.text,
      })
      return outcome.status === 'ok' ? outcome.output.events.map(event => event.type) : null
    })
    expect(score.scored).toBe(40)
    expect(score.precision).toBeLessThan(0.2)
  })
})

describe('evidence anchoring', () => {
  it('keeps matching offsets, corrects wrong ones, rejects absent or ambiguous quotes', () => {
    const quote = 'Widget Ltd supplies 40% of its batteries'
    const at = NEWS.text.indexOf(quote)
    expect(anchorEvidence(NEWS.text, { quote, start: at, end: 0 })).toEqual({
      quote,
      start: at,
      end: at + quote.length,
    })
    expect(anchorEvidence(NEWS.text, { quote, start: 3, end: 9 })?.start).toBe(at)
    expect(
      anchorEvidence(NEWS.text, { quote: 'Widget Ltd supplies 90% of its batteries', start: at })
    ).toBeNull()
    expect(anchorEvidence('abc abcdefgh abcdefgh', { quote: 'abcdefgh', start: 99 })).toBeNull()
  })
})

describe('model router', () => {
  it('picks a tier per task and document', () => {
    expect(chooseLlmTier('claims', NEWS)).toBe('cheap')
    expect(chooseLlmTier('claims', { ...NEWS, text: 'x'.repeat(7000) })).toBe('medium')
    expect(chooseLlmTier('supply_chain', NEWS)).toBe('medium')
    expect(chooseLlmTier('contradiction', NEWS)).toBe('frontier')
  })

  it('runs the deterministic extractor first, through the cache', async () => {
    const { store, calls } = memoryCache()
    const router = createModelRouter({ cache: store, deterministic: DETERMINISTIC_EXTRACTORS })
    const filing: ExtractionDocument = {
      sha256: 'filing-1',
      kind: 'sec_filing',
      text: '8-K',
      fields: { form: '8-K', items: '2.02,9.01' },
    }
    const first = await router.extract('sec_8k_events', filing)
    const again = await router.extract('sec_8k_events', filing)
    expect(first).toMatchObject({ status: 'ok', tier: 'deterministic', cacheHit: false })
    expect(again).toMatchObject({ status: 'ok', tier: 'deterministic', cacheHit: true })
    expect(calls.map(call => [call.tier, call.cacheHit, call.costUsd])).toEqual([
      ['deterministic', false, 0],
      ['deterministic', true, 0],
    ])
  })

  it('returns not_configured without a model, and invents nothing', async () => {
    const { store, calls, entries } = memoryCache()
    const router = createModelRouter({ cache: store })
    for (const task of ['claims', 'supply_chain', 'guidance_change', 'contradiction'] as const) {
      expect(await router.extract(task, NEWS)).toMatchObject({ status: 'not_configured', task })
    }
    expect(calls).toEqual([])
    expect(entries.size).toBe(0)
  })

  it('validates, caches and logs a model answer; identical documents are never sent twice', async () => {
    const { store, calls } = memoryCache()
    const { client, requests } = fakeClient(() => ({
      claims: [
        {
          subject: { type: 'LegalEntity', name: 'Widget Ltd', identifiers: [] },
          predicate: 'SUPPLIES',
          object: { type: 'LegalEntity', name: 'Acme Corp', identifiers: [] },
          value: 0.4,
          evidence: { quote: 'Widget Ltd supplies 40% of its batteries', start: 0, end: 0 },
        },
        {
          subject: { type: 'LegalEntity', name: 'Acme Corp', identifiers: [] },
          predicate: 'DOMICILED_IN',
          object: { type: 'Country', name: 'United States', identifiers: [] },
          value: null,
          evidence: { quote: 'Acme is incorporated in Delaware', start: 0, end: 0 },
        },
        {
          subject: { type: 'LegalEntity', name: 'Acme Corp', identifiers: [] },
          predicate: 'DOMICILED_IN',
          object: { type: 'Country', name: 'France', identifiers: [] },
          value: null,
          evidence: { quote: 'Acme is incorporated in France', start: 0, end: 0 },
        },
      ],
    }))
    const router = createModelRouter({
      cache: store,
      tiers: { cheap: { provider: 'mock', model: 'fake', client } },
    })
    const first = await router.extract<{ claims: unknown[] }>('claims', NEWS, {
      requestId: 'req-1',
    })
    expect(first.status).toBe('ok')
    if (first.status !== 'ok') return
    // SUPPLIES is not a claims-task predicate; the France quote is not in the document.
    expect(first.output.claims).toHaveLength(1)
    expect(first.rejected).toEqual([
      'claims[0]: predicate not allowed',
      'claims[2]: evidence not found verbatim in the document',
    ])
    const again = await router.extract('claims', NEWS)
    expect(again).toMatchObject({ status: 'ok', cacheHit: true })
    expect(requests).toHaveLength(1)
    expect(requests[0]?.schemaName).toBe(claimsTask.schemaName)
    expect(
      calls.map(call => [call.modelId, call.cacheHit, call.inputTokens, call.costUsd, call.outcome])
    ).toEqual([
      ['mock:fake', false, 800, 0.0021, 'ok'],
      ['mock:fake', true, 0, 0, 'ok'],
    ])
    expect(calls[0]?.requestId).toBe('req-1')
  })

  it('caches an invalid answer, never caches a failed call, and honours the budget gate', async () => {
    const { store, calls } = memoryCache()
    const invalid = fakeClient(() => ({ nonsense: true }))
    const router = createModelRouter({
      cache: store,
      tiers: { cheap: { provider: 'mock', model: 'fake', client: invalid.client } },
    })
    expect(await router.extract('claims', NEWS)).toMatchObject({
      status: 'invalid',
      errors: ['missing list claims'],
    })
    expect(await router.extract('claims', NEWS)).toMatchObject({
      status: 'invalid',
      cacheHit: true,
    })
    expect(invalid.requests).toHaveLength(1)

    let attempts = 0
    const failing: StructuredClient = {
      runStructured: async () => {
        attempts += 1
        throw new Error('ANTHROPIC_HTTP_529')
      },
    }
    const flaky = createModelRouter({
      cache: store,
      tiers: { medium: { provider: 'anthropic', model: 'claude-sonnet-4-6', client: failing } },
    })
    expect(await flaky.extract('supply_chain', NEWS)).toMatchObject({
      status: 'failed',
      errorCode: 'ANTHROPIC_HTTP_529',
    })
    expect(await flaky.extract('supply_chain', NEWS)).toMatchObject({ status: 'failed' })
    expect(attempts).toBe(2)
    expect(calls.at(-1)?.outcome).toBe('failed:ANTHROPIC_HTTP_529')

    const blocked = createModelRouter({
      cache: store,
      tiers: { frontier: { provider: 'mock', model: 'fake', client: invalid.client } },
      budget: async () => ({ blocked: true, reasons: ['daily_budget_exceeded'] }),
    })
    expect(await blocked.extract('contradiction', NEWS)).toMatchObject({
      status: 'budget_blocked',
      reasons: ['daily_budget_exceeded'],
    })
    expect(invalid.requests).toHaveLength(1)
  })

  it('scores multi-label predictions per label', () => {
    const score = scoreMultiLabel(
      [
        { id: 'a', labels: ['x', 'y'] },
        { id: 'b', labels: [] },
      ],
      new Map([
        ['a', ['x']],
        ['b', ['z']],
      ])
    )
    expect(score).toMatchObject({
      truePositives: 1,
      falsePositives: 1,
      falseNegatives: 1,
      precision: 0.5,
      recall: 0.5,
    })
    expect(score.perLabel.map(label => label.label)).toEqual(['x', 'y', 'z'])
  })
})

describe('market return quantiles task', () => {
  const document: ExtractionDocument = { sha256: 'x', kind: 'market_context', text: 'context' }
  const answer = { q05: -0.12, q25: -0.03, q50: 0.01, q75: 0.05, q95: 0.14, rationale: 'ok' }

  it('accepts strictly increasing, bounded quantiles and routes them to the medium tier', () => {
    expect(marketReturnQuantilesTask.validate(answer, document)).toMatchObject({
      ok: true,
      value: answer,
    })
    expect(chooseLlmTier('market_return_quantiles', document)).toBe('medium')
  })

  it('rejects crossing, non-finite or impossible quantiles', () => {
    for (const bad of [
      { ...answer, q25: -0.2 },
      { ...answer, q50: Number.NaN },
      { ...answer, q05: -1.2 },
      { ...answer, q95: 12 },
      'not an object',
    ]) {
      expect(marketReturnQuantilesTask.validate(bad, document).ok).toBe(false)
    }
  })
})

describe('graph query plan task', () => {
  const document: ExtractionDocument = { sha256: 'q', kind: 'question', text: 'Question: …' }

  it('checks only the shape; the ontology validates the plan later', () => {
    expect(
      graphQueryPlanTask.validate(
        {
          abstain: false,
          reason: 'one hop',
          plan: { kind: 'objects', subject: 'x', predicate: 'TRACKS' },
        },
        document
      )
    ).toMatchObject({ ok: true, value: { abstain: false, plan: { kind: 'objects' } } })
    expect(
      graphQueryPlanTask.validate({ abstain: true, reason: 'provenance', plan: {} }, document)
    ).toMatchObject({ ok: true, value: { abstain: true, plan: null } })
    expect(graphQueryPlanTask.validate({ abstain: false, plan: 'MATCH (n)' }, document)).toEqual({
      ok: false,
      errors: ['plan must be an object'],
    })
    expect(graphQueryPlanTask.validate('plan', document)).toMatchObject({ ok: false })
  })

  it('routes to the medium tier', () => {
    expect(chooseLlmTier('graph_query_plan', document)).toBe('medium')
  })
})
