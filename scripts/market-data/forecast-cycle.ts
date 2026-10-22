#!/usr/bin/env bun
/**
 * Runs the market forecast cycle once, exactly as the worker's daily job does:
 * issues today's forecasts from the point-in-time panel known now, resolves
 * the completed horizons, records the regime. Idempotent per origin session.
 *
 * Usage: DATABASE_URL=… bun scripts/market-data/forecast-cycle.ts
 */
import { runMarketForecastCycle } from '../../apps/worker/src/forecasts/market-cycle'
import { createAlphaRepository } from '../../packages/db/src/alpha/repository'
import { createDbClient } from '../../packages/db/src/client'
import { createMarketDataRepository } from '../../packages/db/src/market-data/repository'
import {
  createGraphJournalRepository,
  createResearchRepository,
} from '../../packages/db/src/research/repository'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required')
  process.exit(2)
}
const client = createDbClient(databaseUrl)
try {
  const started = performance.now()
  const result = await runMarketForecastCycle(
    {
      market: createMarketDataRepository(client.db),
      research: createResearchRepository(client.db),
      alpha: createAlphaRepository(client.db),
      journal: createGraphJournalRepository(client.db),
    },
    { now: new Date() }
  )
  console.log(
    JSON.stringify({ ...result, durationMs: Math.round(performance.now() - started) }, null, 2)
  )
} finally {
  await client.close()
}
