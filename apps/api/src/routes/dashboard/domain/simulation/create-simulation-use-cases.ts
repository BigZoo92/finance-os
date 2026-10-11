import type { DecisionRepository } from '@finance-os/db/decision'
import { canonicalJson, sha256Hex, type LedgerRepository } from '@finance-os/db/ledger'
import type { ExecutionRepository } from '@finance-os/db/research'
import {
  circuitBreaker,
  DEFAULT_AUTOMATION_LIMITS,
  preTradeChecks,
  simulateFill,
  type AutomationLimits,
  type IntentState,
} from '@finance-os/finance-engine/automation'
import type { Recommendation } from '@finance-os/finance-engine/decision'
import type { RegulatoryStatusEvaluator } from '../intelligence/regulatory-status'

/**
 * Simulated execution of recommendations (07 §9-12). Every order here is a
 * simulation: proposed from a stored recommendation, checked by pre-trade
 * controls, approved by the owner against the order's hash, then filled by
 * the deterministic simulator. The kill switch must be armed for anything to
 * pass, and repeated rejections trip it. Nothing can reach a broker.
 */

const SELL_ACTIONS = new Set(['SELL', 'REDUCE', 'DE_RISK', 'REBALANCE', 'HARVEST'])
const BUY_ACTIONS = new Set(['BUY', 'ADD'])
const HOUR_MS = 3_600_000

export type SimulationDeps = {
  execution: Pick<
    ExecutionRepository,
    | 'createIntent'
    | 'transitionIntent'
    | 'getIntent'
    | 'listIntents'
    | 'recordApproval'
    | 'recordFill'
    | 'killSwitchState'
    | 'recordKillSwitch'
    | 'fillsSince'
  >
  decision: Pick<DecisionRepository, 'getRecommendation'>
  ledger: Pick<LedgerRepository, 'listAccounts'>
  evaluateRegulatoryStatus: RegulatoryStatusEvaluator
  now: () => Date
  newId: () => string
  limits?: AutomationLimits
}

type Failure<TCode extends string> = { ok: false; code: TCode; detail?: string }

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

export const createSimulationUseCases = (deps: SimulationDeps) => {
  const limits = deps.limits ?? DEFAULT_AUTOMATION_LIMITS

  const startOfDay = (now: Date) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

  const todayNotionalEur = async (now: Date) =>
    (await deps.execution.fillsSince(startOfDay(now))).reduce(
      (sum, fill) => sum + Number(fill.price) * Number(fill.quantity),
      0
    )

  const tripIfNeeded = async (now: Date) => {
    const recent = (await deps.execution.listIntents({ limit: 50 })).filter(
      intent =>
        (intent.state === 'RISK_REJECTED' || intent.state === 'REJECTED') &&
        now.getTime() - intent.updatedAt.getTime() <= 24 * HOUR_MS
    )
    const breaker = circuitBreaker({ recentRejections: recent.length, limits })
    const current = await deps.execution.killSwitchState()
    if (breaker.tripped && current?.state === 'ARMED') {
      await deps.execution.recordKillSwitch({
        state: 'TRIPPED',
        reason: breaker.reason,
        actor: 'circuit_breaker',
      })
    }
  }

  const getState = async () => {
    const [killSwitch, intents] = await Promise.all([
      deps.execution.killSwitchState(),
      deps.execution.listIntents({ limit: 20 }),
    ])
    const details = await Promise.all(intents.map(intent => deps.execution.getIntent(intent.id)))
    const positions = new Map<string, { quantity: number; costEur: number }>()
    for (const detail of details) {
      if (!detail) continue
      const sign = detail.intent.side === 'BUY' ? 1 : -1
      for (const fill of detail.fills) {
        const position = positions.get(detail.intent.instrumentId) ?? { quantity: 0, costEur: 0 }
        position.quantity += sign * Number(fill.quantity)
        position.costEur += sign * Number(fill.price) * Number(fill.quantity) + Number(fill.fees)
        positions.set(detail.intent.instrumentId, position)
      }
    }
    return {
      environment: 'simulation' as const,
      killSwitch: killSwitch?.state ?? null,
      killSwitchReason: killSwitch?.reason ?? null,
      limits,
      intents: details.flatMap(detail => {
        if (!detail) return []
        const filled = detail.fills.reduce((sum, fill) => sum + Number(fill.quantity), 0)
        return [
          {
            id: detail.intent.id,
            state: detail.intent.state,
            side: detail.intent.side,
            instrumentId: detail.intent.instrumentId,
            accountId: detail.intent.accountId,
            quantity: Number(detail.intent.quantity),
            limitPrice: Number(detail.intent.limitPrice),
            notionalEur: Number(detail.intent.notionalEur),
            canonicalHash: detail.intent.canonicalHash,
            recommendationId: detail.intent.recommendationId,
            createdAt: detail.intent.createdAt.toISOString(),
            events: detail.events.map(event => ({
              from: event.fromState,
              to: event.toState,
              at: event.recordedAt.toISOString(),
            })),
            filledQuantity: filled,
            // Reconciliation: a FILLED intent must carry exactly its quantity in fills.
            reconciled:
              detail.intent.state !== 'FILLED' ||
              Math.abs(filled - Number(detail.intent.quantity)) < 1e-9,
          },
        ]
      }),
      shadowPositions: [...positions.entries()].map(([instrumentId, position]) => ({
        instrumentId,
        quantity: round(position.quantity, 8),
        costEur: round(position.costEur, 2),
      })),
    }
  }

  const setKillSwitch = async (input: { state: 'ARMED' | 'TRIPPED'; reason: string }) => {
    await deps.execution.recordKillSwitch({
      state: input.state,
      reason: input.reason,
      actor: 'owner',
    })
    return { ok: true as const, state: input.state }
  }

  const proposeFromRecommendation = async (
    recommendationId: string
  ): Promise<
    | { ok: true; intentId: string; state: IntentState; canonicalHash: string; checks: unknown[] }
    | Failure<'NOT_FOUND' | 'NOT_AN_ORDER' | 'MISSING_DATA' | 'DUPLICATE'>
  > => {
    const now = deps.now()
    const row = await deps.decision.getRecommendation(recommendationId)
    if (!row) return { ok: false, code: 'NOT_FOUND' }
    const recommendation = row.payload as Recommendation
    const side = BUY_ACTIONS.has(recommendation.action)
      ? ('BUY' as const)
      : SELL_ACTIONS.has(recommendation.action)
        ? ('SELL' as const)
        : null
    if (!side) return { ok: false, code: 'NOT_AN_ORDER', detail: recommendation.action }
    const guard = recommendation.priceGuard
    if (
      !recommendation.instrument ||
      !recommendation.accountId ||
      recommendation.amountEur === null ||
      !guard
    ) {
      return {
        ok: false,
        code: 'MISSING_DATA',
        detail: 'instrument, compte, montant ou prix de référence',
      }
    }
    const account = (await deps.ledger.listAccounts()).find(
      item => item.id === recommendation.accountId
    )
    if (!account?.venueId)
      return { ok: false, code: 'MISSING_DATA', detail: 'plateforme du compte' }

    const reference = guard.referenceEur
    const limitPrice = round(
      side === 'BUY' ? reference * (1 + guard.collarPct) : reference * (1 - guard.collarPct),
      4
    )
    const quantity = round(recommendation.amountEur / reference, 6)
    const material = {
      environment: 'simulation',
      recommendationId,
      venueId: account.venueId,
      accountId: account.id,
      instrumentId: recommendation.instrument.id,
      side,
      quantity,
      limitPrice,
      currency: 'EUR',
      timeInForce: 'DAY',
    }
    const canonicalHash = sha256Hex(canonicalJson(material))
    const intentId = deps.newId()
    const notionalEur = round(quantity * limitPrice, 2)
    const created = await deps.execution.createIntent({
      id: intentId,
      recommendationId,
      episodeId: row.episodeId,
      venueId: account.venueId,
      accountId: account.id,
      instrumentId: recommendation.instrument.id,
      side,
      quantity: String(quantity),
      limitPrice: String(limitPrice),
      currency: 'EUR',
      notionalEur: String(notionalEur),
      timeInForce: 'DAY',
      canonicalHash,
    })
    if (!created.created) return { ok: false, code: 'DUPLICATE' }

    const [killSwitch, regulatory, today] = await Promise.all([
      deps.execution.killSwitchState(),
      deps.evaluateRegulatoryStatus({ knownAt: now, venueIds: [account.venueId], symbols: [] }),
      todayNotionalEur(now),
    ])
    const checks = preTradeChecks({
      intent: {
        side,
        instrumentId: recommendation.instrument.id,
        venueId: account.venueId,
        quantity,
        limitPrice,
        notionalEur,
      },
      killSwitch: killSwitch?.state ?? null,
      venueAuthorization:
        regulatory.venues.find(venue => venue.id === account.venueId)?.authorization ?? 'unknown',
      referencePriceEur: reference,
      priceAgeHours: (now.getTime() - Date.parse(`${guard.asOf}T00:00:00Z`)) / HOUR_MS,
      todayNotionalEur: today,
      limits,
    })
    const state: IntentState = checks.passed ? 'AWAITING_APPROVAL' : 'RISK_REJECTED'
    await deps.execution.transitionIntent({
      id: intentId,
      from: 'PROPOSED',
      to: state,
      detail: { checks: checks.checks, referencePriceEur: reference },
    })
    if (!checks.passed) await tripIfNeeded(now)
    return { ok: true, intentId, state, canonicalHash, checks: checks.checks }
  }

  /** The owner approves the exact order: the challenge must be its canonical hash. */
  const approve = async (input: {
    intentId: string
    challengeHash: string
  }): Promise<
    { ok: true; expiresAt: string } | Failure<'NOT_FOUND' | 'WRONG_STATE' | 'HASH_MISMATCH'>
  > => {
    const now = deps.now()
    const detail = await deps.execution.getIntent(input.intentId)
    if (!detail) return { ok: false, code: 'NOT_FOUND' }
    if (detail.intent.state !== 'AWAITING_APPROVAL') return { ok: false, code: 'WRONG_STATE' }
    if (detail.intent.canonicalHash !== input.challengeHash)
      return { ok: false, code: 'HASH_MISMATCH' }
    const expiresAt = new Date(now.getTime() + limits.approvalTtlMinutes * 60_000)
    await deps.execution.recordApproval({
      intentId: input.intentId,
      challengeHash: input.challengeHash,
      method: 'admin_session',
      approvedAt: now,
      expiresAt,
    })
    await deps.execution.transitionIntent({
      id: input.intentId,
      from: 'AWAITING_APPROVAL',
      to: 'APPROVED',
      detail: { method: 'admin_session' },
    })
    return { ok: true, expiresAt: expiresAt.toISOString() }
  }

  const execute = async (
    intentId: string
  ): Promise<{ ok: true; state: IntentState } | Failure<'NOT_FOUND' | 'WRONG_STATE'>> => {
    const now = deps.now()
    const detail = await deps.execution.getIntent(intentId)
    if (!detail) return { ok: false, code: 'NOT_FOUND' }
    if (detail.intent.state !== 'APPROVED') return { ok: false, code: 'WRONG_STATE' }
    const move = (from: IntentState, to: IntentState, info: Record<string, unknown> = {}) =>
      deps.execution.transitionIntent({ id: intentId, from, to, detail: info })

    if (!detail.approval || detail.approval.expiresAt.getTime() < now.getTime()) {
      await move('APPROVED', 'EXPIRED', { reason: 'approval expired' })
      return { ok: true, state: 'EXPIRED' }
    }
    // The kill switch is checked again at submission time.
    const killSwitch = await deps.execution.killSwitchState()
    if (killSwitch?.state !== 'ARMED') {
      await move('APPROVED', 'RISK_REJECTED', {
        reason: `kill switch ${killSwitch?.state ?? 'never armed'}`,
      })
      await tripIfNeeded(now)
      return { ok: true, state: 'RISK_REJECTED' }
    }
    const proposal = detail.events.find(event => event.fromState === 'PROPOSED')
    const reference = Number(
      (proposal?.detail as { referencePriceEur?: unknown } | undefined)?.referencePriceEur
    )
    await move('APPROVED', 'SUBMITTING')
    await move('SUBMITTING', 'SUBMITTED', { adapter: 'simulator' })
    const fill = simulateFill({
      intent: {
        side: detail.intent.side,
        instrumentId: detail.intent.instrumentId,
        venueId: detail.intent.venueId,
        quantity: Number(detail.intent.quantity),
        limitPrice: Number(detail.intent.limitPrice),
        notionalEur: Number(detail.intent.notionalEur),
      },
      referencePriceEur: reference,
      limits,
    })
    if (!fill.filled) {
      await move('SUBMITTED', 'REJECTED', { reason: fill.reason })
      await tripIfNeeded(now)
      return { ok: true, state: 'REJECTED' }
    }
    await deps.execution.recordFill({
      intentId,
      filledAt: now,
      quantity: String(fill.quantity),
      price: String(fill.price),
      fees: String(fill.feesEur),
    })
    await move('SUBMITTED', 'FILLED', { price: fill.price, feesEur: fill.feesEur })
    return { ok: true, state: 'FILLED' }
  }

  return { getState, setKillSwitch, proposeFromRecommendation, approve, execute }
}

export type SimulationUseCases = ReturnType<typeof createSimulationUseCases>
