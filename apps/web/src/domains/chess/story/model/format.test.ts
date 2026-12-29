import { describe, expect, it } from 'vitest'
import {
  createCalendar,
  formatCount,
  formatPercent,
  formatSeconds,
  frenchSan,
  opponentLabel,
  plural,
} from './format'

const NBSP = '\u00a0'

describe('copy', () => {
  it('agrees with the number', () => {
    expect(plural(0, 'mat')).toBe(`0${NBSP}mat`)
    expect(plural(1, 'partie analysée', 'parties analysées')).toBe(`1${NBSP}partie analysée`)
    expect(plural(2, 'partie analysée', 'parties analysées')).toBe(`2${NBSP}parties analysées`)
  })

  it('writes French figures', () => {
    expect(formatCount(1234)).toBe(`1${NBSP}234`)
    expect(formatPercent(0.525)).toBe(`53${NBSP}%`)
    expect(formatSeconds(45)).toBe(`45${NBSP}s`)
    expect(formatSeconds(125)).toBe(`2${NBSP}min${NBSP}5`)
    expect(opponentLabel(null)).toBe('adversaire sans classement')
  })

  it('translates the pieces of a move', () => {
    expect(frenchSan('Nxf7+')).toBe('Cxf7+')
    expect(frenchSan('e8=Q#')).toBe('e8=D#')
    expect(frenchSan('O-O-O')).toBe('O-O-O')
  })
})

describe('createCalendar', () => {
  const late = '2031-03-01T23:30:00Z'

  it('reads dates in the timezone of the story', () => {
    expect(createCalendar('UTC').day(late)).toBe(`1er${NBSP}mars`)
    expect(createCalendar('Europe/Paris').day(late)).toBe(`2${NBSP}mars`)
    expect(createCalendar('Europe/Paris').clock(late)).toBe(`0${NBSP}h${NBSP}30`)
  })

  it('names a span and a run of days', () => {
    const calendar = createCalendar('UTC')
    expect(calendar.range('2030-12-01T10:00:00Z', late)).toBe(
      `du 1er${NBSP}décembre 2030 au 1er${NBSP}mars 2031`
    )
    expect(calendar.period('2031-01-01T10:00:00Z', late)).toBe('en 2031')
    expect(calendar.days(['2031-03-02T10:00:00Z', '2031-03-02T11:00:00Z'])).toBe(`Le 2${NBSP}mars`)
    expect(calendar.days(['2031-03-02T10:00:00Z', '2031-03-03T10:00:00Z'])).toBe(
      `Les 2 et 3${NBSP}mars`
    )
    expect(calendar.dayOr(null)).toBe('date inconnue')
  })
})
