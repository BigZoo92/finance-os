import { describe, expect, it } from 'bun:test'
import { createPrng } from '../../evaluation/prng'
import {
  estimateUtilityParameters,
  kinkedCrraCertaintyEquivalent,
  preferenceLogPosterior,
  type PreferenceLearningInput,
  type RevealedChoice,
  type UtilityParameters,
} from './preference-learning'
import { cubeRow, evaluateScenarioCube } from './scenario-cube'

type Market = { readonly drift: number; readonly lossy: boolean }

/** Synthetic owner: picks among `optionCount` lognormal options by a logit over true CEs. */
const simulateChoices = (
  seed: number,
  count: number,
  truth: UtilityParameters,
  sharpness: number,
  market: Market = { drift: 0.01, lossy: false }
): RevealedChoice[] => {
  const prng = createPrng(seed)
  return Array.from({ length: count }, () => {
    const options = Array.from({ length: 4 }, () => {
      const sigma = (market.lossy ? 0.01 : 0.02) + (market.lossy ? 0.2 : 0.38) * prng.uniform()
      const premium = (0.1 + 0.5 * prng.uniform()) * sigma
      return Float64Array.from({ length: 200 }, () =>
        Math.exp(market.drift + premium + sigma * prng.normal())
      )
    })
    const utilities = options.map(
      option => sharpness * kinkedCrraCertaintyEquivalent(option, truth).ce
    )
    const maximum = Math.max(...utilities)
    const weights = utilities.map(value => Math.exp(value - maximum))
    const total = weights.reduce((sum, value) => sum + value, 0)
    let draw = prng.uniform() * total
    let chosen = 0
    while (chosen < weights.length - 1 && draw >= (weights[chosen] as number)) {
      draw -= weights[chosen] as number
      chosen += 1
    }
    return { options, chosen }
  })
}

const baseInput = (
  choices: RevealedChoice[],
  overrides: Partial<PreferenceLearningInput> = {}
): PreferenceLearningInput => ({
  declared: { relativeRiskAversion: 2, lossAversion: 1 },
  priorScale: { relativeRiskAversion: 3, lossAversion: 1 },
  choices,
  choiceSharpness: 100,
  learn: { lossAversion: false },
  ...overrides,
})

describe('kinked CRRA certainty equivalent', () => {
  const sample = Float64Array.from([1.31, 0.88, 1.05, 1.4, 0.73, 1.18, 1.02, 0.95])

  it('equals the scenario cube CRRA certainty equivalent when λ = 1', () => {
    for (const gamma of [0.5, 1, 3, 7]) {
      const cube = evaluateScenarioCube({
        instrumentCount: 1,
        horizons: [{ years: 1 }],
        scenarioCount: sample.length,
        returns: sample.map(x => x - 1),
        accounts: [{ liquidationTaxRate: 0, cashYield: [0], lossOffset: true }],
        candidates: [
          {
            label: 'X',
            positions: [{ account: 0, instrument: 0, valueEur: 1, costBasisEur: 1 }],
            cashEur: [0],
            immediateCostEur: 0,
          },
        ],
        utility: { relativeRiskAversion: gamma, initialWealthEur: 1 },
        baselineIndex: 0,
      })
      const learned = kinkedCrraCertaintyEquivalent(sample, {
        relativeRiskAversion: gamma,
        lossAversion: 1,
      }).ce
      expect(learned).toBeCloseTo(cubeRow(cube, 0, 0).certaintyEquivalentEur, 12)
    }
  })

  it('decreases with risk aversion and with loss aversion, and is continuous at γ = 1', () => {
    const ce = (gamma: number, lambda: number) =>
      kinkedCrraCertaintyEquivalent(sample, { relativeRiskAversion: gamma, lossAversion: lambda })
        .ce
    expect(ce(3, 1)).toBeLessThan(ce(1, 1))
    expect(ce(1, 2)).toBeLessThan(ce(1, 1))
    expect(ce(1, 3)).toBeLessThan(ce(1, 2))
    expect(Math.abs(ce(1 + 1e-9, 1.5) - ce(1, 1.5))).toBeLessThan(1e-9)
  })

  it('has an analytic gradient that matches central finite differences', () => {
    const step = 1e-6
    for (const [gamma, lambda] of [
      [0.6, 1.3],
      [1, 2],
      [1 + 1e-7, 1.5],
      [2.5, 1],
      [9, 3.5],
    ] as const) {
      const at = (g: number, l: number) =>
        kinkedCrraCertaintyEquivalent(sample, { relativeRiskAversion: g, lossAversion: l }).ce
      const analytic = kinkedCrraCertaintyEquivalent(sample, {
        relativeRiskAversion: gamma,
        lossAversion: lambda,
      })
      const numericGamma = (at(gamma + step, lambda) - at(gamma - step, lambda)) / (2 * step)
      const numericLambda = (at(gamma, lambda + step) - at(gamma, lambda - step)) / (2 * step)
      expect(Math.abs(analytic.dGamma - numericGamma)).toBeLessThan(
        1e-7 + 1e-5 * Math.abs(numericGamma)
      )
      expect(Math.abs(analytic.dLambda - numericLambda)).toBeLessThan(
        1e-7 + 1e-5 * Math.abs(numericLambda)
      )
    }
  })
})

describe('revealed-preference estimator', () => {
  it('matches the log-posterior gradient with finite differences', () => {
    const input = baseInput(
      simulateChoices(3, 40, { relativeRiskAversion: 3, lossAversion: 1.8 }, 80, {
        drift: 0,
        lossy: true,
      }),
      {
        learn: {},
        priorScale: { relativeRiskAversion: 1, lossAversion: 0.5 },
      }
    )
    const point = { relativeRiskAversion: 2.7, lossAversion: 1.6 }
    const { gradient } = preferenceLogPosterior(input, point)
    const step = 1e-6
    const at = (gamma: number, lambda: number) =>
      preferenceLogPosterior(input, { relativeRiskAversion: gamma, lossAversion: lambda })
        .logPosterior
    const numericGamma = (at(2.7 + step, 1.6) - at(2.7 - step, 1.6)) / (2 * step)
    const numericLambda = (at(2.7, 1.6 + step) - at(2.7, 1.6 - step)) / (2 * step)
    expect(Math.abs(gradient.relativeRiskAversion - numericGamma)).toBeLessThan(
      1e-5 * (1 + Math.abs(numericGamma))
    )
    expect(Math.abs(gradient.lossAversion - numericLambda)).toBeLessThan(
      1e-5 * (1 + Math.abs(numericLambda))
    )
  })

  it('recovers a known risk aversion from synthetic choices', () => {
    const truth = { relativeRiskAversion: 4, lossAversion: 1 }
    const result = estimateUtilityParameters(baseInput(simulateChoices(11, 400, truth, 100)))
    expect(result.status).toBe('ESTIMATED')
    expect(result.converged).toBe(true)
    expect(Math.abs(result.parameters.relativeRiskAversion - 4)).toBeLessThan(0.5)
    expect(result.parameters.lossAversion).toBe(1)
    expect(result.declared.relativeRiskAversion).toBe(2)
    // The Laplace error is informative and covers the truth; a frozen parameter has none.
    expect(result.approximateStdErr.relativeRiskAversion).toBeGreaterThan(0)
    expect(Math.abs(result.parameters.relativeRiskAversion - 4)).toBeLessThan(
      3 * result.approximateStdErr.relativeRiskAversion
    )
    expect(result.approximateStdErr.lossAversion).toBe(0)
  })

  it('recovers risk and loss aversion jointly when options straddle the reference', () => {
    const truth = { relativeRiskAversion: 2.5, lossAversion: 2.2 }
    const choices = simulateChoices(29, 800, truth, 150, { drift: -0.01, lossy: true })
    const result = estimateUtilityParameters(
      baseInput(choices, {
        declared: { relativeRiskAversion: 2, lossAversion: 1.5 },
        priorScale: { relativeRiskAversion: 2, lossAversion: 2 },
        choiceSharpness: 150,
        learn: {},
      })
    )
    expect(result.status).toBe('ESTIMATED')
    expect(result.converged).toBe(true)
    expect(Math.abs(result.parameters.relativeRiskAversion - 2.5)).toBeLessThan(0.75)
    expect(Math.abs(result.parameters.lossAversion - 2.2)).toBeLessThan(0.5)
    expect(Math.abs(result.parameters.lossAversion - 2.2)).toBeLessThan(
      3 * result.approximateStdErr.lossAversion
    )
  })

  it('refuses to move below the minimum number of choices', () => {
    const choices = simulateChoices(5, 12, { relativeRiskAversion: 8, lossAversion: 1 }, 100)
    const result = estimateUtilityParameters(baseInput(choices))
    expect(result.status).toBe('INSUFFICIENT_CHOICES')
    expect(result.parameters).toEqual({ relativeRiskAversion: 2, lossAversion: 1 })
    expect(result.iterations).toBe(0)
    expect(result.minChoices).toBe(30)
  })

  it('lets the declared profile dominate scarce evidence and yields to abundant evidence', () => {
    const truth = { relativeRiskAversion: 8, lossAversion: 1 }
    const strong = { relativeRiskAversion: 0.1, lossAversion: 1 }
    const weak = { relativeRiskAversion: 50, lossAversion: 1 }
    // Gate disabled to expose the prior itself: same 6 choices, weak vs strong prior.
    const scarceChoices = simulateChoices(5, 6, truth, 20)
    const unregularised = estimateUtilityParameters(
      baseInput(scarceChoices, { minChoices: 0, priorScale: weak })
    )
    const shrunk = estimateUtilityParameters(
      baseInput(scarceChoices, { minChoices: 0, priorScale: strong })
    )
    const pull = (value: number) => Math.abs(value - 2)
    expect(pull(unregularised.parameters.relativeRiskAversion)).toBeGreaterThan(1)
    expect(pull(shrunk.parameters.relativeRiskAversion)).toBeLessThan(
      0.25 * pull(unregularised.parameters.relativeRiskAversion)
    )
    // Abundant evidence overcomes the same strong prior.
    const abundant = estimateUtilityParameters(
      baseInput(simulateChoices(6, 600, truth, 20), { minChoices: 0, priorScale: strong })
    )
    expect(abundant.parameters.relativeRiskAversion).toBeGreaterThan(
      shrunk.parameters.relativeRiskAversion + 1
    )
  })

  it('stays inside its bounds', () => {
    const result = estimateUtilityParameters(
      baseInput(simulateChoices(8, 300, { relativeRiskAversion: 14, lossAversion: 1 }, 100), {
        bounds: { relativeRiskAversion: [1, 5], lossAversion: [1, 2] },
      })
    )
    expect(result.parameters.relativeRiskAversion).toBeLessThanOrEqual(5)
    expect(result.parameters.relativeRiskAversion).toBe(5)
    expect(result.atBound.relativeRiskAversion).toBe(true)
  })

  it('learns only continuous utility parameters, by construction', () => {
    const choices = simulateChoices(4, 40, { relativeRiskAversion: 3, lossAversion: 1 }, 100)
    // Compile-time: rules and limits are not part of the parameter type.
    const typed: UtilityParameters = {
      relativeRiskAversion: 2,
      lossAversion: 1,
      // @ts-expect-error liquidationTaxRate is not a utility parameter
      liquidationTaxRate: 0.3,
    }
    expect(typed.relativeRiskAversion).toBe(2)
    // Runtime: smuggled keys are refused wherever a parameter object is accepted.
    const smuggled = {
      relativeRiskAversion: 2,
      lossAversion: 1,
      killSwitchArmed: false,
    } as unknown as UtilityParameters
    expect(() => estimateUtilityParameters(baseInput(choices, { declared: smuggled }))).toThrow(
      /not learnable/
    )
    expect(() => estimateUtilityParameters(baseInput(choices, { priorScale: smuggled }))).toThrow(
      /not learnable/
    )
    expect(() =>
      estimateUtilityParameters(
        baseInput(choices, {
          learn: { peaEligibility: true } as unknown as NonNullable<
            PreferenceLearningInput['learn']
          >,
        })
      )
    ).toThrow(/not learnable/)
    expect(() =>
      estimateUtilityParameters(
        baseInput(choices, { bounds: { relativeRiskAversion: [0, 80], lossAversion: [1, 2] } })
      )
    ).toThrow(RangeError)
    const result = estimateUtilityParameters(baseInput(choices))
    expect(Object.keys(result.parameters).sort()).toEqual(['lossAversion', 'relativeRiskAversion'])
  })

  it('is deterministic', () => {
    const input = baseInput(
      simulateChoices(12, 60, { relativeRiskAversion: 3, lossAversion: 1 }, 100)
    )
    expect(estimateUtilityParameters(input)).toEqual(estimateUtilityParameters(input))
  })

  it('rejects malformed choices', () => {
    const [first] = simulateChoices(1, 1, { relativeRiskAversion: 2, lossAversion: 1 }, 100)
    const option = (first as RevealedChoice).options[0] as Float64Array
    expect(() => estimateUtilityParameters(baseInput([{ options: [option], chosen: 0 }]))).toThrow(
      RangeError
    )
    expect(() =>
      estimateUtilityParameters(baseInput([{ options: [option, option], chosen: 2 }]))
    ).toThrow(RangeError)
    expect(() => estimateUtilityParameters(baseInput([], { choiceSharpness: 0 }))).toThrow(
      RangeError
    )
  })
})
