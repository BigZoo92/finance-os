import { describe, expect, it } from 'bun:test'
import {
  canTransition,
  circuitBreaker,
  DEFAULT_AUTOMATION_LIMITS,
  preTradeChecks,
  simulateFill,
  type SimulatedIntent,
} from './simulation'

const intent: SimulatedIntent = {
  side: 'BUY',
  instrumentId: 'isin:IE00B4L5Y983',
  venueId: 'ibkr_ie',
  quantity: 10,
  limitPrice: 101,
  notionalEur: 1_010,
}

const healthy: Parameters<typeof preTradeChecks>[0] = {
  intent,
  killSwitch: 'ARMED',
  venueAuthorization: 'authorized',
  referencePriceEur: 100,
  priceAgeHours: 2,
  todayNotionalEur: 0,
  limits: DEFAULT_AUTOMATION_LIMITS,
}

describe('simulated automation', () => {
  it('only allows the declared state transitions', () => {
    expect(canTransition('PROPOSED', 'AWAITING_APPROVAL')).toBe(true)
    expect(canTransition('PROPOSED', 'SUBMITTED')).toBe(false)
    expect(canTransition('FILLED', 'CANCELLED')).toBe(false)
    expect(canTransition('UNKNOWN', 'FILLED')).toBe(true)
  })

  it('lets reconciliation return a located UNKNOWN order to SUBMITTED, and nothing earlier', () => {
    expect(canTransition('UNKNOWN', 'SUBMITTED')).toBe(true)
    // Locating an order never re-opens the submission itself, nor its approval.
    for (const earlier of ['SUBMITTING', 'APPROVED', 'AWAITING_APPROVAL', 'PROPOSED'] as const) {
      expect(canTransition('UNKNOWN', earlier)).toBe(false)
    }
    // Final states stay final.
    for (const final of ['FILLED', 'CANCELLED', 'REJECTED', 'RISK_REJECTED', 'EXPIRED'] as const) {
      expect(canTransition(final, 'SUBMITTED')).toBe(false)
      expect(canTransition(final, 'UNKNOWN')).toBe(false)
    }
  })

  it('passes a sound order and blocks each failing control', () => {
    expect(preTradeChecks(healthy).passed).toBe(true)
    const failing = (overrides: Partial<typeof healthy>) =>
      preTradeChecks({ ...healthy, ...overrides })
        .checks.filter(check => !check.passed)
        .map(check => check.check)
    expect(failing({ killSwitch: 'TRIPPED' })).toEqual(['kill_switch_armed'])
    expect(failing({ killSwitch: null })).toEqual(['kill_switch_armed'])
    expect(failing({ venueAuthorization: 'unknown' })).toEqual(['venue_authorized'])
    expect(failing({ intent: { ...intent, notionalEur: 2_500 } })).toEqual(['order_limit'])
    expect(failing({ todayNotionalEur: 4_500 })).toEqual(['daily_limit'])
    expect(failing({ priceAgeHours: 100 })).toEqual(['reference_price_fresh'])
    expect(failing({ intent: { ...intent, limitPrice: 110 } })).toEqual(['price_collar'])
    expect(failing({ referencePriceEur: null, priceAgeHours: null })).toEqual([
      'reference_price_fresh',
      'price_collar',
    ])
  })

  it('fills within the limit with slippage and fees, deterministically', () => {
    const fill = simulateFill({ intent, referencePriceEur: 100, limits: DEFAULT_AUTOMATION_LIMITS })
    expect(fill).toEqual({ filled: true, price: 100.05, quantity: 10, feesEur: 1 })
    expect(
      simulateFill({
        intent: { ...intent, limitPrice: 100 },
        referencePriceEur: 100,
        limits: DEFAULT_AUTOMATION_LIMITS,
      }).filled
    ).toBe(false)
    const sell = simulateFill({
      intent: { ...intent, side: 'SELL', limitPrice: 99 },
      referencePriceEur: 100,
      limits: DEFAULT_AUTOMATION_LIMITS,
    })
    expect(sell).toMatchObject({ filled: true, price: 99.95 })
  })

  it('trips the circuit breaker after repeated rejections', () => {
    expect(circuitBreaker({ recentRejections: 2, limits: DEFAULT_AUTOMATION_LIMITS }).tripped).toBe(
      false
    )
    expect(circuitBreaker({ recentRejections: 3, limits: DEFAULT_AUTOMATION_LIMITS }).tripped).toBe(
      true
    )
  })
})
