import { describe, expect, test } from 'bun:test'
import { eventsDue, planEodhdRefresh } from './eodhd-budget'
import { RESEARCH_UNIVERSE } from './universe'

const TODAY = '2026-12-04'
const listed = RESEARCH_UNIVERSE.filter(entry => entry.providers.eodhd)
const bySymbol = (symbol: string) => {
  const entry = listed.find(candidate => candidate.providers.eodhd === symbol)
  if (!entry) throw new Error(`no ${symbol}`)
  return entry
}
const fresh = Object.fromEntries(
  listed.map(entry => [entry.providers.eodhd as string, { bars: TODAY, events: TODAY }])
)

describe('budgeted EODHD refresh plan', () => {
  test('never plans more calls than are left, whatever the budget', () => {
    for (const callsLeft of [0, 1, 2, 3, 7, 20, 200]) {
      const plan = planEodhdRefresh({
        entries: RESEARCH_UNIVERSE,
        heldIsins: new Set(),
        state: {},
        callsLeft,
        today: TODAY,
      })
      expect(plan.calls).toBeLessThanOrEqual(callsLeft)
      expect(plan.items.reduce((sum, item) => sum + item.calls, 0)).toBe(plan.calls)
      expect(plan.items.length + plan.deferred.length).toBe(listed.length)
    }
  })

  test('held listings come first, then the stalest, never-fetched first', () => {
    const vwrl = bySymbol('VWRL.AS')
    const state = {
      ...fresh,
      'CW8.PA': { bars: '2026-11-20', events: TODAY },
      'EWLD.PA': { bars: '2026-11-25', events: TODAY },
      'DCAM.PA': { bars: null, events: null },
    }
    const plan = planEodhdRefresh({
      entries: RESEARCH_UNIVERSE,
      heldIsins: new Set([vwrl.isin as string]),
      state,
      callsLeft: 20,
      today: TODAY,
    })
    expect(plan.items.slice(0, 4).map(item => item.symbol)).toEqual([
      'VWRL.AS',
      'DCAM.PA',
      'CW8.PA',
      'EWLD.PA',
    ])
    expect(plan.items[0]?.held).toBe(true)
  })

  test('corporate events only when due: weekly for a distributing fund, monthly otherwise', () => {
    const vwrl = bySymbol('VWRL.AS')
    const cw8 = bySymbol('CW8.PA')
    expect(vwrl.distribution).toBe('distributing')
    expect(cw8.distribution).toBe('accumulating')
    expect(eventsDue(vwrl, null, TODAY)).toBe(true)
    expect(eventsDue(vwrl, '2026-11-28', TODAY)).toBe(false)
    expect(eventsDue(vwrl, '2026-11-27', TODAY)).toBe(true)
    expect(eventsDue(cw8, '2026-11-20', TODAY)).toBe(false)
    expect(eventsDue(cw8, '2026-11-04', TODAY)).toBe(true)

    // Up to date events: one call per listing, so 20 listings fit in 20 calls.
    const plan = planEodhdRefresh({
      entries: RESEARCH_UNIVERSE,
      heldIsins: new Set(),
      state: fresh,
      callsLeft: 20,
      today: TODAY,
    })
    expect(plan.items).toHaveLength(20)
    expect(plan.items.every(item => !item.events && item.calls === 1)).toBe(true)
  })

  test('when the full fetch does not fit, the bars alone are fetched', () => {
    const plan = planEodhdRefresh({
      entries: RESEARCH_UNIVERSE,
      heldIsins: new Set(),
      state: {},
      callsLeft: 4,
      today: TODAY,
    })
    expect(plan.items.map(item => item.calls)).toEqual([3, 1])
    expect(plan.items.map(item => item.events)).toEqual([true, false])
  })

  test('filters by ISIN or EODHD symbol', () => {
    const cw8 = bySymbol('CW8.PA')
    const plan = planEodhdRefresh({
      entries: RESEARCH_UNIVERSE,
      heldIsins: new Set(),
      state: {},
      callsLeft: 20,
      today: TODAY,
      only: { isins: new Set([cw8.isin as string]), symbols: new Set(['VWRL.AS']) },
    })
    expect(plan.items.map(item => item.symbol).sort()).toEqual(['CW8.PA', 'VWRL.AS'])
    expect(plan.deferred).toEqual([])
  })
})
