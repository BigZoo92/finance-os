import type { AssetClass } from '../../../decision/types'
import type { ForecastHorizon, MarketForecaster } from '../types'
import { abstained, forecastBase, issued } from './common'
import { distributionFromLogDraws, REFERENCE_MODEL_CONFIG, referenceDraws } from './reference'

/**
 * Challengers born from postmortems (the learning loop). A miscalibrated
 * segment of the reference (an asset class at a horizon) becomes a
 * parametric challenger: the reference with its horizon volatility scaled by
 * `scale` on that segment only. Its parameters live in its sealed
 * pre-registration, it runs in shadow like any challenger, and only a
 * prospective gate can promote it. Outside its segment it abstains, so it
 * never collects ties with the reference as evidence.
 */

export const LEARNED_VOLATILITY_PREFIX = 'market.learned.vol_scale'

export type LearnedVolatilityParameters = {
  readonly assetClass: AssetClass
  readonly horizon: ForecastHorizon['label']
  readonly scale: number
}

export const learnedVolatilityModelId = (
  parameters: Pick<LearnedVolatilityParameters, 'assetClass' | 'horizon'>
) => `${LEARNED_VOLATILITY_PREFIX}.${parameters.assetClass}.${parameters.horizon}`

export const createLearnedVolatilityForecaster = (
  parameters: LearnedVolatilityParameters
): MarketForecaster => {
  if (!(parameters.scale > 0)) throw new RangeError('scale must be positive')
  const model = {
    id: learnedVolatilityModelId(parameters),
    // The version is the parameter: a different scale is a different model.
    version: `scale=${parameters.scale.toFixed(2)}`,
    family: 'volatility' as const,
  }
  return {
    ...model,
    hypothesis: `Postmortem : les distributions de référence (${parameters.assetClass}, ${parameters.horizon}) sont mal calibrées ; multiplier leur volatilité d’horizon par ${parameters.scale.toFixed(2)} améliore le CRPS sans dégrader la calibration.`,
    requires: [{ kind: 'total_returns', minSessions: REFERENCE_MODEL_CONFIG.minHistory }],
    forecast: ({ panel, instrumentIds, horizon, seed }) =>
      instrumentIds.map(instrumentId => {
        const base = forecastBase(model, panel, instrumentId, horizon)
        const instrument = panel.instrument(instrumentId)
        if (
          horizon.label !== parameters.horizon ||
          instrument?.assetClass !== parameters.assetClass
        ) {
          return abstained(
            base,
            'INSUFFICIENT_EVIDENCE',
            'outside the segment this challenger was registered for'
          )
        }
        const draws = referenceDraws(panel, instrumentId, horizon, seed, REFERENCE_MODEL_CONFIG, {
          volatilityScale: parameters.scale,
        })
        if ('abstain' in draws)
          return abstained(base, draws.abstain.code, draws.abstain.detail, draws.observations)
        return issued(base, distributionFromLogDraws(draws.logSamples, draws.riskFreeLog), {
          observations: draws.observations,
          dataQuality: draws.dataQuality,
          notes: { ...draws.notes, learnedScale: parameters.scale },
        })
      }),
  }
}
