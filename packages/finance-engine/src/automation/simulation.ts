/**
 * Automation foundations, SIMULATION ONLY (docs/finance-os-intelligence/07
 * §9-12): order intent state machine, pre-trade controls, a deterministic
 * simulated execution and a circuit breaker. There is no broker adapter: a
 * simulated fill is the only possible outcome, and the database pins every
 * intent to the `simulation` environment. Connecting anything real needs a
 * new adapter, a migration and the owner's separate written authorization.
 */

export type IntentState =
  | 'PROPOSED'
  | 'RISK_REJECTED'
  | 'AWAITING_APPROVAL'
  | 'EXPIRED'
  | 'APPROVED'
  | 'SUBMITTING'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'UNKNOWN'

const TRANSITIONS: Record<IntentState, readonly IntentState[]> = {
  PROPOSED: ['RISK_REJECTED', 'AWAITING_APPROVAL', 'CANCELLED'],
  RISK_REJECTED: [],
  AWAITING_APPROVAL: ['APPROVED', 'EXPIRED', 'CANCELLED'],
  EXPIRED: [],
  APPROVED: ['SUBMITTING', 'EXPIRED', 'CANCELLED', 'RISK_REJECTED'],
  SUBMITTING: ['SUBMITTED', 'REJECTED', 'UNKNOWN'],
  SUBMITTED: ['PARTIALLY_FILLED', 'FILLED', 'CANCELLED', 'REJECTED', 'UNKNOWN'],
  PARTIALLY_FILLED: ['FILLED', 'CANCELLED'],
  FILLED: [],
  CANCELLED: [],
  REJECTED: [],
  // An unknown outcome is only ever resolved by reconciliation: an order the
  // broker reports as working goes back to SUBMITTED (located, not re-sent).
  UNKNOWN: ['SUBMITTED', 'FILLED', 'PARTIALLY_FILLED', 'REJECTED', 'CANCELLED'],
}

export const canTransition = (from: IntentState, to: IntentState) => TRANSITIONS[from].includes(to)

export type SimulatedIntent = {
  side: 'BUY' | 'SELL'
  instrumentId: string
  venueId: string
  quantity: number
  limitPrice: number
  notionalEur: number
}

export type AutomationLimits = {
  /** Largest single simulated order. */
  maxOrderEur: number
  /** Total simulated notional per UTC day. */
  maxDailyEur: number
  /** Allowed distance between the limit and the reference price. */
  maxCollarPct: number
  /** A reference price older than this blocks the order. */
  maxPriceAgeHours: number
  /** Approvals are valid this long, bound to the order's hash. */
  approvalTtlMinutes: number
  /** Rejections in the lookback that trip the circuit breaker. */
  maxRejections: number
  /** Simulated slippage applied to fills, in basis points. */
  slippageBps: number
  feeRate: number
}

export const DEFAULT_AUTOMATION_LIMITS: AutomationLimits = {
  maxOrderEur: 2_000,
  maxDailyEur: 5_000,
  maxCollarPct: 0.02,
  maxPriceAgeHours: 72,
  approvalTtlMinutes: 15,
  maxRejections: 3,
  slippageBps: 5,
  feeRate: 0.001,
}

export type PreTradeCheck = { check: string; passed: boolean; detail: string }

export const preTradeChecks = (input: {
  intent: SimulatedIntent
  killSwitch: 'ARMED' | 'TRIPPED' | 'RECOVERY' | null
  venueAuthorization: 'authorized' | 'struck_off' | 'not_listed' | 'unknown'
  referencePriceEur: number | null
  priceAgeHours: number | null
  todayNotionalEur: number
  limits: AutomationLimits
}): { passed: boolean; checks: PreTradeCheck[] } => {
  const { intent, limits } = input
  const checks: PreTradeCheck[] = []
  checks.push({
    check: 'kill_switch_armed',
    passed: input.killSwitch === 'ARMED',
    detail:
      input.killSwitch === null ? 'coupe-circuit jamais armé' : `coupe-circuit ${input.killSwitch}`,
  })
  checks.push({
    check: 'venue_authorized',
    passed: input.venueAuthorization === 'authorized',
    detail: `plateforme ${input.venueAuthorization}`,
  })
  checks.push({
    check: 'positive_quantity',
    passed: Number.isFinite(intent.quantity) && intent.quantity > 0 && intent.limitPrice > 0,
    detail: `${intent.quantity} au prix limite ${intent.limitPrice}`,
  })
  checks.push({
    check: 'order_limit',
    passed: intent.notionalEur <= limits.maxOrderEur,
    detail: `${intent.notionalEur} EUR pour un plafond de ${limits.maxOrderEur} EUR`,
  })
  checks.push({
    check: 'daily_limit',
    passed: input.todayNotionalEur + intent.notionalEur <= limits.maxDailyEur,
    detail: `${input.todayNotionalEur + intent.notionalEur} EUR sur la journée pour ${limits.maxDailyEur} EUR`,
  })
  const fresh =
    input.referencePriceEur !== null &&
    input.priceAgeHours !== null &&
    input.priceAgeHours <= limits.maxPriceAgeHours
  checks.push({
    check: 'reference_price_fresh',
    passed: fresh,
    detail:
      input.priceAgeHours === null
        ? 'aucun prix de référence'
        : `prix vieux de ${Math.round(input.priceAgeHours)} h`,
  })
  const collar =
    input.referencePriceEur && input.referencePriceEur > 0
      ? Math.abs(intent.limitPrice - input.referencePriceEur) / input.referencePriceEur
      : Number.POSITIVE_INFINITY
  checks.push({
    check: 'price_collar',
    passed: collar <= limits.maxCollarPct,
    detail: Number.isFinite(collar)
      ? `écart de ${(collar * 100).toFixed(2)} % au prix de référence`
      : 'écart non mesurable',
  })
  return { passed: checks.every(check => check.passed), checks }
}

/**
 * Deterministic simulated execution at the reference price plus slippage,
 * within the limit. A limit the simulated price crosses is not filled.
 */
export const simulateFill = (input: {
  intent: SimulatedIntent
  referencePriceEur: number
  limits: AutomationLimits
}):
  | { filled: false; reason: string }
  | { filled: true; price: number; quantity: number; feesEur: number } => {
  const { intent, referencePriceEur, limits } = input
  const slip = (limits.slippageBps / 10_000) * referencePriceEur
  const price = intent.side === 'BUY' ? referencePriceEur + slip : referencePriceEur - slip
  const withinLimit =
    intent.side === 'BUY' ? price <= intent.limitPrice : price >= intent.limitPrice
  if (!withinLimit) return { filled: false, reason: 'le prix simulé franchit la limite' }
  const rounded = Math.round(price * 1e4) / 1e4
  return {
    filled: true,
    price: rounded,
    quantity: intent.quantity,
    feesEur: Math.round(rounded * intent.quantity * limits.feeRate * 100) / 100,
  }
}

/** Trips when too many simulated orders were rejected in the lookback window. */
export const circuitBreaker = (input: { recentRejections: number; limits: AutomationLimits }) =>
  input.recentRejections >= input.limits.maxRejections
    ? { tripped: true as const, reason: `${input.recentRejections} rejets récents` }
    : { tripped: false as const, reason: null }
