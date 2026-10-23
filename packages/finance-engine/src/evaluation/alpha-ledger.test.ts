import { describe, expect, it } from 'bun:test'
import {
  auditLedger,
  DEFAULT_LEDGER_SCALE,
  ledgerAllotted,
  ledgerAlpha,
  ledgerShare,
} from './alpha-ledger'

describe('alpha-spending ledger', () => {
  it('telescopes: the first n slots allot n/(n + m) of α, never all of it', () => {
    for (const scale of [1, 8, DEFAULT_LEDGER_SCALE]) {
      let total = 0
      for (let slot = 1; slot <= 5_000; slot += 1) {
        total += ledgerShare(slot, scale)
        if (slot % 997 === 0 || slot === 5_000) {
          expect(total).toBeCloseTo(ledgerAllotted(slot, scale), 12)
        }
      }
      expect(total).toBeLessThan(1)
    }
    // Half of α for the first m slots, then m/i² decay.
    expect(ledgerAllotted(DEFAULT_LEDGER_SCALE)).toBe(0.5)
    expect(ledgerShare(1)).toBeCloseTo(1 / 33, 15)
    expect(ledgerShare(32)).toBeCloseTo(32 / (63 * 64), 15)
  })

  it('hands slot i the level α·γ_i, decreasing with i', () => {
    const first = ledgerAlpha({ familyAlpha: 0.05, slot: 1, scale: 32 })
    const later = ledgerAlpha({ familyAlpha: 0.05, slot: 100, scale: 32 })
    expect(first).toBeCloseTo(0.05 / 33, 15)
    expect(later).toBeLessThan(first)
    expect(() => ledgerShare(0)).toThrow(RangeError)
    expect(() => ledgerAlpha({ familyAlpha: 1, slot: 1, scale: 32 })).toThrow(RangeError)
  })

  it('lets an amendment chain share a slot and flags any other reuse', () => {
    const audit = auditLedger([
      { hash: 'a', slot: 1, scale: 32 },
      { hash: 'b', slot: 2, scale: 32 },
      // Amends a before data: inherits its slot, spends nothing more.
      { hash: 'c', slot: 1, scale: 32, amends: 'a' },
      { hash: 'd', slot: 1, scale: 32, amends: 'c' },
    ])
    expect(audit.conflicts).toEqual([])
    expect(audit.slots).toBe(2)
    expect(audit.allotted).toBeCloseTo(ledgerAllotted(2), 15)
    expect(audit.nextSlot).toBe(3)
    const reused = auditLedger([
      { hash: 'a', slot: 1, scale: 32 },
      { hash: 'b', slot: 1, scale: 32 },
    ])
    expect(reused.conflicts).toEqual([1])
    expect(auditLedger([]).nextSlot).toBe(1)
  })
})
