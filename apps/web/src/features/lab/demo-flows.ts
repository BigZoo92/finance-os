/**
 * Deterministic demo cash flows for the recurrence spiral: 90 days ending on the demo
 * "today", with a salary, rent and subscriptions on fixed days, weekly groceries, small
 * irregular spending from a seeded generator, and one exceptional repair. Fictional.
 */
import type { FlowTransaction } from './recurrence-spiral'

const END = Date.parse('2026-02-28T00:00:00Z')
const DAY_MS = 86_400_000
const DAYS = 90

// Small linear congruential generator: same sequence on every render and machine.
const seeded = (seed: number) => {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

export const buildDemoFlowTransactions = (): FlowTransaction[] => {
  const random = seeded(20_260_228)
  const out: FlowTransaction[] = []
  for (let index = DAYS - 1; index >= 0; index -= 1) {
    const date = new Date(END - index * DAY_MS)
    const bookingDate = date.toISOString().slice(0, 10)
    const day = date.getUTCDate()
    const weekday = date.getUTCDay()
    if (day === 28) out.push({ bookingDate, amount: 2_850 })
    if (day === 5) out.push({ bookingDate, amount: -1_180 })
    if (day === 12) out.push({ bookingDate, amount: -12.99 })
    if (day === 20) out.push({ bookingDate, amount: -49.99 })
    if (day === 2) out.push({ bookingDate, amount: -35 })
    if (weekday === 6) out.push({ bookingDate, amount: -Math.round(60 + random() * 50) })
    if (weekday !== 0 && random() < 0.45) {
      out.push({ bookingDate, amount: -Math.round((4 + random() * 22) * 100) / 100 })
    }
    if (bookingDate === '2026-01-09') out.push({ bookingDate, amount: -420 })
  }
  return out
}
