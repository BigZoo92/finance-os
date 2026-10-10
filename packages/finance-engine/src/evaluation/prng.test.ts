import { describe, expect, it } from 'bun:test'
import { createPrng } from './prng'

const draw = (count: number, next: () => number) => Array.from({ length: count }, next)

describe('createPrng', () => {
  it('reproduces an independent implementation of splitmix32 + xoshiro128** + 53-bit uniforms', () => {
    // Expected values come from a separate Python implementation of the same
    // algorithms, whose xoshiro128** core reproduces the reference C output
    // for state {1, 2, 3, 4}: 11520, 0, 5927040, 70819200, 2031721883, …
    const prng = createPrng(42)
    expect(draw(4, prng.uniform)).toEqual([
      0.660_615_720_800_162_1, 0.111_701_963_953_222_4, 0.079_105_645_614_491_4,
      0.015_209_237_180_418,
    ])
    expect(createPrng(0xffff_ffff).uniform()).toBe(0.194_618_414_695_072_13)
  })

  it('is deterministic per seed and decorrelated across nearby seeds', () => {
    expect(draw(5, createPrng(7).normal)).toEqual(draw(5, createPrng(7).normal))
    const first = draw(20_000, createPrng(1).uniform)
    const second = draw(20_000, createPrng(2).uniform)
    expect(first).not.toEqual(second)
    let covariance = 0
    for (const [index, value] of first.entries()) {
      covariance += (value - 0.5) * ((second[index] ?? 0.5) - 0.5)
    }
    // Correlation of two independent uniform streams: sd ≈ 1/√20000 ≈ 0.007.
    expect(Math.abs(covariance / 20_000 / (1 / 12))).toBeLessThan(0.03)
  })

  it('draws uniforms in [0, 1) with the right moments', () => {
    const values = draw(100_000, createPrng(3).uniform)
    expect(values.every(value => value >= 0 && value < 1)).toBe(true)
    const mean = values.reduce((total, value) => total + value, 0) / values.length
    const variance = values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.005)
    expect(Math.abs(variance - 1 / 12)).toBeLessThan(0.002)
  })

  it('draws standard normals', () => {
    const values = draw(100_000, createPrng(4).normal)
    const mean = values.reduce((total, value) => total + value, 0) / values.length
    const variance = values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length
    const beyond = values.filter(value => Math.abs(value) > 1.959_963_984_540_054).length
    expect(Math.abs(mean)).toBeLessThan(0.015)
    expect(Math.abs(variance - 1)).toBeLessThan(0.02)
    expect(Math.abs(beyond / values.length - 0.05)).toBeLessThan(0.004)
  })

  it('draws integers uniformly in [0, n)', () => {
    const prng = createPrng(5)
    const counts = Array.from({ length: 10 }, () => 0)
    for (let index = 0; index < 100_000; index += 1) {
      const value = prng.integer(10)
      counts[value] = (counts[value] ?? 0) + 1
    }
    for (const count of counts) {
      expect(Math.abs(count / 10_000 - 1)).toBeLessThan(0.05)
    }
    expect(() => prng.integer(0)).toThrow(RangeError)
    expect(() => prng.integer(2.5)).toThrow(RangeError)
  })

  it('rejects seeds outside the unsigned 32-bit range', () => {
    for (const seed of [-1, 1.5, 2 ** 32, Number.NaN]) {
      expect(() => createPrng(seed)).toThrow(RangeError)
    }
  })
})
