import { describe, expect, it } from 'vitest'
import { nearestFontStretch, parsePolygon, resolveLength } from './snapshot'

const box = { left: 100, top: 50, width: 200, height: 80 }

describe('nearestFontStretch', () => {
  it('maps a variable width to the closest named one', () => {
    expect(nearestFontStretch(150)).toBe('extra-expanded')
    expect(nearestFontStretch(60)).toBe('extra-condensed')
    expect(nearestFontStretch(101)).toBe('normal')
  })
})

describe('resolveLength', () => {
  it('resolves pixels, percentages and calc sums', () => {
    expect(resolveLength('12px', 200)).toBe(12)
    expect(resolveLength('25%', 200)).toBe(50)
    expect(resolveLength('calc(100% - 12px)', 200)).toBe(188)
  })
})

describe('parsePolygon', () => {
  it('places the points of a notched panel in the viewport', () => {
    expect(parsePolygon('polygon(0% 0%, calc(100% - 20px) 0%, 100% 20px, 100% 100%)', box)).toEqual(
      [
        [100, 50],
        [280, 50],
        [300, 70],
        [300, 130],
      ]
    )
  })

  it('ignores the other clip shapes', () => {
    expect(parsePolygon('none', box)).toBeNull()
    expect(parsePolygon('inset(0px 0px 10px)', box)).toBeNull()
  })
})
