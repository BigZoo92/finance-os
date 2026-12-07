#!/usr/bin/env bun
import { llmTierBindings } from '../../apps/worker/src/knowledge/pipeline'
/**
 * Real-service check of the model tiers, one call per provider, on the
 * language-model challenger's task: the context is built from the
 * point-in-time panel of the database given (crypto:BTC, 7 days). Prints the
 * outcome status, model, latency, cost and the validated quantiles; never a
 * key. The router's cache is in memory, so nothing is written.
 *
 * Usage: DATABASE_URL=… bun --env-file=.env scripts/qualification/llm-ping.ts [--provider=anthropic|openai|both]
 */
import { createModelRouter, type MarketReturnQuantiles } from '../../packages/ai/src/extraction'
import { createDbClient } from '../../packages/db/src/client'
import { createMarketDataRepository } from '../../packages/db/src/market-data/repository'
import { marketContextOf } from '../../packages/finance-engine/src/forecast/market/models/llm'
import { createMarketIndex } from '../../packages/finance-engine/src/market/panel'

const provider =
  process.argv.find(arg => arg.startsWith('--provider='))?.slice('--provider='.length) ?? 'both'
const databaseUrl = process.env.DATABASE_URL_RESEARCH ?? process.env.QUALIFICATION_DATABASE_URL
if (!databaseUrl) {
  console.log('QUALIFICATION_DATABASE_URL is required (a database with market data)')
  process.exit(2)
}
const client = createDbClient(databaseUrl)
try {
  const store = await createMarketDataRepository(client.db).loadMarketStore({
    fxPairs: [{ base: 'EUR', quote: 'USD' }],
  })
  const panel = createMarketIndex(store).panelAt(new Date().toISOString(), 'replay')
  const context = marketContextOf(panel, 'crypto:BTC', { sessions: 7, label: '7d' })
  if (!context) throw new Error('no context for crypto:BTC (history too short?)')
  const memory = new Map<string, { output: unknown; status: 'ok' | 'invalid' | 'refused' }>()
  const cache = {
    keyOf: (input: object) => JSON.stringify(input),
    get: async (key: string) => memory.get(key) ?? null,
    put: async (input: { output: unknown; status: 'ok' | 'invalid' | 'refused' } & object) => {
      memory.set(JSON.stringify(input), { output: input.output, status: input.status })
    },
    logCall: async (input: {
      costUsd: number
      latencyMs: number
      modelId: string
      outcome: string
    }) => {
      console.log(
        `  call: model ${input.modelId}, outcome ${input.outcome}, ${input.latencyMs} ms, $${input.costUsd.toFixed(5)}`
      )
    },
  }
  const runs: Array<['anthropic' | 'openai', Parameters<typeof llmTierBindings>[0]]> = []
  const usdToEurRate = 0.92
  if (provider !== 'openai') {
    runs.push(['anthropic', { anthropicApiKey: process.env.AI_ANTHROPIC_API_KEY, usdToEurRate }])
  }
  if (provider !== 'anthropic') {
    runs.push(['openai', { openAiApiKey: process.env.AI_OPENAI_API_KEY, usdToEurRate }])
  }
  for (const [name, config] of runs) {
    const tiers = llmTierBindings(config)
    if (Object.keys(tiers).length === 0) {
      console.log(`${name}: no key`)
      continue
    }
    const router = createModelRouter({ cache: cache, tiers })
    const outcome = await router.extract<MarketReturnQuantiles>(
      'market_return_quantiles',
      { sha256: `${name}:${context.sha256}`, kind: 'market_context', text: context.text },
      { requestId: 'qualification-llm-ping' }
    )
    console.log(`${name}: ${outcome.status}`)
    if (outcome.status === 'ok') {
      const { q05, q25, q50, q75, q95 } = outcome.output
      console.log(
        `  quantiles of the 7-day simple return: ${[q05, q25, q50, q75, q95].map(value => value.toFixed(4)).join(' / ')}`
      )
    } else if (outcome.status === 'failed') {
      console.log(`  error code: ${outcome.errorCode}`)
    } else if (outcome.status === 'invalid') {
      console.log(`  validation: ${outcome.errors.join('; ')}`)
    }
  }
} finally {
  await client.close()
}
