import { describe, expect, it } from 'bun:test'
import { createPrng } from '../evaluation/prng'
import {
  fitGaussianHmm,
  forwardBackward,
  forwardFilter,
  sortHmmStates,
  type GaussianHmm,
} from './hmm'

const TRUE_MODEL: GaussianHmm = {
  states: 3,
  dimension: 2,
  initial: [0.2, 0.5, 0.3],
  transition: [
    [0.97, 0.02, 0.01],
    [0.02, 0.96, 0.02],
    [0.01, 0.03, 0.96],
  ],
  means: [
    [-1, 0.2],
    [0, 0.5],
    [1.5, 0.8],
  ],
  variances: [
    [0.04, 0.01],
    [0.09, 0.02],
    [0.16, 0.02],
  ],
}

/** Draws a state path and observations from `model` (seeded). */
const simulate = (model: GaussianHmm, length: number, seed: number) => {
  const prng = createPrng(seed)
  const draw = (probabilities: readonly number[]) => {
    let u = prng.uniform()
    for (const [k, probability] of probabilities.entries()) {
      u -= probability
      if (u < 0) return k
    }
    return probabilities.length - 1
  }
  const states: number[] = []
  const observations: number[][] = []
  let state = draw(model.initial)
  for (let t = 0; t < length; t += 1) {
    if (t > 0) state = draw(model.transition[state] as readonly number[])
    states.push(state)
    const means = model.means[state] as readonly number[]
    const variances = model.variances[state] as readonly number[]
    observations.push(
      means.map((mean, d) => mean + Math.sqrt(variances[d] as number) * prng.normal())
    )
  }
  return { states, observations }
}

const row = (flat: Float64Array, t: number, width: number) =>
  Array.from(flat.subarray(t * width, (t + 1) * width))

const fitOptions = { states: 3, seed: 42 } as const

describe('Gaussian HMM — inference', () => {
  it('matches a forward recursion computed by hand on a 2-state model', () => {
    const model: GaussianHmm = {
      states: 2,
      dimension: 1,
      initial: [0.5, 0.5],
      transition: [
        [0.9, 0.1],
        [0.2, 0.8],
      ],
      means: [[0], [2]],
      variances: [[1], [1]],
    }
    const phi = (x: number) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)
    // y1 = 0: P(s1 = 0 | y1) = φ(0) / (φ(0) + φ(2)) = 1 / (1 + e^{-2}).
    const p0 = 1 / (1 + Math.exp(-2))
    // y2 = 1 is equidistant from both means: the filter equals the prediction.
    const predicted0 = p0 * 0.9 + (1 - p0) * 0.2
    const { filtered, logLikelihood } = forwardFilter(model, [[0], [1]])
    expect(filtered[0]).toBeCloseTo(p0, 14)
    expect(filtered[1]).toBeCloseTo(1 - p0, 14)
    expect(filtered[2]).toBeCloseTo(predicted0, 14)
    expect(filtered[3]).toBeCloseTo(1 - predicted0, 14)
    expect(logLikelihood).toBeCloseTo(Math.log(0.5 * phi(0) + 0.5 * phi(2)) + Math.log(phi(1)), 12)
  })

  it('forward filter equals the smoothed marginal at the final observation only', () => {
    const { observations } = simulate(TRUE_MODEL, 400, 1)
    const { filtered, smoothed, logLikelihood } = forwardBackward(TRUE_MODEL, observations)
    const last = observations.length - 1
    for (let k = 0; k < 3; k += 1) {
      expect(filtered[last * 3 + k]).toBeCloseTo(smoothed[last * 3 + k] as number, 12)
    }
    // Earlier, smoothing uses observations after t and differs from the filter.
    let largestGap = 0
    for (let t = 0; t < last; t += 1) {
      for (let k = 0; k < 3; k += 1) {
        largestGap = Math.max(
          largestGap,
          Math.abs((filtered[t * 3 + k] as number) - (smoothed[t * 3 + k] as number))
        )
      }
    }
    expect(largestGap).toBeGreaterThan(0.1)
    expect(forwardFilter(TRUE_MODEL, observations).logLikelihood).toBe(logLikelihood)
  })

  it('never changes the filtered state at t when observations after t are added', () => {
    const { observations } = simulate(TRUE_MODEL, 600, 2)
    const full = forwardFilter(TRUE_MODEL, observations).filtered
    for (const length of [1, 2, 37, 300, 599]) {
      const prefix = forwardFilter(TRUE_MODEL, observations.slice(0, length)).filtered
      // Byte-identical, not merely close.
      expect(Array.from(prefix)).toEqual(Array.from(full.subarray(0, length * 3)))
    }
    // The smoothed marginal at t, by contrast, moves when the future is appended.
    const shortSmoothed = forwardBackward(TRUE_MODEL, observations.slice(0, 300)).smoothed
    const fullSmoothed = forwardBackward(TRUE_MODEL, observations).smoothed
    let moved = 0
    for (let t = 0; t < 300; t += 1) {
      moved = Math.max(
        moved,
        Math.abs((shortSmoothed[t * 3] as number) - (fullSmoothed[t * 3] as number))
      )
    }
    expect(moved).toBeGreaterThan(0)
  })

  it('stays finite on sequences long enough to underflow unscaled recursions', () => {
    const { observations } = simulate(TRUE_MODEL, 5000, 3)
    // Shift every observation far into the tails of all states.
    const far = observations.map(values => values.map(value => value + 25))
    const { filtered, logLikelihood } = forwardFilter(TRUE_MODEL, far)
    expect(Number.isFinite(logLikelihood)).toBe(true)
    expect(logLikelihood).toBeLessThan(-1e6)
    for (let t = 0; t < far.length; t += 1) {
      const sum = row(filtered, t, 3).reduce((a, b) => a + b, 0)
      expect(Math.abs(sum - 1)).toBeLessThan(1e-12)
    }
  })

  it('rejects malformed models and observations', () => {
    expect(() => forwardFilter(TRUE_MODEL, [])).toThrow(RangeError)
    expect(() => forwardFilter(TRUE_MODEL, [[0]])).toThrow(RangeError)
    expect(() => forwardFilter(TRUE_MODEL, [[0, Number.NaN]])).toThrow(RangeError)
    expect(() =>
      forwardFilter(
        {
          ...TRUE_MODEL,
          variances: [
            [0, 1],
            [1, 1],
            [1, 1],
          ],
        },
        [[0, 0]]
      )
    ).toThrow(RangeError)
    expect(() => fitGaussianHmm([[0], [1]], fitOptions)).toThrow(RangeError)
  })
})

describe('Gaussian HMM — Baum–Welch fit', () => {
  const { states, observations } = simulate(TRUE_MODEL, 3000, 4)
  const fit = fitGaussianHmm(observations, fitOptions)
  const sorted = sortHmmStates(fit.model, 0).model

  it('recovers the parameters of a simulated 3-state model', () => {
    for (let k = 0; k < 3; k += 1) {
      for (let d = 0; d < 2; d += 1) {
        const mean = (sorted.means[k] as readonly number[])[d] as number
        const expected = (TRUE_MODEL.means[k] as readonly number[])[d] as number
        expect(Math.abs(mean - expected)).toBeLessThan(0.05)
        const variance = (sorted.variances[k] as readonly number[])[d] as number
        const expectedVariance = (TRUE_MODEL.variances[k] as readonly number[])[d] as number
        expect(Math.abs(variance / expectedVariance - 1)).toBeLessThan(0.15)
      }
      const stay = (sorted.transition[k] as readonly number[])[k] as number
      expect(
        Math.abs(stay - ((TRUE_MODEL.transition[k] as readonly number[])[k] as number))
      ).toBeLessThan(0.02)
    }
    expect(fit.converged).toBe(true)
  })

  it('filters the true hidden state with high accuracy', () => {
    const { filtered } = forwardFilter(sorted, observations)
    let correct = 0
    for (let t = 0; t < observations.length; t += 1) {
      const p = row(filtered, t, 3)
      if (p.indexOf(Math.max(...p)) === states[t]) correct += 1
    }
    expect(correct / observations.length).toBeGreaterThan(0.95)
  })

  it('never decreases the log-likelihood across EM iterations', () => {
    const trace = fit.logLikelihoodTrace
    expect(trace.length).toBeGreaterThan(2)
    for (let i = 1; i < trace.length; i += 1) {
      expect(trace[i] as number).toBeGreaterThanOrEqual(
        (trace[i - 1] as number) - 1e-9 * Math.abs(trace[i - 1] as number)
      )
    }
    expect(fit.logLikelihood).toBe(trace.at(-1) as number)
  })

  it('keeps the start with the best final log-likelihood', () => {
    expect(fit.startLogLikelihoods).toHaveLength(5)
    expect(fit.logLikelihood).toBe(Math.max(...fit.startLogLikelihoods))
  })

  it('is deterministic for a fixed seed', () => {
    const again = fitGaussianHmm(observations, fitOptions)
    expect(JSON.stringify(again)).toBe(JSON.stringify(fit))
  })

  it('keeps variances above the floor when a state collapses on one value', () => {
    const constant = Array.from({ length: 200 }, (_, t) => [t < 100 ? 0 : 1 + (t % 7) * 0.1])
    const degenerate = fitGaussianHmm(constant, { states: 3, seed: 1, varianceFloorRatio: 1e-3 })
    let globalMean = 0
    for (const [value] of constant) globalMean += (value as number) / constant.length
    let globalVariance = 0
    for (const [value] of constant)
      globalVariance += ((value as number) - globalMean) ** 2 / constant.length
    for (const variances of degenerate.model.variances) {
      expect(variances[0] as number).toBeGreaterThanOrEqual(1e-3 * globalVariance * (1 - 1e-12))
    }
    expect(Number.isFinite(degenerate.logLikelihood)).toBe(true)
  })

  it('relabels states consistently', () => {
    const shuffled: GaussianHmm = {
      ...TRUE_MODEL,
      initial: [0.3, 0.2, 0.5],
      transition: [
        [0.96, 0.01, 0.03],
        [0.01, 0.97, 0.02],
        [0.02, 0.02, 0.96],
      ],
      means: [TRUE_MODEL.means[2], TRUE_MODEL.means[0], TRUE_MODEL.means[1]] as number[][],
      variances: [
        TRUE_MODEL.variances[2],
        TRUE_MODEL.variances[0],
        TRUE_MODEL.variances[1],
      ] as number[][],
    }
    const { model, permutation } = sortHmmStates(shuffled, 0)
    expect(permutation).toEqual([1, 2, 0])
    expect(model.means).toEqual(TRUE_MODEL.means.map(values => [...values]))
    const before = forwardFilter(shuffled, observations.slice(0, 50)).filtered
    const after = forwardFilter(model, observations.slice(0, 50)).filtered
    for (let t = 0; t < 50; t += 1) {
      for (let k = 0; k < 3; k += 1) {
        expect(after[t * 3 + k]).toBeCloseTo(
          before[t * 3 + (permutation[k] as number)] as number,
          12
        )
      }
    }
  })
})
