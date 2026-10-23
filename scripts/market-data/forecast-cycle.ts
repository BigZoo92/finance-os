#!/usr/bin/env bun
/**
 * Runs the market forecast cycle once, exactly as the worker's daily job does:
 * issues today's forecasts from the point-in-time panel known now, resolves
 * the completed horizons, records the regime. Idempotent per origin session.
 *
 * With `--with-llm`, the language-model challenger runs too, exactly as the
 * worker does with MARKET_LLM_CHALLENGER_ENABLED: model keys from the
 * environment, the extraction router's cache in this database, spend capped
 * by KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD / _MONTHLY_ (defaults 1 / 10 USD).
 *
 * Usage: FORECAST_DATABASE_URL=… bun [--env-file=.env] scripts/market-data/forecast-cycle.ts [--with-llm]
 * (FORECAST_DATABASE_URL, else DATABASE_URL: a distinct name, so an env file
 * never redirects the cycle to another database.)
 */
import { runMarketForecastCycle } from '../../apps/worker/src/forecasts/market-cycle'
import { createAlphaRepository } from '../../packages/db/src/alpha/repository'
import { createDbClient } from '../../packages/db/src/client'
import { createMarketDataRepository } from '../../packages/db/src/market-data/repository'
import {
  createGraphJournalRepository,
  createResearchRepository,
} from '../../packages/db/src/research/repository'

const databaseUrl = process.env.FORECAST_DATABASE_URL ?? process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('FORECAST_DATABASE_URL (or DATABASE_URL) is required')
  process.exit(2)
}
const client = createDbClient(databaseUrl)

/** The worker's language-model router, or null without a model key. */
const llmRouter = async () => {
  const pipeline = await import('../../apps/worker/src/knowledge/pipeline')
  const tiers = pipeline.llmTierBindings({
    anthropicApiKey: process.env.AI_ANTHROPIC_API_KEY,
    openAiApiKey: process.env.AI_OPENAI_API_KEY,
    usdToEurRate: Number(process.env.AI_USD_TO_EUR_RATE ?? 0.92),
  })
  if (Object.keys(tiers).length === 0) return null
  return pipeline.createPipelineRouter({
    db: client.db,
    tiers,
    budget: {
      dailyUsd: Number(process.env.KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD ?? 1),
      monthlyUsd: Number(process.env.KNOWLEDGE_EXTRACTION_MONTHLY_BUDGET_USD ?? 10),
    },
    now: () => new Date(),
  })
}

try {
  const started = performance.now()
  const llm = process.argv.includes('--with-llm') ? await llmRouter() : null
  if (process.argv.includes('--with-llm') && !llm)
    console.error('no model key: the LLM challenger is not run')
  const result = await runMarketForecastCycle(
    {
      market: createMarketDataRepository(client.db),
      research: createResearchRepository(client.db),
      alpha: createAlphaRepository(client.db),
      journal: createGraphJournalRepository(client.db),
      ...(llm ? { llm } : {}),
    },
    { now: new Date() }
  )
  console.log(
    JSON.stringify({ ...result, durationMs: Math.round(performance.now() - started) }, null, 2)
  )
} finally {
  await client.close()
}
