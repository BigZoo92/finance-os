import type { AlphaRepository } from '@finance-os/db/alpha'
import type { ResearchRepository } from '@finance-os/db/research'
import {
  DEFAULT_LEARNING_POLICY,
  proposeChallengers,
  type ResolvedReferenceForecast,
} from '@finance-os/finance-engine/attribution'
import {
  buildMarketPreregistration,
  createLearnedVolatilityForecaster,
  horizonsFor,
  REFERENCE_MODEL,
} from '@finance-os/finance-engine/forecast-market'

/**
 * Learning loop, daily: the reference's resolved forecasts are diagnosed per
 * segment; a significantly miscalibrated segment yields a postmortem, a lab
 * hypothesis and a parametric challenger, sealed and pre-registered with the
 * full grid its parameter was chosen from. From then on the challenger runs in
 * shadow and its gate is judged on forecasts issued after the registration.
 * Nothing here touches production: a challenger is only a candidate.
 */

type Deps = {
  alpha: Pick<
    AlphaRepository,
    'resolvedForecastsOfModel' | 'listRegistrations' | 'registerExperiment' | 'latestVerdicts'
  >
  research: Pick<ResearchRepository, 'recordHypothesis'>
}

export const runLearningLoop = async (
  deps: Deps,
  input: {
    now: Date
    /** Tradable instruments by asset class at this cutoff (the challenger's universe). */
    universeByAssetClass: ReadonlyMap<string, readonly string[]>
    challengerCount: number
    /** Resolved reference forecasts (defaults to the registry's prospective ones). */
    resolved?: readonly ResolvedReferenceForecast[]
    /** Where the diagnosed forecasts come from; a research backtest only motivates a hypothesis. */
    evidenceSource?: 'prospective' | 'research_backtest'
  }
) => {
  const resolved =
    input.resolved ??
    ((await deps.alpha.resolvedForecastsOfModel({
      modelId: REFERENCE_MODEL.id,
    })) as ResolvedReferenceForecast[])
  const proposals = proposeChallengers(resolved)
  const registrations = await deps.alpha.listRegistrations()
  const verdictOf = new Map(
    (await deps.alpha.latestVerdicts()).map(row => [row.registrationHash, row.verdict])
  )
  const created: string[] = []
  for (const proposal of proposals) {
    const forecaster = createLearnedVolatilityForecaster(proposal.parameters)
    // One open challenger per segment: the implied scale drifts as resolutions
    // accrue, and re-registering each drift would multiply trials. A segment
    // gets a new challenger only once the previous one was rejected.
    const blocked = registrations.some(
      row =>
        row.modelId === forecaster.id &&
        (row.modelVersion === forecaster.version || verdictOf.get(row.hash) !== 'REJECT')
    )
    if (blocked) continue
    const horizon = [
      ...horizonsFor({ calendar: 'CRYPTO' }),
      ...horizonsFor({ calendar: 'XPAR' }),
    ].find(row => row.label === proposal.parameters.horizon)
    if (!horizon) continue
    const sealed = buildMarketPreregistration({
      forecaster,
      horizon,
      universe: input.universeByAssetClass.get(proposal.parameters.assetClass) ?? [],
      registeredAt: input.now.toISOString(),
      challengerCount: Math.max(1, input.challengerCount),
      searchSpace: { scale: DEFAULT_LEARNING_POLICY.scaleGrid },
    })
    await deps.research.recordHypothesis({
      hypothesisId: `${forecaster.id}@${forecaster.version}`,
      title: `Calibration ${proposal.parameters.assetClass} ${proposal.parameters.horizon}`,
      statement: proposal.hypothesis.statement,
      falsification: proposal.hypothesis.falsification,
      horizonDays: horizon.sessions,
      origin: 'rule',
      status: 'testing',
      evidence: {
        source: input.evidenceSource ?? 'prospective',
        postmortem: proposal.postmortem,
        diagnostics: proposal.diagnostics,
        registrationHash: sealed.hash,
      },
    })
    await deps.alpha.registerExperiment({
      modelId: forecaster.id,
      modelVersion: forecaster.version,
      kind: 'forecast',
      preregistration: sealed,
      hash: sealed.hash,
      registeredAt: input.now,
    })
    created.push(`${forecaster.id}@${forecaster.version}`)
  }
  return { proposals: proposals.length, created }
}
