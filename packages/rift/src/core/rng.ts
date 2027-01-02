/**
 * Deterministic pseudo random generator (mulberry32). Same seed, same sequence on
 * every runtime: the synthetic showcase and the seeded algorithms (k-means init)
 * rely on it. Not cryptographic.
 */
export type Rng = {
  next: () => number
  int: (minInclusive: number, maxInclusive: number) => number
  normal: (mean?: number, sd?: number) => number
  bool: (probability: number) => boolean
  pick: <T>(items: readonly T[]) => T
  weighted: <T>(items: readonly T[], weights: readonly number[]) => T
  poisson: (lambda: number) => number
  fork: (label: string) => Rng
}

/** FNV-1a 32-bit hash, used to derive stable sub-seeds from labels. */
export const hashString = (value: string): number => {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export const createRng = (seed: number): Rng => {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const rng: Rng = {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    normal: (mean = 0, sd = 1) => {
      const u1 = Math.max(next(), Number.EPSILON)
      const u2 = next()
      return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
    },
    bool: probability => next() < probability,
    pick: items => {
      const item = items[Math.floor(next() * items.length)]
      if (item === undefined) throw new Error('rng.pick on an empty list')
      return item
    },
    weighted: (items, weights) => {
      const total = weights.reduce((sum, weight) => sum + weight, 0)
      let threshold = next() * total
      for (let index = 0; index < items.length; index += 1) {
        threshold -= weights[index] ?? 0
        if (threshold <= 0) {
          const item = items[index]
          if (item !== undefined) return item
        }
      }
      const last = items[items.length - 1]
      if (last === undefined) throw new Error('rng.weighted on an empty list')
      return last
    },
    poisson: lambda => {
      // Knuth: fine for the small rates used by the simulator.
      const limit = Math.exp(-lambda)
      let count = 0
      let product = next()
      while (product > limit) {
        count += 1
        product *= next()
      }
      return count
    },
    fork: label => createRng(hashString(`${seed}:${label}`)),
  }
  return rng
}
