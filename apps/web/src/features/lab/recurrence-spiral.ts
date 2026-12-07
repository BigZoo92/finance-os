/**
 * Recurrence spiral: lays daily cash flows on a calendar spiral where one turn is one
 * month (or one week). Flows that recur on the same day of the cycle line up as
 * spokes; irregular spending scatters. Pure functions only: the component renders
 * the layout, tests pin the arithmetic.
 *
 * Amounts are summed in integer cents so a day's total never drifts.
 */

export type CyclePeriod = 'month' | 'week'

export interface FlowTransaction {
  bookingDate: string
  amount: number
}

/** One calendar day; inflow and outflow are non-negative magnitudes in euros. */
export interface DailyFlow {
  date: string
  inflow: number
  outflow: number
}

const toCents = (value: number) => Math.round(value * 100)
const DAY_MS = 86_400_000
const MAX_SPAN_DAYS = 400

const parseDay = (date: string) => Date.parse(`${date}T00:00:00Z`)
const formatDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** Aggregates transactions per day and fills missing days so the spiral stays continuous. */
export const toDailyFlows = (transactions: readonly FlowTransaction[]): DailyFlow[] => {
  const cents = new Map<string, { inflow: number; outflow: number }>()
  for (const { bookingDate, amount } of transactions) {
    if (!Number.isFinite(amount) || Number.isNaN(parseDay(bookingDate))) continue
    const day = cents.get(bookingDate) ?? { inflow: 0, outflow: 0 }
    const value = toCents(amount)
    if (value >= 0) day.inflow += value
    else day.outflow -= value
    cents.set(bookingDate, day)
  }
  if (cents.size === 0) return []
  const days = [...cents.keys()].map(parseDay)
  const last = Math.max(...days)
  // A bogus far-past date must not create a huge continuous series: keep a bounded window.
  const first = Math.max(Math.min(...days), last - MAX_SPAN_DAYS * DAY_MS)
  const flows: DailyFlow[] = []
  for (let ms = first; ms <= last; ms += DAY_MS) {
    const date = formatDay(ms)
    const day = cents.get(date)
    flows.push({ date, inflow: (day?.inflow ?? 0) / 100, outflow: (day?.outflow ?? 0) / 100 })
  }
  return flows
}

/** Position of a day in its cycle: slot (day of month 1-31, or weekday 0 = Monday) and turn fraction. */
export const cyclePosition = (date: string, period: CyclePeriod) => {
  const d = new Date(parseDay(date))
  if (period === 'week') {
    const slot = (d.getUTCDay() + 6) % 7
    return { slot, fraction: slot / 7 }
  }
  // A fixed 31-slot month: the same day number sits at the same angle in every month, so
  // recurring flows align exactly; short months leave an honest gap before the 1st.
  const day = d.getUTCDate()
  return { slot: day, fraction: (day - 1) / 31 }
}

export interface SpiralMark extends DailyFlow {
  turn: number
  angle: number
  radius: number
  slot: number
}

/**
 * Turn index counts calendar months (or ISO weeks) from the first day; the angle starts at
 * 12 o'clock and runs clockwise. radius = inner + (turn + fraction) * gap.
 */
export const spiralLayout = (
  flows: readonly DailyFlow[],
  period: CyclePeriod,
  { inner, gap }: { inner: number; gap: number }
): SpiralMark[] => {
  const first = flows[0]
  if (!first) return []
  const start = new Date(parseDay(first.date))
  const startWeek = Math.floor((parseDay(first.date) / DAY_MS + 3) / 7)
  return flows.map(flow => {
    const d = new Date(parseDay(flow.date))
    const { slot, fraction } = cyclePosition(flow.date, period)
    const turn =
      period === 'month'
        ? (d.getUTCFullYear() - start.getUTCFullYear()) * 12 + d.getUTCMonth() - start.getUTCMonth()
        : Math.floor((parseDay(flow.date) / DAY_MS + 3) / 7) - startWeek
    const t = turn + fraction
    return { ...flow, turn, slot, angle: fraction * 2 * Math.PI, radius: inner + t * gap }
  })
}

export const polar = (angle: number, radius: number) => ({
  x: Math.sin(angle) * radius,
  y: -Math.cos(angle) * radius,
})

export interface CycleConcentration {
  /** Share of all moved money (in and out) that recurs on the top slots, 0 to 1: per slot,
   * active cycles x the smallest amount among them (at least two cycles). One-offs never count. */
  share: number
  /** The same share if money were spread evenly over the cycle's slots. */
  evenShare: number
  topSlots: number[]
  /** Complete or partial cycles observed: the sample size behind the share. */
  cycles: number
  slots: Array<{ slot: number; inflow: number; outflow: number; days: number; recurring: number }>
}

export const cycleConcentration = (
  flows: readonly DailyFlow[],
  period: CyclePeriod,
  top = 3
): CycleConcentration => {
  const slotCount = period === 'month' ? 31 : 7
  const totals = new Map<
    number,
    { inflow: number; outflow: number; days: number; perCycle: Map<number, number> }
  >()
  const marks = spiralLayout(flows, period, { inner: 0, gap: 1 })
  for (const mark of marks) {
    const entry = totals.get(mark.slot) ?? { inflow: 0, outflow: 0, days: 0, perCycle: new Map() }
    const moved = toCents(mark.inflow) + toCents(mark.outflow)
    entry.inflow += toCents(mark.inflow)
    entry.outflow += toCents(mark.outflow)
    entry.days += 1
    if (moved > 0) entry.perCycle.set(mark.turn, (entry.perCycle.get(mark.turn) ?? 0) + moved)
    totals.set(mark.slot, entry)
  }
  // Only the repeated part recurs: active cycles x the smallest amount among them. A one-off
  // that lands on a day with small repeated spending never inflates that day.
  const recurringCents = (perCycle: Map<number, number>) =>
    perCycle.size >= 2 ? perCycle.size * Math.min(...perCycle.values()) : 0
  const slots = [...totals.entries()]
    .map(([slot, t]) => ({
      slot,
      inflow: t.inflow / 100,
      outflow: t.outflow / 100,
      days: t.days,
      recurring: recurringCents(t.perCycle) / 100,
    }))
    .sort((a, b) => a.slot - b.slot)
  const total = slots.reduce((sum, s) => sum + s.inflow + s.outflow, 0)
  const ranked = slots
    .filter(s => s.recurring > 0)
    .sort((a, b) => b.recurring - a.recurring || a.slot - b.slot)
    .slice(0, top)
  return {
    share: total > 0 ? ranked.reduce((sum, s) => sum + s.recurring, 0) / total : 0,
    // Baseline for the days the headline names: as many days, evenly spread.
    evenShare: Math.min(1, ranked.length / slotCount),
    topSlots: ranked.map(s => s.slot),
    cycles: marks.length ? (marks.at(-1)?.turn ?? 0) + 1 : 0,
    slots,
  }
}
