/**
 * Seeded pseudo-random number generator for reproducible evaluation
 * simulations (bootstrap, canaries, power and placebo studies). Evaluation code
 * never calls `Math.random`: every simulated number must be replayable from its
 * seed.
 *
 * - Core: xoshiro128** 1.1 (Blackman & Vigna, "Scrambled linear pseudorandom
 *   number generators", ACM TOMS 47(4), 2021), 128-bit state, period 2^128 − 1.
 * - Seeding: splitmix32 (a Weyl sequence through the MurmurHash3 `fmix32`
 *   finalizer) expands the 32-bit seed into the 128-bit state, so nearby seeds
 *   give unrelated streams; `fmix32` is a bijection over distinct Weyl values,
 *   so the state can never be all zeros.
 * - `uniform()` carries 53 random bits built from two 32-bit outputs, as
 *   `genrand_res53` in the MT19937 reference code.
 * - `normal()` uses the Box–Muller transform (Box & Muller, Ann. Math. Stat.
 *   29(2), 1958) and caches the second variate.
 *
 * Not cryptographically secure; never use it for secrets.
 */

export type Prng = {
  /** Uniform double in [0, 1). */
  readonly uniform: () => number
  /** Standard normal variate N(0, 1). */
  readonly normal: () => number
  /** Uniform integer in [0, n) for a positive safe integer n. */
  readonly integer: (n: number) => number
}

const MAX_SEED = 0xffff_ffff
const TWO_POW_26 = 67_108_864
const TWO_POW_53 = 9_007_199_254_740_992

const rotateLeft = (value: number, shift: number) => (value << shift) | (value >>> (32 - shift))

/** Creates an independent generator; `seed` is an integer in [0, 2^32 − 1]. */
export const createPrng = (seed: number): Prng => {
  if (!(Number.isInteger(seed) && seed >= 0 && seed <= MAX_SEED)) {
    throw new RangeError(`seed must be an integer in [0, 2^32 - 1] (received ${String(seed)}).`)
  }

  let weyl = seed | 0
  const nextSeedWord = () => {
    weyl = (weyl + 0x9e37_79b9) | 0
    let mixed = weyl
    mixed = Math.imul(mixed ^ (mixed >>> 16), 0x85eb_ca6b)
    mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2_ae35)
    return (mixed ^ (mixed >>> 16)) | 0
  }

  let s0 = nextSeedWord()
  let s1 = nextSeedWord()
  let s2 = nextSeedWord()
  let s3 = nextSeedWord()

  const nextUint32 = () => {
    const result = Math.imul(rotateLeft(Math.imul(s1, 5), 7), 9) >>> 0
    const shifted = s1 << 9
    s2 ^= s0
    s3 ^= s1
    s1 ^= s2
    s0 ^= s3
    s2 ^= shifted
    s3 = rotateLeft(s3, 11)
    return result
  }

  const uniform = () => {
    const high = nextUint32() >>> 5
    const low = nextUint32() >>> 6
    return (high * TWO_POW_26 + low) / TWO_POW_53
  }

  let spareNormal: number | undefined
  const normal = () => {
    if (spareNormal !== undefined) {
      const value = spareNormal
      spareNormal = undefined
      return value
    }
    // 1 − u lies in (0, 1], so the logarithm is finite.
    const radius = Math.sqrt(-2 * Math.log(1 - uniform()))
    const angle = 2 * Math.PI * uniform()
    spareNormal = radius * Math.sin(angle)
    return radius * Math.cos(angle)
  }

  const integer = (n: number) => {
    if (!(Number.isSafeInteger(n) && n >= 1)) {
      throw new RangeError(`n must be a positive safe integer (received ${String(n)}).`)
    }
    return Math.floor(uniform() * n)
  }

  return { uniform, normal, integer }
}
