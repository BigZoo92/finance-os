/**
 * Standard normal distribution helpers for the evaluation statistics.
 *
 * - `normalCdf`: algorithm 5666 of Hart, "Computer Approximations" (1968), in
 *   the form published by West, "Better approximations to cumulative normal
 *   functions", Wilmott Magazine (2005). The tail is computed directly (no
 *   cancellation). Measured against `erfc` on a 0.01 grid over [−37, 8]:
 *   absolute error ≤ 2.3e-16; relative error < 5e-11 for x ≥ −5 and < 1e-8
 *   below (probabilities under 3e-7).
 * - `normalQuantile`: Acklam's rational approximation (relative error below
 *   1.15e-9, 2003) refined by one Halley step on `normalCdf`. The upper half
 *   is mirrored from the lower one (Φ⁻¹(p) = −Φ⁻¹(1 − p) for p > ½, with
 *   1 − p exact), so both tails share the lower-tail precision. Error ≤ 1e-14
 *   for p ≥ 1e-3, ≤ 1e-9 down to p = 1e-20.
 */

const SQRT_TWO_PI = Math.sqrt(2 * Math.PI)

/** Evaluates a polynomial with coefficients ordered from the highest degree down. */
const horner = (coefficients: readonly number[], x: number): number =>
  coefficients.reduce((accumulator, coefficient) => accumulator * x + coefficient, 0)

const HART_NUMERATOR = [
  0.035_262_496_599_891_1, 0.700_383_064_443_688, 6.373_962_203_531_65, 33.912_866_078_383,
  112.079_291_497_871, 221.213_596_169_931, 220.206_867_912_376,
]
const HART_DENOMINATOR = [
  0.088_388_347_648_318_4, 1.755_667_163_182_64, 16.064_177_579_207, 86.780_732_202_946_1,
  296.564_248_779_674, 637.333_633_378_831, 793.826_512_519_948, 440.413_735_824_752,
]

/** φ(x) = exp(−x²/2) / √(2π). */
export const normalPdf = (x: number): number => Math.exp(-0.5 * x * x) / SQRT_TWO_PI

/** Φ(x) = P(Z ≤ x) for Z ~ N(0, 1). `NaN` propagates like `Math` functions. */
export const normalCdf = (x: number): number => {
  const z = Math.abs(x)
  let tail = 0
  if (z <= 37) {
    const gaussian = Math.exp(-0.5 * z * z)
    if (z < 7.071_067_811_865_47) {
      tail = (gaussian * horner(HART_NUMERATOR, z)) / horner(HART_DENOMINATOR, z)
    } else {
      const continuedFraction = z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))))
      tail = gaussian / continuedFraction / 2.506_628_274_631
    }
  }
  return x > 0 ? 1 - tail : tail
}

const ACKLAM_A = [
  -39.696_830_286_653_76, 220.946_098_424_520_5, -275.928_510_446_968_7, 138.357_751_867_269,
  -30.664_798_066_147_16, 2.506_628_277_459_239,
]
const ACKLAM_B = [
  -54.476_098_798_224_06, 161.585_836_858_040_9, -155.698_979_859_886_6, 66.801_311_887_719_72,
  -13.280_681_552_885_72, 1,
]
const ACKLAM_C = [
  -0.007_784_894_002_430_293, -0.322_396_458_041_136_5, -2.400_758_277_161_838,
  -2.549_732_539_343_734, 4.374_664_141_464_968, 2.938_163_982_698_783,
]
const ACKLAM_D = [
  0.007_784_695_709_041_462, 0.322_467_129_070_039_8, 2.445_134_137_142_996, 3.754_408_661_907_416,
  1,
]
const ACKLAM_LOW_REGION = 0.024_25

/** Acklam's initial estimate for p in (0, 0.5]. */
const acklamLowerHalf = (p: number): number => {
  if (p < ACKLAM_LOW_REGION) {
    const q = Math.sqrt(-2 * Math.log(p))
    return horner(ACKLAM_C, q) / horner(ACKLAM_D, q)
  }
  const q = p - 0.5
  const r = q * q
  return (horner(ACKLAM_A, r) * q) / horner(ACKLAM_B, r)
}

/** Φ⁻¹(p), the standard normal quantile; ±Infinity at p = 0 or 1. */
export const normalQuantile = (probability: number): number => {
  if (!(probability >= 0 && probability <= 1)) {
    throw new RangeError(`probability must lie in [0, 1] (received ${String(probability)}).`)
  }
  if (probability === 0) {
    return Number.NEGATIVE_INFINITY
  }
  if (probability === 1) {
    return Number.POSITIVE_INFINITY
  }
  if (probability > 0.5) {
    // 1 − p is exact for p in [0.5, 1] (Sterbenz lemma).
    return -normalQuantile(1 - probability)
  }
  const estimate = acklamLowerHalf(probability)
  if (estimate < -37) {
    // Beyond the range where normalCdf is non-zero, refinement cannot help.
    return estimate
  }
  // One Halley step: e = Φ(x) − p, u = e / φ(x), x ← x − u / (1 + x·u/2).
  const error = normalCdf(estimate) - probability
  const step = error * SQRT_TWO_PI * Math.exp(0.5 * estimate * estimate)
  return estimate - step / (1 + 0.5 * estimate * step)
}
