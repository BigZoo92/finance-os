#!/usr/bin/env bun
/**
 * The learning loop on research evidence: a walk-forward of the reference
 * (M0) over the recorded history is diagnosed per segment, and every
 * significantly miscalibrated segment becomes a lab hypothesis plus a sealed,
 * pre-registered challenger — exactly the worker's daily step, fed with
 * research forecasts instead of prospective ones.
 *
 * RESEARCH EVIDENCE ONLY. The diagnosis motivates a hypothesis; it is never
 * evidence for it. The challenger's gate counts only forecasts issued after
 * its registration, so the next forecast cycles start its shadow track.
 *
 * Usage:
 *   DATABASE_URL=… bun scripts/research/learning-loop.ts \
 *     --instruments=crypto:BTC,crypto:ETH,crypto:SOL --from=2021-06-30 --to=2026-09-30 \
 *     --horizons=7d,30d,90d [--dry-run]
 */
import { runLearningLoop } from '../../apps/worker/src/forecasts/market-learning'
import { createAlphaRepository } from '../../packages/db/src/alpha/repository'
import { createDbClient } from '../../packages/db/src/client'
import { createMarketDataRepository } from '../../packages/db/src/market-data/repository'
import { createResearchRepository } from '../../packages/db/src/research/repository'
import {
  segmentDiagnostics,
  type ResolvedReferenceForecast,
} from '../../packages/finance-engine/src/attribution/learning'
import {
  monthEndCutoffs,
  runForecastWalkForward,
} from '../../packages/finance-engine/src/backtest/forecast-walk-forward'
import { createMarketModelCatalog } from '../../packages/finance-engine/src/forecast/market/catalog'
import { REFERENCE_MODEL } from '../../packages/finance-engine/src/forecast/market/models/reference'
import {
  CRYPTO_HORIZONS,
  EQUITY_HORIZONS,
} from '../../packages/finance-engine/src/forecast/market/types'
import { createMarketIndex } from '../../packages/finance-engine/src/market/panel'

const argument = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required')
  process.exit(2)
}
const instrumentIds = argument('instruments', 'crypto:BTC,crypto:ETH,crypto:SOL').split(',')
const from = argument('from', '2021-06-30')
const to = argument('to', '2026-09-30')
const horizonLabels = argument('horizons', '7d,30d,90d').split(',')
const dryRun = process.argv.includes('--dry-run')
const horizons = [...CRYPTO_HORIZONS, ...EQUITY_HORIZONS].filter(horizon =>
  horizonLabels.includes(horizon.label)
)

const client = createDbClient(databaseUrl)
try {
  const now = new Date()
  const store = await createMarketDataRepository(client.db).loadMarketStore({
    fxPairs: [{ base: 'EUR', quote: 'USD' }],
  })
  const index = createMarketIndex(store)
  const reference = createMarketModelCatalog().find(
    entry => entry.forecaster.id === REFERENCE_MODEL.id
  )
  if (!reference) throw new Error('reference model missing from the catalog')
  const walk = runForecastWalkForward(index, {
    cutoffs: monthEndCutoffs(from, to),
    horizons,
    models: [reference.forecaster],
    instrumentIds,
    seed: 20_261_021,
    mode: 'research',
    resolutionCutoff: now.toISOString(),
  })
  const panel = index.panelAt(now.toISOString(), 'research')
  const resolved: ResolvedReferenceForecast[] = walk.scored.flatMap(entry => {
    const { forecast, outcome, scores } = entry
    const assetClass = panel.instrument(forecast.instrumentId)?.assetClass
    if (!forecast.distribution || !outcome || !scores || !assetClass) return []
    return [
      {
        instrumentId: forecast.instrumentId,
        assetClass,
        horizon: forecast.horizon.label,
        issuedAt: forecast.knowledgeCutoff,
        resolvedAt: `${outcome.resolutionSession}T22:00:00.000Z`,
        distribution: forecast.distribution,
        realisedReturn: outcome.realisedReturn,
        pit: scores.pit,
      },
    ]
  })
  const diagnostics = segmentDiagnostics(resolved)
  const universeByAssetClass = new Map<string, string[]>()
  for (const instrument of panel.instruments().filter(row => row.tradable)) {
    universeByAssetClass.set(instrument.assetClass, [
      ...(universeByAssetClass.get(instrument.assetClass) ?? []),
      instrument.id,
    ])
  }
  const alpha = createAlphaRepository(client.db)
  const learning = dryRun
    ? null
    : await runLearningLoop(
        { alpha, research: createResearchRepository(client.db) },
        {
          now,
          universeByAssetClass,
          challengerCount: createMarketModelCatalog().filter(entry => entry.kind === 'challenger')
            .length,
          resolved,
          evidenceSource: 'research_backtest',
        }
      )
  console.log(
    JSON.stringify(
      {
        evidence: 'RESEARCH BACKTEST — motivates hypotheses, never promotes',
        resolvedReferenceForecasts: resolved.length,
        diagnostics,
        learning,
      },
      null,
      2
    )
  )
} finally {
  await client.close()
}
