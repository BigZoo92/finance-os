import { describe, expect, it } from 'vitest'
import {
  formatAverage,
  formatCount,
  formatDay,
  formatNumber,
  formatPeriod,
  formatShare,
  formatSigned,
  pluralize,
  typeset,
} from './format'

const NBSP = '\u00a0'

describe('figures in French', () => {
  it('agrees the noun from two on', () => {
    expect([0, 1, 1.5, 2].map(count => pluralize(count, 'partie'))).toEqual([
      'partie',
      'partie',
      'partie',
      'parties',
    ])
    expect(formatCount(1234, 'partie')).toBe(`1${NBSP}234${NBSP}parties`)
  })

  it('rounds rates and never divides by zero', () => {
    expect(formatShare(2, 3)).toBe(`67${NBSP}%`)
    expect(formatShare(0, 0)).toBe('aucune')
  })

  it('keeps a decimal below ten only for an average', () => {
    expect(formatAverage(5.94)).toBe('5,9')
    expect(formatAverage(18.6)).toBe('19')
    expect(formatNumber(0.725, 2)).toBe('0,73')
  })

  it('shows the sign of a gold lead', () => {
    expect(formatSigned(1500)).toBe(`+1${NBSP}500`)
    expect(formatSigned(-85)).toBe('-85')
    expect(formatSigned(0)).toBe('0')
  })
})

describe('dates in French', () => {
  it('reads a published day and an instant in Paris time', () => {
    expect(formatDay('2031-03-01')).toBe('1er mars')
    expect(formatDay('2031-03-01T23:30:00Z')).toBe('2 mars')
  })

  it('writes the year once inside the same year, twice across two', () => {
    expect(formatPeriod('2031-03-01', '2031-04-09')).toBe('1er mars au 9 avril 2031')
    expect(formatPeriod('2030-12-30', '2031-01-02')).toBe('30 décembre 2030 au 2 janvier 2031')
  })
})

it('sets the typography of the copy written by the API', () => {
  expect(typeset("70 % d'avance")).toBe(`70${NBSP}% d’avance`)
})
