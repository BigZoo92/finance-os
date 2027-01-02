import { expect, it } from 'vitest'
import { attackSpeedAtLevel, MAX_LEVEL, statAtLevel } from './stats'

it('starts at the base value and earns the whole growth at the last level', () => {
  expect(statAtLevel(600, 100, 1)).toBe(600)
  expect(statAtLevel(600, 100, MAX_LEVEL)).toBeCloseTo(600 + 100 * 17)
})

it('grows slowly first, as the official formula does', () => {
  expect(statAtLevel(600, 100, 2)).toBeCloseTo(672)
  expect(statAtLevel(600, 100, 6)).toBeCloseTo(995)
})

it('grows attack speed as a percentage of its base', () => {
  expect(attackSpeedAtLevel(0.6, 3, 1)).toBeCloseTo(0.6)
  expect(attackSpeedAtLevel(0.6, 3, MAX_LEVEL)).toBeCloseTo(0.6 * 1.51)
})
