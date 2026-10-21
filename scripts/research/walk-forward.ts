#!/usr/bin/env bun
/**
 * Research walk-forward of the market model catalog on the data in the
 * PostgreSQL market plane. RESEARCH EVIDENCE ONLY: the history was recorded
 * after the fact (research mode = publicly available at each cutoff), so the
 * result can never promote a model; promotion needs prospective forecasts.
 *
 * Every model × horizon run is recorded in `trial_registry` (failed ones
 * included): the trial count is part of the evidence. Forecasts are pooled
 * per cutoff (mean loss across instruments) before testing, so forecasts on
 * different instruments over the same window count once.
 *
 * Usage:
 *   DATABASE_URL=… bun scripts/research/walk-forward.ts \
 *     --instruments=crypto:BTC,crypto:ETH,crypto:SOL --from=2021-06-30 --to=2026-09-30 \
 *     --horizons=7d,30d,90d [--report=path.md] [--no-record]
 */
import { writeFile } from 'node:fs/promises'
import { createDbClient } from '../../packages/db/src/client'
import { createMarketDataRepository } from '../../packages/db/src/market-data/repository'
import { createResearchRepository } from '../../packages/db/src/research/repository'
import {
  monthEndCutoffs,
  runForecastWalkForward,
} from '../../packages/finance-engine/src/backtest/forecast-walk-forward'
import { dieboldMarianoTest } from '../../packages/finance-engine/src/evaluation/diebold-mariano'
import { modelConfidenceSet } from '../../packages/finance-engine/src/evaluation/mcs'
import { pitUniformityTest } from '../../packages/finance-engine/src/evaluation/pit-tests'
import { createMarketModelCatalog } from '../../packages/finance-engine/src/forecast/market/catalog'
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
const reportPath = argument('report', '')
const record = !process.argv.includes('--no-record')
const horizons = [...CRYPTO_HORIZONS, ...EQUITY_HORIZONS].filter(horizon =>
  horizonLabels.includes(horizon.label)
)

const client = createDbClient(databaseUrl)
const lines: string[] = []
const out = (line = '') => lines.push(line)
try {
  const started = performance.now()
  const store = await createMarketDataRepository(client.db).loadMarketStore({
    fxPairs: [{ base: 'EUR', quote: 'USD' }],
  })
  const index = createMarketIndex(store)
  const catalog = createMarketModelCatalog()
  const cutoffs = monthEndCutoffs(from, to)
  const resolutionCutoff = new Date().toISOString()
  const result = runForecastWalkForward(index, {
    cutoffs,
    horizons,
    models: catalog.map(entry => entry.forecaster),
    instrumentIds,
    seed: 20_261_021,
    mode: 'research',
    resolutionCutoff,
  })
  const research = createResearchRepository(client.db)

  out('# Walk-forward de recherche — catalogue de marché')
  out()
  out(
    '> **PREUVE DE RECHERCHE (BACKTEST), PAS UNE PREUVE PROSPECTIVE.** Historique enregistré après coup ; mode research (publiquement disponible à chaque date de coupure). Aucun modèle ne peut être promu sur ce résultat.'
  )
  out()
  out(`- Instruments : ${instrumentIds.join(', ')}`)
  out(
    `- Dates de coupure : ${cutoffs.length} fins de mois, ${from} → ${to} ; résolution sur les données connues au ${resolutionCutoff.slice(0, 10)}`
  )
  out(`- Modèles : ${catalog.map(entry => entry.forecaster.id).join(', ')}`)
  out(
    `- Prévisions : ${result.scored.length} (dont ${result.scored.filter(entry => entry.scores).length} résolues)`
  )
  out()

  for (const horizon of horizons) {
    out(`## Horizon ${horizon.label}`)
    out()
    out(
      '| Modèle | émises | abstentions | résolues | CRPS moyen | Brier P(r>0) | couverture 90 % | PIT KS (p) |'
    )
    out('|---|---:|---:|---:|---:|---:|---:|---:|')
    const summaries = result.summaries.filter(summary => summary.horizon === horizon.label)
    // CRPS by cutoff, instrument and model: comparisons pair the same targets.
    const perCutoff = new Map<string, Map<string, Map<string, number>>>()
    for (const entry of result.scored) {
      if (entry.forecast.horizon.label !== horizon.label || !entry.scores) continue
      const byInstrument =
        perCutoff.get(entry.forecast.knowledgeCutoff) ?? new Map<string, Map<string, number>>()
      const byModel = byInstrument.get(entry.forecast.instrumentId) ?? new Map<string, number>()
      byModel.set(entry.forecast.modelId, entry.scores.crps)
      byInstrument.set(entry.forecast.instrumentId, byModel)
      perCutoff.set(entry.forecast.knowledgeCutoff, byInstrument)
    }
    /** Per-cutoff mean CRPS of each model over the instruments all `models` resolved (null if none). */
    const pooled = (models: readonly string[]) =>
      [...perCutoff.keys()]
        .sort()
        .map(cutoff => {
          const targets = [...(perCutoff.get(cutoff)?.values() ?? [])].filter(byModel =>
            models.every(model => byModel.has(model))
          )
          if (targets.length === 0) return null
          return models.map(
            model =>
              targets.reduce((sum, byModel) => sum + (byModel.get(model) as number), 0) /
              targets.length
          )
        })
        .filter((row): row is number[] => row !== null)
    const periods = Math.max(
      1,
      Math.round(horizon.sessions / (horizon.label.endsWith('d') ? 30 : 21))
    )
    for (const summary of summaries) {
      const pits = result.scored
        .filter(
          entry =>
            entry.forecast.horizon.label === horizon.label &&
            entry.forecast.modelId === summary.modelId &&
            entry.scores
        )
        .map(entry => entry.scores?.pit as number)
      const pit =
        pits.length >= 20
          ? pitUniformityTest({
              pitValues: pits,
              seed: 11,
              meanBlockLength: Math.max(1, periods * instrumentIds.length),
            })
          : null
      out(
        `| ${summary.modelId} | ${summary.issued} | ${summary.abstained} | ${summary.resolved} | ${summary.meanCrps?.toFixed(5) ?? '—'} | ${summary.meanBrierPositive?.toFixed(4) ?? '—'} | ${summary.coverage90 === null ? '—' : `${(summary.coverage90 * 100).toFixed(1)} %`} | ${pit ? `${pit.statistic.toFixed(3)} (${pit.pValue.toFixed(3)})` : '—'} |`
      )
      if (record) {
        await research.recordTrial({
          modelId: summary.modelId,
          version:
            catalog.find(entry => entry.forecaster.id === summary.modelId)?.forecaster.version ??
            null,
          kind: 'backtest',
          parameters: {
            horizon: horizon.label,
            instruments: instrumentIds,
            mode: 'research',
            seed: 20_261_021,
            cutoffs: cutoffs.length,
          },
          dataWindow: { from, to },
          metrics: {
            resolved: summary.resolved,
            meanCrps: summary.meanCrps ?? Number.NaN,
            meanBrierPositive: summary.meanBrierPositive ?? Number.NaN,
            coverage90: summary.coverage90 ?? Number.NaN,
            ...(pit ? { pitKs: pit.statistic, pitPValue: pit.pValue } : {}),
          },
          sealedHoldout: false,
          startedAt: new Date(),
          finishedAt: new Date(),
        })
      }
    }
    out()

    // Challengers vs M0: Diebold–Mariano (HLN) on per-cutoff mean CRPS differences.
    const reference = 'market.m0.fhs_shrunk'
    const challengers = [...new Set(summaries.map(summary => summary.modelId))].filter(
      id => id !== reference
    )
    out(
      '| Challenger | cutoffs appariés | ΔCRPS moyen (M0 − challenger) | DM HLN | p (challenger meilleur) | p bilatéral |'
    )
    out('|---|---:|---:|---:|---:|---:|')
    for (const challenger of challengers) {
      const differences = pooled([reference, challenger]).map(
        ([base = 0, other = 0]) => base - other
      )
      const test =
        differences.length >= 3 ? dieboldMarianoTest({ differences, horizon: periods }) : null
      out(
        `| ${challenger} | ${differences.length} | ${test ? test.meanDifference.toExponential(2) : '—'} | ${test ? test.statistic.toFixed(2) : '—'} | ${test ? test.pValueGreater.toFixed(3) : '—'} | ${test ? test.pValueTwoSided.toFixed(3) : '—'} |`
      )
    }
    out()

    // Model Confidence Set over the models that issued at every common cutoff.
    const usable = summaries.filter(summary => summary.resolved > 0).map(summary => summary.modelId)
    // losses[t][i]: time-major, one row per cutoff.
    const losses = pooled(usable)
    if (usable.length >= 2 && losses.length >= 10) {
      const mcs = modelConfidenceSet({ losses, seed: 7, meanBlockLength: Math.max(1, periods) })
      out(
        `Ensemble de confiance des modèles (MCS, α = 0,10, ${losses.length} cutoffs) : ${mcs.included.map(index => usable[index]).join(', ')}`
      )
      out()
      out(
        `p-values MCS : ${usable.map((model, index) => `${model} ${mcs.pValues[index]?.toFixed(3)}`).join(' ; ')}`
      )
    } else {
      out('MCS non calculé : moins de deux modèles ou de dix dates communes.')
    }
    out()
  }
  out(
    `Durée : ${Math.round(performance.now() - started)} ms. Essais enregistrés : ${record ? 'oui' : 'non'}.`
  )
  const text = lines.join('\n')
  console.log(text)
  if (reportPath) await writeFile(reportPath, `${text}\n`)
} finally {
  await client.close()
}
