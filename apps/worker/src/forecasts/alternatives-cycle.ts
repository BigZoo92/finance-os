import type { AlphaRepository } from '@finance-os/db/alpha'
import type { DecisionRepository } from '@finance-os/db/decision'
import type { MarketDataRepository } from '@finance-os/db/market-data'
import { scoreShadowDecision } from '@finance-os/finance-engine/counterfactual'
import {
  DECISION_HORIZONS,
  type PrimitiveAction,
} from '@finance-os/finance-engine/decision/meta-engine'
import {
  createMarketIndex,
  DEFAULT_COST_MODEL,
  feeSchedulesOfVenues,
  type MarketIndex,
} from '@finance-os/finance-engine/market'
import { FRENCH_TAX_RULES_2026 } from '@finance-os/finance-engine/tax'
import { loadEpisodeForCounterfactual } from './counterfactual-cycle'

/**
 * Daily scoring of shadow decisions: every rejected alternative whose
 * decision horizon (3 months, 1 year) has passed is replayed against the
 * selection of its episode on the prices known now, and its outcome
 * (realised difference after costs and taxes, ex-ante margin, verdict,
 * postmortem when the rejected plan won) is appended once per horizon.
 */

const DAY_MS = 86_400_000
const BATCH = 200

type Deps = {
  decision: Pick<DecisionRepository, 'getEpisode'>
  market: Pick<MarketDataRepository, 'loadMarketStore'>
  alpha: Pick<AlphaRepository, 'shadowDecisionsDue' | 'recordShadowOutcome'>
}

export const runShadowOutcomeCycle = async (deps: Deps, input: { now: Date }) => {
  const episodes = new Map<string, Awaited<ReturnType<typeof loadEpisodeForCounterfactual>>>()
  let index: MarketIndex | null = null
  const verdicts: Record<string, number> = {}
  let scored = 0
  for (const horizon of DECISION_HORIZONS) {
    const days = Math.round(horizon.years * 365)
    const due = await deps.alpha.shadowDecisionsDue({
      horizon: horizon.label,
      decidedBefore: new Date(input.now.getTime() - days * DAY_MS),
      limit: BATCH,
    })
    for (const row of due) {
      const episodeId = String(row.episode_id)
      if (!episodes.has(episodeId)) {
        episodes.set(episodeId, await loadEpisodeForCounterfactual(deps.decision, episodeId))
      }
      const episode = episodes.get(episodeId)
      if (!episode) continue
      index ??= createMarketIndex(
        await deps.market.loadMarketStore({
          fxPairs: [{ base: 'EUR', quote: 'USD' }],
          recordedUpTo: input.now,
        })
      )
      const decidedAt = new Date(String(row.decided_at))
      const outcome = scoreShadowDecision({
        base: {
          index,
          mode: 'replay',
          priceCutoff: input.now.toISOString(),
          costModel: DEFAULT_COST_MODEL,
          feeScheduleOfVenue: feeSchedulesOfVenues(
            episode.accounts.flatMap(account => (account.venueId ? [account.venueId] : []))
          ),
          taxRuleSet: FRENCH_TAX_RULES_2026,
        },
        episode,
        shadow: {
          id: String(row.id),
          resource: String(row.resource),
          primitives: row.primitives as PrimitiveAction[],
          metrics: row.metrics as Array<{ horizon: string; deltaCeEur: number }>,
        },
        horizon: {
          label: horizon.label,
          endDate: new Date(decidedAt.getTime() + days * DAY_MS).toISOString().slice(0, 10),
        },
        ...(episode.dataQualityScore === null
          ? {}
          : { dataQualityAtDecision: episode.dataQualityScore }),
      })
      await deps.alpha.recordShadowOutcome({
        shadowDecisionId: String(row.id),
        horizon: horizon.label,
        evaluatedAt: input.now,
        outcome: { ...outcome, costModel: DEFAULT_COST_MODEL.version },
      })
      verdicts[outcome.verdict] = (verdicts[outcome.verdict] ?? 0) + 1
      scored += 1
    }
  }
  return { scored, verdicts }
}
