import { describe, expect, it } from 'bun:test'
import { createPrng } from '../evaluation/prng'
import { distributionFromSamples } from '../forecast/market/distribution'
import { attributeAction, attributeForecast } from './outcome'
import { computePostmortem, type PostmortemInput } from './postmortem'

const prng = createPrng(1)
const distribution = distributionFromSamples(
  Float64Array.from({ length: 20_000 }, () => 0.01 + 0.05 * prng.normal()),
  0.002
)

describe('decision attribution', () => {
  it('splits the value added into parts that sum to the total', () => {
    const attribution = attributeAction({
      amountEur: 1200,
      neutralAmountEur: 1000,
      instrumentReturn: 0.1,
      classBenchmarkReturn: 0.08,
      alternativeReturn: 0.02,
      returnIfFilledAtDecision: 0.11,
      feesEur: 2,
      slippageEur: 1,
      taxEur: 0,
      taxInAlternativeWrapperEur: 5,
      side: 'BUY',
    })
    expect(attribution.selectionEur).toBeCloseTo(20, 10)
    expect(attribution.allocationEur).toBeCloseTo(60, 10)
    expect(attribution.sizingEur).toBeCloseTo(16, 10)
    expect(attribution.wrapperTaxEur).toBe(5)
    expect(attribution.totalEur).toBeCloseTo(1200 * 0.08 - 3 + 5, 10)
    expect(attribution.residualEur).toBeCloseTo(0, 10)
    expect(attribution.timingEur).toBeCloseTo(-12, 10)
  })

  it('credits a sale for the loss it avoided', () => {
    const attribution = attributeAction({
      amountEur: 1000,
      neutralAmountEur: 1000,
      instrumentReturn: -0.2,
      classBenchmarkReturn: -0.1,
      alternativeReturn: 0.01,
      returnIfFilledAtDecision: -0.2,
      feesEur: 0,
      slippageEur: 0,
      taxEur: 30,
      taxInAlternativeWrapperEur: 0,
      side: 'SELL',
    })
    expect(attribution.totalEur).toBeCloseTo(1000 * 0.21 - 30, 10)
    expect(attribution.selectionEur).toBeCloseTo(100, 10)
  })
})

describe('forecast attribution and postmortems', () => {
  const pm = (overrides: Partial<PostmortemInput>): PostmortemInput => ({
    subject: { kind: 'forecast', id: 'f1' },
    forecast: attributeForecast({
      distribution,
      realisedReturn: -0.2,
      realisedVariance: 0.01,
      forecastLogVariance: 0.0025,
      regimeAtIssue: 'calm',
      regimeAtResolution: 'stressed',
    }),
    recentSegmentPits: [],
    action: null,
    exAnteMarginEur: null,
    dataQualityAtDecision: 0.9,
    slippageBpsVsModel: null,
    retractedClaimsUsed: 0,
    eventsDuringWindow: [],
    thesisInvalidated: false,
    ...overrides,
  })

  it('measures direction, tail miss and volatility error', () => {
    const attribution = attributeForecast({
      distribution,
      realisedReturn: -0.2,
      realisedVariance: 0.01,
      forecastLogVariance: 0.0025,
      regimeAtIssue: 'calm',
      regimeAtResolution: 'stressed',
    })
    expect(attribution.directionHit).toBe(false)
    expect(attribution.tailMiss).toBe('lower')
    expect(attribution.volatilityLogRatio as number).toBeCloseTo(Math.log(4), 10)
    expect(attribution.regimeChanged).toBe(true)
  })

  it('calls an isolated tail miss bad luck, not a broken model', () => {
    const result = computePostmortem(
      pm({ recentSegmentPits: [0.4, 0.6, 0.3, 0.7, 0.5, 0.2, 0.8, 0.45, 0.55, 0.01] })
    )
    expect(result.primaryCause).toBe('bad_luck')
    expect(result.hypothesisDraft).toBeNull()
  })

  it('calls repeated tail misses a calibration problem and drafts a falsifiable hypothesis', () => {
    const result = computePostmortem(
      pm({ recentSegmentPits: [0.01, 0.99, 0.005, 0.5, 0.98, 0.4, 0.6, 0.02, 0.5, 0.5] })
    )
    expect(result.primaryCause).toBe('forecast_miscalibrated')
    expect(result.hypothesisDraft?.statement).toContain('trop étroites')
    expect(result.hypothesisDraft?.falsification).toContain('pré-enregistré')
  })

  it('blames data first when retracted claims were used', () => {
    expect(computePostmortem(pm({ retractedClaimsUsed: 2 })).primaryCause).toBe('data_quality')
  })

  it('reports no failure when nothing went wrong', () => {
    const fine = attributeForecast({
      distribution,
      realisedReturn: 0.01,
      realisedVariance: null,
      forecastLogVariance: null,
      regimeAtIssue: null,
      regimeAtResolution: null,
    })
    expect(computePostmortem(pm({ forecast: fine })).primaryCause).toBe('no_failure')
  })
})
