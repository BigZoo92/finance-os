import type { AlphaRepository } from '@finance-os/db/alpha'
import type { DecisionRepository } from '@finance-os/db/decision'
import type { MarketDataRepository } from '@finance-os/db/market-data'
import { monthEndCutoffs } from '@finance-os/finance-engine/backtest'
import {
  runCounterfactuals,
  type CounterfactualArmName,
  type EpisodeForCounterfactual,
} from '@finance-os/finance-engine/counterfactual'
import type { DecisionInput } from '@finance-os/finance-engine/decision'
import type { CandidateEvaluation } from '@finance-os/finance-engine/decision/meta-engine'
import { createMarketModelCatalog } from '@finance-os/finance-engine/forecast-market'
import {
  createMarketIndex,
  DEFAULT_COST_MODEL,
  feeSchedulesOfVenues,
} from '@finance-os/finance-engine/market'
import { FRENCH_TAX_RULES_2026 } from '@finance-os/finance-engine/tax'

/**
 * Daily recomputation of the counterfactual portfolios from the stored
 * decision episodes that carry a meta decision: every arm replays what each
 * episode recorded at decision time, on the prices known now (replay mode),
 * and each run is appended to `counterfactual_run`. Nothing to do until
 * episodes with a CandidateSet exist.
 */

export const COUNTERFACTUAL_VERSION = 'counterfactual-1'

export const BASE_ARMS: readonly CounterfactualArmName[] = [
  'DO_NOTHING',
  'CORE_ONLY',
  'ADVISOR_ALL',
  'ADVISOR_PROMOTED_ONLY',
  'NO_FLASH',
  'FLASH_ONLY',
  'PASSIVE_REFERENCE',
  'EQUAL_ALPHA',
  'CURRENT_CHAMPION',
]

type Deps = {
  decision: Pick<DecisionRepository, 'listEpisodes' | 'getEpisode'>
  market: Pick<MarketDataRepository, 'loadMarketStore'>
  alpha: Pick<AlphaRepository, 'recordCounterfactualRun'>
}

/** A stored episode as the counterfactual simulator reads it (null without a meta decision). */
export const loadEpisodeForCounterfactual = async (
  decision: Pick<DecisionRepository, 'getEpisode'>,
  id: string
): Promise<(EpisodeForCounterfactual & { dataQualityScore: number | null }) | null> => {
  const stored = await decision.getEpisode(id)
  const meta = (stored?.episode.decision as { meta?: { candidates: CandidateEvaluation[] } })?.meta
  if (!stored || !meta) return null
  const inputs = stored.episode.inputs as unknown as DecisionInput
  const score = (stored.episode.dataQuality as { score?: unknown } | null)?.score
  return {
    id,
    decidedAt: stored.episode.decidedAt.toISOString(),
    flash: stored.episode.kind === 'flash',
    candidates: meta.candidates,
    holdings: inputs.holdings,
    accounts: inputs.accounts,
    rules: {
      livretARate: inputs.rules.livretARate,
      lddsRate: inputs.rules.lddsRate,
      lepRate: inputs.rules.lepRate,
    },
    dataQualityScore: typeof score === 'number' ? score : null,
  }
}

export const runCounterfactualCycle = async (deps: Deps, input: { now: Date }) => {
  const listed = await deps.decision.listEpisodes({ limit: 1000 })
  const withMeta = listed.filter(row => (row.decision as { meta?: unknown }).meta).reverse()
  if (withMeta.length === 0) return { status: 'no_episodes' as const, arms: 0 }
  const episodes: EpisodeForCounterfactual[] = []
  for (const row of withMeta) {
    const episode = await loadEpisodeForCounterfactual(deps.decision, row.id)
    if (episode) episodes.push(episode)
  }
  const first = episodes[0]
  if (!first) return { status: 'no_episodes' as const, arms: 0 }
  const store = await deps.market.loadMarketStore({
    fxPairs: [{ base: 'EUR', quote: 'USD' }],
    recordedUpTo: input.now,
  })
  const today = input.now.toISOString().slice(0, 10)
  const start = first.decidedAt.slice(0, 10)
  const valuationDates = [
    ...new Set([start, ...monthEndCutoffs(start, today).map(cutoff => cutoff.slice(0, 10)), today]),
  ].sort()
  const challengers = createMarketModelCatalog()
    .filter(entry => entry.kind === 'challenger')
    .map(entry => `CHALLENGER:${entry.forecaster.id}` as const)
  const results = runCounterfactuals({
    index: createMarketIndex(store),
    mode: 'replay',
    priceCutoff: input.now.toISOString(),
    episodes,
    arms: [...BASE_ARMS, ...challengers],
    valuationDates,
    costModel: DEFAULT_COST_MODEL,
    feeScheduleOfVenue: feeSchedulesOfVenues(
      [
        ...new Set(episodes.flatMap(episode => episode.accounts.map(account => account.venueId))),
      ].filter((id): id is string => id !== null)
    ),
    taxRuleSet: FRENCH_TAX_RULES_2026,
  })
  for (const result of results) {
    await deps.alpha.recordCounterfactualRun({
      id: `${result.arm}:${today}:${input.now.getTime()}`,
      arm: result.arm,
      fromDate: start,
      toDate: today,
      knowledgeCutoff: input.now,
      parameters: {
        episodes: episodes.map(episode => episode.id),
        costModel: DEFAULT_COST_MODEL.version,
        taxRuleSet: FRENCH_TAX_RULES_2026.id,
      },
      valuations: [...result.simulation.valuations],
      metrics: {
        ...result.metrics,
        periodReturns: [...result.metrics.periodReturns],
        feesPaidEur: result.simulation.feesPaidEur,
        taxesPaidByYear: result.simulation.taxesPaidByYear,
        tradedNotionalEur: result.simulation.tradedNotionalEur,
      },
      flags: [...result.simulation.flags],
      codeVersion: COUNTERFACTUAL_VERSION,
      computedAt: input.now,
    })
  }
  return { status: 'ran' as const, arms: results.length, episodes: episodes.length }
}
