import type { AssetClass } from '../decision/types'
import { nonOverlappingSubset } from '../evaluation/effective-sample'
import { normalCdf } from '../evaluation/normal'
import { pitUniformityTest } from '../evaluation/pit-tests'
import { quantileAt } from '../forecast/market/distribution'
import type { ForecastHorizon, ReturnDistribution } from '../forecast/market/types'
import { computePostmortem, type Postmortem } from './postmortem'

/**
 * The learning loop's first step: from resolved forecasts of the reference,
 * find segments (asset class × horizon) whose calibration is significantly
 * off, compute their postmortem, and propose a parametric challenger. The
 * proposal is only a hypothesis: it becomes a sealed pre-registration, runs
 * in shadow, and is judged by the gate on evidence issued after it. Nothing
 * here changes production.
 */

export type ResolvedReferenceForecast = {
  readonly instrumentId: string
  readonly assetClass: AssetClass
  readonly horizon: ForecastHorizon['label']
  readonly issuedAt: string
  readonly resolvedAt: string
  readonly distribution: Pick<ReturnDistribution, 'levels' | 'quantiles'>
  readonly realisedReturn: number
  readonly pit: number
}

export type SegmentDiagnostics = {
  readonly assetClass: AssetClass
  readonly horizon: ForecastHorizon['label']
  readonly resolutions: number
  readonly effectiveResolutions: number
  readonly coverage90: number
  readonly pitKs: number
  readonly pitPValue: number
  /**
   * Two-sided test of 90 % coverage on the independent resolutions only
   * (normal approximation of the binomial): far more powerful than KS
   * against a distribution that is too narrow or too wide.
   */
  readonly coveragePValue: number
  /** Bonferroni combination of the PIT and coverage tests: min(1, 2·min(p)). */
  readonly calibrationPValue: number
  /** Scale of the 90 % interval that would have covered 90 % (from the grid). */
  readonly impliedScale: number
}

export type LearningPolicy = {
  readonly minEffectiveResolutions: number
  readonly coverageBand: { readonly low: number; readonly high: number }
  /** Level of the combined calibration test (`calibrationPValue`). */
  readonly maxCalibrationPValue: number
  readonly minScaleChange: number
  /** The declared grid of scales: its size is a floor on the trial count. */
  readonly scaleGrid: readonly number[]
}

export const DEFAULT_LEARNING_POLICY: LearningPolicy = {
  minEffectiveResolutions: 20,
  coverageBand: { low: 0.85, high: 0.95 },
  maxCalibrationPValue: 0.05,
  minScaleChange: 0.1,
  scaleGrid: Array.from({ length: 19 }, (_, index) => Math.round((0.7 + index * 0.05) * 100) / 100),
}

const halfWidth90 = (distribution: Pick<ReturnDistribution, 'levels' | 'quantiles'>) =>
  (quantileAt(distribution, 0.95) - quantileAt(distribution, 0.05)) / 2

/** Smallest grid scale whose widened 90 % interval covers at least 90 % of outcomes. */
const impliedScaleOf = (
  forecasts: readonly ResolvedReferenceForecast[],
  grid: readonly number[]
) => {
  const ratios = forecasts
    .map(forecast => {
      const width = halfWidth90(forecast.distribution)
      return width > 0
        ? Math.abs(forecast.realisedReturn - quantileAt(forecast.distribution, 0.5)) / width
        : null
    })
    .filter((value): value is number => value !== null)
  if (ratios.length === 0) return 1
  for (const scale of [...grid].sort((a, b) => a - b)) {
    if (ratios.filter(ratio => ratio <= scale).length / ratios.length >= 0.9) return scale
  }
  return Math.max(...grid)
}

export const segmentDiagnostics = (
  forecasts: readonly ResolvedReferenceForecast[],
  policy: LearningPolicy = DEFAULT_LEARNING_POLICY
): SegmentDiagnostics[] => {
  const segments = new Map<string, ResolvedReferenceForecast[]>()
  for (const forecast of forecasts) {
    const key = `${forecast.assetClass}|${forecast.horizon}`
    segments.set(key, [...(segments.get(key) ?? []), forecast])
  }
  return [...segments.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, members]) => {
      const [assetClass, horizon] = key.split('|') as [AssetClass, ForecastHorizon['label']]
      const windows = members.map(member => ({
        issuedAt: Date.parse(member.issuedAt),
        resolvedAt: Date.parse(member.resolvedAt),
      }))
      const coverage =
        members.filter(member => {
          const low = quantileAt(member.distribution, 0.05)
          const high = quantileAt(member.distribution, 0.95)
          return member.realisedReturn >= low && member.realisedReturn <= high
        }).length / members.length
      const pit =
        members.length >= 20
          ? pitUniformityTest({
              pitValues: members.map(member => member.pit),
              seed: 17,
              meanBlockLength: 5,
            })
          : null
      const effective = nonOverlappingSubset(windows).length
      const pitPValue = pit?.pValue ?? 1
      const coverageZ = (coverage - 0.9) / Math.sqrt((0.9 * 0.1) / Math.max(1, effective))
      const coveragePValue = Math.min(1, 2 * (1 - normalCdf(Math.abs(coverageZ))))
      return {
        assetClass,
        horizon,
        resolutions: members.length,
        effectiveResolutions: effective,
        coverage90: coverage,
        pitKs: pit?.statistic ?? Number.NaN,
        pitPValue,
        coveragePValue,
        calibrationPValue: Math.min(1, 2 * Math.min(pitPValue, coveragePValue)),
        impliedScale: impliedScaleOf(members, policy.scaleGrid),
      }
    })
}

export type ChallengerProposal = {
  readonly diagnostics: SegmentDiagnostics
  readonly postmortem: Postmortem
  readonly parameters: {
    readonly assetClass: AssetClass
    readonly horizon: ForecastHorizon['label']
    readonly scale: number
  }
  readonly hypothesis: { readonly statement: string; readonly falsification: string }
}

export const proposeChallengers = (
  forecasts: readonly ResolvedReferenceForecast[],
  policy: LearningPolicy = DEFAULT_LEARNING_POLICY
): ChallengerProposal[] =>
  segmentDiagnostics(forecasts, policy).flatMap(diagnostics => {
    const miscalibrated =
      diagnostics.effectiveResolutions >= policy.minEffectiveResolutions &&
      (diagnostics.coverage90 < policy.coverageBand.low ||
        diagnostics.coverage90 > policy.coverageBand.high) &&
      diagnostics.calibrationPValue < policy.maxCalibrationPValue &&
      Math.abs(diagnostics.impliedScale - 1) >= policy.minScaleChange
    if (!miscalibrated) return []
    const segment = forecasts.filter(
      forecast =>
        forecast.assetClass === diagnostics.assetClass && forecast.horizon === diagnostics.horizon
    )
    const last = segment.at(-1) as ResolvedReferenceForecast
    const tailPits = segment.map(forecast => forecast.pit)
    const postmortem = computePostmortem({
      subject: { kind: 'forecast', id: `${diagnostics.assetClass}@${diagnostics.horizon}` },
      forecast: {
        pit: last.pit,
        directionHit:
          Math.sign(quantileAt(last.distribution, 0.5)) === Math.sign(last.realisedReturn),
        brierPositive: 0,
        magnitudeError: 0,
        volatilityLogRatio: Math.log(diagnostics.impliedScale ** 2),
        tailMiss:
          last.pit < 0.025
            ? 'lower'
            : last.pit > 0.975
              ? 'upper'
              : diagnostics.impliedScale > 1
                ? 'lower'
                : null,
        regimeChanged: null,
      },
      recentSegmentPits: tailPits.slice(-Math.max(10, Math.min(tailPits.length, 200))),
      segmentPitPValue: diagnostics.calibrationPValue,
      action: null,
      exAnteMarginEur: null,
      dataQualityAtDecision: 1,
      slippageBpsVsModel: null,
      retractedClaimsUsed: 0,
      eventsDuringWindow: [],
      thesisInvalidated: false,
    })
    const widen = diagnostics.impliedScale > 1
    return [
      {
        diagnostics,
        postmortem,
        parameters: {
          assetClass: diagnostics.assetClass,
          horizon: diagnostics.horizon,
          scale: diagnostics.impliedScale,
        },
        hypothesis: {
          statement: `Les distributions de référence ${diagnostics.assetClass} à ${diagnostics.horizon} sont trop ${widen ? 'étroites' : 'larges'} (couverture à 90 % : ${(diagnostics.coverage90 * 100).toFixed(1)} %, test de calibration p = ${diagnostics.calibrationPValue.toPrecision(2)}, ${diagnostics.effectiveResolutions} résolutions indépendantes) : multiplier leur volatilité par ${diagnostics.impliedScale.toFixed(2)} améliore le CRPS.`,
          falsification:
            'Challenger pré-enregistré évalué en shadow sur des prévisions émises après son enregistrement ; rejeté si son e-process ne dépasse pas le seuil avant la règle d’arrêt, ou si la calibration se dégrade.',
        },
      },
    ]
  })
