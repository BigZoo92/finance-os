import { describe, expect, it } from 'bun:test'
import { createExecutionIntent, executionIntentHash, intentHashIsIntact } from './intent'
import { intentInput, makeIntent } from './test-support'
import {
  BROKER_ENVIRONMENTS,
  INTENT_STATE_FOR_BROKER_STATE,
  isBrokerEnvironment,
  type BrokerAdapter,
  type BrokerEnvironment,
} from './types'

describe('broker environment', () => {
  it('has no live member in the type system', () => {
    // @ts-expect-error 'live' is not a BrokerEnvironment and never will be in this package.
    const live: BrokerEnvironment = 'live'
    // @ts-expect-error no adapter can be typed for a live environment.
    const adapter: BrokerAdapter<'live'> | null = null
    expect(isBrokerEnvironment(live)).toBe(false)
    expect(adapter).toBeNull()
    expect(BROKER_ENVIRONMENTS).toEqual(['simulation', 'paper'])
    expect(isBrokerEnvironment('paper')).toBe(true)
  })

  it('refuses an intent whose environment was forced to live at runtime', () => {
    const result = createExecutionIntent(
      intentInput({ environment: 'live' as unknown as BrokerEnvironment })
    )
    expect(result).toEqual({ ok: false, problems: ['environment'] })
  })

  it('maps every broker state onto the existing intent state machine', () => {
    expect(INTENT_STATE_FOR_BROKER_STATE.working).toBe('SUBMITTED')
    expect(INTENT_STATE_FOR_BROKER_STATE.partially_filled).toBe('PARTIALLY_FILLED')
    expect(INTENT_STATE_FOR_BROKER_STATE.unknown).toBe('UNKNOWN')
  })
})

describe('execution intent', () => {
  it('is frozen and carries a hash of its material', () => {
    const intent = makeIntent()
    expect(Object.isFrozen(intent)).toBe(true)
    expect(Object.isFrozen(intent.instrument)).toBe(true)
    expect(intentHashIsIntact(intent)).toBe(true)
    expect(() => {
      ;(intent as { limitPrice: number }).limitPrice = 999
    }).toThrow()
  })

  it('hashes the same order identically whatever its id or creation time', () => {
    const a = makeIntent({ id: 'a' })
    const b = makeIntent({ id: 'b', createdAt: '2026-10-21T10:00:00.000Z' })
    expect(a.canonicalHash).toBe(b.canonicalHash)
    expect(makeIntent({ limitPrice: 100.6 }).canonicalHash).not.toBe(a.canonicalHash)
  })

  it('detects a modified copy', () => {
    const intent = makeIntent()
    const modified = { ...intent, size: { kind: 'quantity' as const, quantity: 20 } }
    expect(intentHashIsIntact(modified)).toBe(false)
    expect(executionIntentHash(modified)).not.toBe(intent.canonicalHash)
  })

  it('refuses a declared notional that understates the exposure the caps are checked on', () => {
    expect(createExecutionIntent(intentInput({ notionalEur: 100 }))).toEqual({
      ok: false,
      problems: ['notionalEur'],
    })
    const usd = { conid: '265598', isin: 'US0378331005', symbol: 'AAPL', currency: 'USD' }
    // A foreign instrument needs an explicit rate; its notional in EUR must cover quantity × limit × rate.
    expect(createExecutionIntent(intentInput({ instrument: usd, notionalEur: 201 }))).toEqual({
      ok: false,
      problems: ['fxToEur'],
    })
    expect(
      createExecutionIntent(intentInput({ instrument: usd, fxToEur: 0.92, notionalEur: 150 }))
    ).toEqual({ ok: false, problems: ['notionalEur'] })
    expect(
      createExecutionIntent(intentInput({ instrument: usd, fxToEur: 0.92, notionalEur: 185 })).ok
    ).toBe(true)
  })

  it('refuses invalid material instead of correcting it', () => {
    const result = createExecutionIntent(
      intentInput({
        instrument: { conid: null, isin: null, symbol: null, currency: 'eur' },
        limitPrice: Number.NaN,
      })
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.problems).toEqual(['instrument', 'instrument.currency', 'limitPrice'])
    }
  })
})
