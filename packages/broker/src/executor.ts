import {
  canTransition,
  circuitBreaker,
  DEFAULT_AUTOMATION_LIMITS,
  preTradeChecks,
  type AutomationLimits,
  type IntentState,
  type PreTradeCheck,
} from '@finance-os/finance-engine/automation'
import {
  evaluatePaperAuthorization,
  type AuthorizationKey,
  type AuthorizationNonceStore,
  type AuthorizationRefusal,
} from './authorization'
import { executionIntentHash, indicativeQuantity, intentHashIsIntact } from './intent'
import { filledQuantityOf, type ExecutionJournal, type JournalRecord } from './journal'
import { isIssuedPaperGuard, type PaperGuard } from './paper-guard'
import { reconcile, type ReconciliationReport } from './reconciliation'
import {
  INTENT_STATE_FOR_BROKER_STATE,
  isBrokerEnvironment,
  type BrokerAdapter,
  type BrokerEnvironment,
  type BrokerError,
  type BrokerFill,
  type BrokerOrder,
  type ExecutionIntent,
  type KillSwitchState,
  type VenueAuthorization,
} from './types'

/**
 * Executor: intent → pre-trade checks → approval bound to the canonical hash
 * → kill switch → paper authorization → submit → state machine.
 *
 * - Idempotent: a duplicate intent returns the stored one; a duplicate
 *   execute or broker callback changes nothing.
 * - Restart-safe: every decision is re-read from the journal; `recover()`
 *   turns an interrupted SUBMITTING into UNKNOWN, never into a re-send.
 * - An ambiguous submission is UNKNOWN and only reconciliation settles it.
 * - It never re-submits, and reconciliation never sends anything.
 */

export type KillSwitchPort = Readonly<{
  state(): Promise<KillSwitchState | null>
  /** Trips the switch (stopping is always allowed; re-arming is a human act elsewhere). */
  trip(reason: string): Promise<void>
}>

export type PaperAuthorizationPort = Readonly<{
  /** The stored owner-signed authorization document, or null when there is none. */
  current(): Promise<unknown>
  /** From `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY`, via `importAuthorizationPublicKey`. */
  publicKey: AuthorizationKey
  nonces: AuthorizationNonceStore
}>

export type ExecutorDeps = Readonly<{
  environment: BrokerEnvironment
  adapter: BrokerAdapter
  journal: ExecutionJournal
  killSwitch: KillSwitchPort
  venueAuthorization: (venueId: string) => Promise<VenueAuthorization>
  now: () => Date
  limits?: AutomationLimits
  /** Required in paper: the guard and the signed-authorization port. */
  paper?: Readonly<{ guard: PaperGuard; authorization: PaperAuthorizationPort }>
  /** UNKNOWN for longer than this without resolution trips the kill switch. */
  unknownGraceMs?: number
  /** A proposal left unapproved this long expires. */
  proposalTtlMs?: number
}>

export type ExecutorFailureCode =
  | 'NOT_FOUND'
  | 'WRONG_STATE'
  | 'INVALID_INTENT'
  | 'HASH_MISMATCH'
  | 'BROKER_UNAVAILABLE'

export type ExecutorFailure = Readonly<{
  ok: false
  code: ExecutorFailureCode
  detail?: string
  error?: BrokerError
}>

export type ExecutorSuccess = Readonly<{
  ok: true
  intentId: string
  state: IntentState
  /** True when nothing was done because the request repeats an earlier one. */
  duplicate: boolean
  reason?: string
  checks?: readonly PreTradeCheck[]
}>

const HOUR_MS = 3_600_000
const EPSILON = 1e-9
/** States that count against today's notional caps. */
const COMMITTED = new Set<IntentState>([
  'APPROVED',
  'SUBMITTING',
  'SUBMITTED',
  'PARTIALLY_FILLED',
  'FILLED',
  'UNKNOWN',
])
/** Once here, `execute` has nothing left to do: a repeat is reported, not redone. */
const PAST_APPROVAL = new Set<IntentState>([
  'SUBMITTING',
  'SUBMITTED',
  'PARTIALLY_FILLED',
  'FILLED',
  'CANCELLED',
  'REJECTED',
  'UNKNOWN',
  'RISK_REJECTED',
  'EXPIRED',
])
/** Authorization refusals that suggest tampering rather than routine expiry. */
const AUTHORIZATION_INCIDENTS = new Set<AuthorizationRefusal>(['bad_signature', 'nonce_conflict'])

const iso = (date: Date) => date.toISOString()
const startOfUtcDay = (now: Date) =>
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())

export const createExecutor = (deps: ExecutorDeps) => {
  if (!isBrokerEnvironment(deps.environment)) throw new Error('unsupported broker environment')
  if ((deps.adapter.environment as string) !== deps.environment) {
    throw new Error('the adapter environment differs from the executor environment')
  }
  const paper = deps.environment === 'paper' ? deps.paper : undefined
  if (deps.environment === 'paper' && (!paper || !isIssuedPaperGuard(paper.guard))) {
    throw new Error('paper execution requires a paper guard and an authorization port')
  }
  const { journal, adapter, killSwitch } = deps
  const limits = deps.limits ?? DEFAULT_AUTOMATION_LIMITS
  const unknownGraceMs = deps.unknownGraceMs ?? 15 * 60_000
  const proposalTtlMs = deps.proposalTtlMs ?? 24 * HOUR_MS

  const ownRecords = async () =>
    (await journal.list()).filter(
      record =>
        record.intent.environment === deps.environment &&
        (!paper || record.intent.accountId === paper.guard.accountId)
    )

  /** When the order started to count against the day: submission, else approval, else creation. */
  const committedAt = (record: JournalRecord) =>
    Date.parse(
      record.events.find(event => event.to === 'SUBMITTING')?.at ??
        record.approval?.approvedAt ??
        record.intent.createdAt
    )

  const todayCommittedEur = async (now: Date, excludeIntentId: string) =>
    (await ownRecords())
      .filter(
        record =>
          record.intent.id !== excludeIntentId &&
          COMMITTED.has(record.state) &&
          committedAt(record) >= startOfUtcDay(now)
      )
      .reduce((sum, record) => sum + record.intent.notionalEur, 0)

  /** finance-engine's pre-trade controls with today's kill switch, venue status, caps and price age. */
  const runChecks = async (intent: ExecutionIntent, now: Date) => {
    const [switchState, venue, committed] = await Promise.all([
      killSwitch.state(),
      deps.venueAuthorization(intent.venueId),
      todayCommittedEur(now, intent.id),
    ])
    const age = (now.getTime() - Date.parse(intent.collar.referenceAsOf)) / HOUR_MS
    return preTradeChecks({
      intent: {
        side: intent.side,
        instrumentId: intent.instrument.conid ?? intent.instrument.isin ?? '',
        venueId: intent.venueId,
        quantity: indicativeQuantity(intent),
        limitPrice: intent.limitPrice,
        notionalEur: intent.notionalEur,
      },
      killSwitch: switchState,
      venueAuthorization: venue,
      referencePriceEur: intent.collar.referencePrice,
      // A reference stamped in the future (beyond a small skew) is not fresh.
      priceAgeHours: age < -5 / 60 ? null : Math.max(age, 0),
      todayNotionalEur: committed,
      limits: {
        ...limits,
        maxCollarPct: Math.min(limits.maxCollarPct, intent.collar.maxDeviationPct),
      },
    })
  }

  const tripIfNeeded = async (now: Date) => {
    const recent = (await ownRecords()).filter(
      record =>
        (record.state === 'RISK_REJECTED' || record.state === 'REJECTED') &&
        now.getTime() - Date.parse(record.updatedAt) <= 24 * HOUR_MS
    )
    const breaker = circuitBreaker({ recentRejections: recent.length, limits })
    if (breaker.tripped && (await killSwitch.state()) === 'ARMED')
      await killSwitch.trip(breaker.reason)
  }

  const propose = async (intent: ExecutionIntent): Promise<ExecutorSuccess | ExecutorFailure> => {
    const now = deps.now()
    if ((intent.environment as string) !== deps.environment) {
      return { ok: false, code: 'INVALID_INTENT', detail: 'environment' }
    }
    if (!intentHashIsIntact(intent)) return { ok: false, code: 'INVALID_INTENT', detail: 'hash' }
    if (paper && !paper.guard.coversIntent(intent)) {
      return { ok: false, code: 'INVALID_INTENT', detail: 'account' }
    }
    const created = await journal.create(intent, iso(now))
    if (!created.created) {
      const { existing } = created
      if (existing.intent.canonicalHash !== intent.canonicalHash) {
        return { ok: false, code: 'INVALID_INTENT', detail: 'id already used by another order' }
      }
      return { ok: true, intentId: existing.intent.id, state: existing.state, duplicate: true }
    }
    const checks = await runChecks(intent, now)
    const to: IntentState = checks.passed ? 'AWAITING_APPROVAL' : 'RISK_REJECTED'
    await journal.transition({
      intentId: intent.id,
      from: 'PROPOSED',
      to,
      at: iso(now),
      detail: { checks: checks.checks },
    })
    if (!checks.passed) await tripIfNeeded(now)
    return { ok: true, intentId: intent.id, state: to, duplicate: false, checks: checks.checks }
  }

  /** The owner approves the exact stored order: the challenge must be its canonical hash. */
  const approve = async (input: {
    intentId: string
    challengeHash: string
    method?: 'admin_session' | 'passkey'
  }): Promise<ExecutorSuccess | ExecutorFailure> => {
    const now = deps.now()
    const record = await journal.get(input.intentId)
    if (!record) return { ok: false, code: 'NOT_FOUND' }
    if (record.state === 'APPROVED' && record.approval?.challengeHash === input.challengeHash) {
      return { ok: true, intentId: input.intentId, state: 'APPROVED', duplicate: true }
    }
    if (record.state !== 'AWAITING_APPROVAL') return { ok: false, code: 'WRONG_STATE' }
    if (now.getTime() - Date.parse(record.intent.createdAt) > proposalTtlMs) {
      await journal.transition({
        intentId: input.intentId,
        from: 'AWAITING_APPROVAL',
        to: 'EXPIRED',
        at: iso(now),
        detail: { reason: 'proposal_expired' },
      })
      return {
        ok: true,
        intentId: input.intentId,
        state: 'EXPIRED',
        duplicate: false,
        reason: 'proposal_expired',
      }
    }
    const currentHash = executionIntentHash(record.intent)
    if (currentHash !== record.intent.canonicalHash || input.challengeHash !== currentHash) {
      return { ok: false, code: 'HASH_MISMATCH' }
    }
    const recorded = await journal.recordApproval(input.intentId, {
      challengeHash: input.challengeHash,
      method: input.method ?? 'admin_session',
      approvedAt: iso(now),
      expiresAt: iso(new Date(now.getTime() + limits.approvalTtlMinutes * 60_000)),
    })
    const moved =
      recorded &&
      (await journal.transition({
        intentId: input.intentId,
        from: 'AWAITING_APPROVAL',
        to: 'APPROVED',
        at: iso(now),
        detail: { method: input.method ?? 'admin_session' },
      }))
    if (!moved) return { ok: false, code: 'WRONG_STATE' }
    return { ok: true, intentId: input.intentId, state: 'APPROVED', duplicate: false }
  }

  /** Moves along the allowed transitions towards `target`, through PARTIALLY_FILLED when needed. */
  const moveTowards = async (
    record: JournalRecord,
    target: IntentState,
    at: string,
    detail: Record<string, unknown>
  ) => {
    if (record.state === target) return true
    const path: IntentState[] = canTransition(record.state, target)
      ? [target]
      : canTransition(record.state, 'PARTIALLY_FILLED') && canTransition('PARTIALLY_FILLED', target)
        ? ['PARTIALLY_FILLED', target]
        : []
    if (
      target === 'CANCELLED' &&
      filledQuantityOf(record) > EPSILON &&
      record.state !== 'PARTIALLY_FILLED' &&
      canTransition(record.state, 'PARTIALLY_FILLED')
    ) {
      path.splice(0, path.length, 'PARTIALLY_FILLED', 'CANCELLED')
    }
    if (path.length === 0) return false
    let from = record.state
    for (const to of path) {
      if (!(await journal.transition({ intentId: record.intent.id, from, to, at, detail })))
        return false
      from = to
    }
    return true
  }

  /**
   * Copies broker facts (order state, executions) into the journal.
   * Idempotent: executions are keyed by id, states only move forward along
   * the IntentState machine; a stale or regressing update is ignored.
   */
  const applyBrokerFacts = async (
    intentId: string,
    order: BrokerOrder | null,
    fills: readonly BrokerFill[]
  ): Promise<{ applied: boolean; state: IntentState; anomaly: string | null }> => {
    const at = iso(deps.now())
    let record = await journal.get(intentId)
    if (!record) return { applied: false, state: 'UNKNOWN', anomaly: 'intent not found' }
    let applied = false
    if (order && record.brokerOrderId === null) {
      applied = (await journal.recordBrokerOrder(intentId, order.brokerOrderId, at)) || applied
    }
    const own = fills.filter(
      fill =>
        fill.clientOrderId === record?.clientOrderId ||
        (fill.brokerOrderId !== null &&
          fill.brokerOrderId === (record?.brokerOrderId ?? order?.brokerOrderId ?? null))
    )
    for (const fill of own) {
      const added = await journal.recordFill(
        intentId,
        {
          executionId: fill.executionId,
          quantity: fill.quantity,
          price: fill.price,
          executedAt: fill.executedAt,
        },
        at
      )
      applied = added || applied
    }
    record = (await journal.get(intentId)) ?? record
    const intended = indicativeQuantity(record.intent)
    const filled = Math.max(filledQuantityOf(record), order?.filledQuantity ?? 0)
    if (filled > intended + EPSILON) {
      if ((await killSwitch.state()) === 'ARMED')
        await killSwitch.trip('broker filled more than the intent')
      return { applied, state: record.state, anomaly: 'overfill' }
    }
    let target: IntentState | null = null
    if (filled >= intended - EPSILON) target = 'FILLED'
    else if (order?.state === 'cancelled' || (order?.state === 'rejected' && filled > EPSILON)) {
      target = 'CANCELLED'
    } else if (filled > EPSILON) target = 'PARTIALLY_FILLED'
    else if (order) target = INTENT_STATE_FOR_BROKER_STATE[order.state]
    if (target === null || target === record.state)
      return { applied, state: record.state, anomaly: null }
    const moved = await moveTowards(record, target, at, {
      source: 'broker',
      ...(order ? { brokerState: order.state, brokerStatus: order.rawStatus } : {}),
      filledQuantity: filled,
    })
    const after = (await journal.get(intentId))?.state ?? record.state
    return {
      applied: applied || moved,
      state: after,
      anomaly: moved
        ? null
        : `transition ${record.state} → ${target} not allowed; kept ${record.state}`,
    }
  }

  /** Re-reads the order and its executions from the broker (reads only). */
  const refresh = async (intentId: string) => {
    const record = await journal.get(intentId)
    if (!record?.brokerOrderId) return null
    const [status, executions] = [
      await adapter.orderStatus(record.brokerOrderId),
      await adapter.fills(),
    ]
    if (!status.ok && !executions.ok) return null
    return applyBrokerFacts(
      intentId,
      status.ok ? status.value : null,
      executions.ok ? executions.value : []
    )
  }

  const execute = async (intentId: string): Promise<ExecutorSuccess | ExecutorFailure> => {
    const now = deps.now()
    const at = iso(now)
    const record = await journal.get(intentId)
    if (!record) return { ok: false, code: 'NOT_FOUND' }
    if (record.state !== 'APPROVED') {
      return PAST_APPROVAL.has(record.state)
        ? { ok: true, intentId, state: record.state, duplicate: true }
        : { ok: false, code: 'WRONG_STATE' }
    }
    const lost: ExecutorFailure = {
      ok: false,
      code: 'WRONG_STATE',
      detail: 'concurrent transition',
    }
    const close = async (
      to: 'RISK_REJECTED' | 'EXPIRED',
      reason: string,
      extra: Record<string, unknown> = {}
    ): Promise<ExecutorSuccess | ExecutorFailure> => {
      const moved = await journal.transition({
        intentId,
        from: 'APPROVED',
        to,
        at,
        detail: { reason, ...extra },
      })
      if (!moved) return lost
      if (to === 'RISK_REJECTED') await tripIfNeeded(now)
      return { ok: true, intentId, state: to, duplicate: false, reason }
    }

    const { approval, intent } = record
    if (!approval || Date.parse(approval.expiresAt) <= now.getTime()) {
      return close('EXPIRED', 'approval_expired')
    }
    // The approval is bound to the order as stored now, not as it was displayed.
    const currentHash = executionIntentHash(intent)
    if (currentHash !== intent.canonicalHash || currentHash !== approval.challengeHash) {
      return close('RISK_REJECTED', 'modified_after_approval')
    }
    if ((intent.environment as string) !== deps.environment) {
      return close('RISK_REJECTED', 'environment_mismatch')
    }
    const checks = await runChecks(intent, now)
    if (!checks.passed)
      return close('RISK_REJECTED', 'pre_trade_checks_failed', { checks: checks.checks })

    let nonce: string | null = null
    if (paper) {
      if (!paper.guard.coversIntent(intent)) return close('RISK_REJECTED', 'not_paper_account')
      const verdict = await evaluatePaperAuthorization({
        document: await paper.authorization.current(),
        publicKey: paper.authorization.publicKey,
        nonces: paper.authorization.nonces,
        accountId: paper.guard.accountId,
        intent,
        todayCommittedEur: await todayCommittedEur(now, intentId),
        now,
      })
      if (!verdict.ok) {
        if (AUTHORIZATION_INCIDENTS.has(verdict.reason)) {
          await killSwitch.trip(`paper authorization refused: ${verdict.reason}`)
        }
        return close('RISK_REJECTED', `authorization_${verdict.reason}`)
      }
      nonce = verdict.value.authorization.nonce
    }

    const preflight = await adapter.preflight()
    if (!preflight.ok) {
      if (preflight.error.reason === 'live_account_detected') {
        await killSwitch.trip('the gateway is logged into a non-paper account')
        return close('RISK_REJECTED', 'live_account_detected')
      }
      // Nothing was sent: the intent stays APPROVED and may be retried within its approval.
      return { ok: false, code: 'BROKER_UNAVAILABLE', error: preflight.error }
    }
    if ((await killSwitch.state()) !== 'ARMED')
      return close('RISK_REJECTED', 'kill_switch_not_armed')
    if (
      paper &&
      nonce !== null &&
      !(await paper.authorization.nonces.consume(nonce, intent.canonicalHash))
    ) {
      return close('RISK_REJECTED', 'authorization_nonce_replayed')
    }
    if (
      !(await journal.transition({
        intentId,
        from: 'APPROVED',
        to: 'SUBMITTING',
        at,
        detail: { clientOrderId: record.clientOrderId },
      }))
    ) {
      return lost
    }

    const outcome = await adapter.submit(intent, {
      beforeSend: async () =>
        (await killSwitch.state()) === 'ARMED'
          ? { allowed: true }
          : { allowed: false, reason: 'kill switch not armed' },
    })
    const after = iso(deps.now())
    switch (outcome.kind) {
      case 'accepted': {
        await journal.recordBrokerOrder(intentId, outcome.brokerOrderId, after)
        await journal.transition({
          intentId,
          from: 'SUBMITTING',
          to: 'SUBMITTED',
          at: after,
          detail: { brokerOrderId: outcome.brokerOrderId, brokerState: outcome.state },
        })
        // Best effort: a failed read leaves SUBMITTED for reconciliation.
        await refresh(intentId)
        const state = (await journal.get(intentId))?.state ?? 'SUBMITTED'
        return { ok: true, intentId, state, duplicate: false }
      }
      case 'unknown': {
        await journal.transition({
          intentId,
          from: 'SUBMITTING',
          to: 'UNKNOWN',
          at: after,
          detail: { reason: outcome.error.reason, clientOrderId: outcome.clientOrderId },
        })
        return {
          ok: true,
          intentId,
          state: 'UNKNOWN',
          duplicate: false,
          reason: outcome.error.reason,
        }
      }
      case 'not_sent':
      case 'rejected': {
        if (outcome.error.reason === 'live_account_detected') {
          await killSwitch.trip('the gateway is logged into a non-paper account')
        }
        await journal.transition({
          intentId,
          from: 'SUBMITTING',
          to: 'REJECTED',
          at: after,
          detail: { reason: outcome.error.reason, sent: outcome.kind === 'rejected' },
        })
        await tripIfNeeded(now)
        return {
          ok: true,
          intentId,
          state: 'REJECTED',
          duplicate: false,
          reason: outcome.error.reason,
        }
      }
    }
  }

  /** A broker callback (order update or execution). Duplicates and stale updates change nothing. */
  const applyBrokerUpdate = async (update: {
    brokerOrderId?: string
    clientOrderId?: string
    order?: BrokerOrder
    fills?: readonly BrokerFill[]
  }) => {
    const brokerOrderId = update.order?.brokerOrderId ?? update.brokerOrderId ?? null
    const clientOrderId = update.order?.clientOrderId ?? update.clientOrderId ?? null
    const record = (await ownRecords()).find(
      item =>
        (brokerOrderId !== null && item.brokerOrderId === brokerOrderId) ||
        (clientOrderId !== null && item.clientOrderId === clientOrderId)
    )
    if (!record) return { ok: false as const, code: 'NOT_FOUND' as const }
    return {
      ok: true as const,
      ...(await applyBrokerFacts(record.intent.id, update.order ?? null, update.fills ?? [])),
    }
  }

  /** At start-up: an interrupted submission may have reached the broker, so it becomes UNKNOWN. */
  const recover = async () => {
    const at = iso(deps.now())
    const interrupted = (await ownRecords()).filter(record => record.state === 'SUBMITTING')
    for (const record of interrupted) {
      await journal.transition({
        intentId: record.intent.id,
        from: 'SUBMITTING',
        to: 'UNKNOWN',
        at,
        detail: { reason: 'restart_during_submission' },
      })
    }
    return interrupted.map(record => record.intent.id)
  }

  /**
   * Reads the broker, builds the report, and copies broker facts into the
   * journal. It never sends an order. An UNKNOWN order absent from a
   * complete snapshot after the grace period is closed as REJECTED; any
   * orphan, mismatch, or unexplained absence trips the kill switch.
   */
  const reconcileNow = async (
    options: { positionBaseline?: Readonly<Record<string, number>> } = {}
  ): Promise<
    { ok: true; report: ReconciliationReport; tripped: boolean } | { ok: false; error: BrokerError }
  > => {
    const orders = await adapter.orders()
    if (!orders.ok) return orders
    const fills = await adapter.fills()
    if (!fills.ok) return fills
    const positions = options.positionBaseline ? await adapter.positions() : null
    if (positions && !positions.ok) return positions
    const now = deps.now()
    const report = reconcile({
      now,
      records: await ownRecords(),
      orders: orders.value,
      fills: fills.value,
      ...(positions?.ok && options.positionBaseline
        ? { positions: positions.value, positionBaseline: options.positionBaseline }
        : {}),
    })

    let incident: string | null = null
    for (const entry of report.entries) {
      if (entry.intentId === null) {
        incident ??= entry.detail
        continue
      }
      if (entry.classification === 'matched' || entry.classification === 'partial_fill') {
        await applyBrokerFacts(entry.intentId, entry.brokerOrder, entry.brokerFills)
        continue
      }
      if (entry.classification === 'missing_at_broker') {
        const record = await journal.get(entry.intentId)
        if (!record) continue
        const age = now.getTime() - Date.parse(record.updatedAt)
        const pending = record.state === 'UNKNOWN' || record.state === 'SUBMITTING'
        if (pending && age < unknownGraceMs) continue
        if (record.state === 'UNKNOWN' && report.ordersSnapshotComplete) {
          await journal.transition({
            intentId: record.intent.id,
            from: 'UNKNOWN',
            to: 'REJECTED',
            at: iso(now),
            detail: { reason: 'absent_at_broker_after_reconciliation' },
          })
          continue
        }
      }
      incident ??= entry.detail
    }
    // An UNKNOWN order located at the broker moves back to SUBMITTED (UNKNOWN → SUBMITTED);
    // one the broker still reports as unknown keeps its label, its broker id marking it found.
    const stillUnknown = (await ownRecords()).filter(
      record =>
        record.state === 'UNKNOWN' &&
        record.brokerOrderId === null &&
        now.getTime() - Date.parse(record.updatedAt) >= unknownGraceMs
    )
    if (stillUnknown.length > 0) incident ??= 'an UNKNOWN order is unresolved past its grace period'
    const tripped = incident !== null && (await killSwitch.state()) === 'ARMED'
    if (tripped && incident !== null) await killSwitch.trip(`reconciliation: ${incident}`)
    return { ok: true, report, tripped }
  }

  /** Kill-switch action: asks the broker to cancel every open order (no state change until confirmed). */
  const cancelOpenOrders = async () => {
    const open = (await ownRecords()).filter(
      record =>
        record.brokerOrderId !== null &&
        (record.state === 'SUBMITTED' ||
          record.state === 'PARTIALLY_FILLED' ||
          record.state === 'UNKNOWN')
    )
    const results: Array<{ intentId: string; ok: boolean }> = []
    for (const record of open) {
      if (record.brokerOrderId === null) continue
      const result = await adapter.cancel(record.brokerOrderId)
      results.push({ intentId: record.intent.id, ok: result.ok })
    }
    return results
  }

  return {
    environment: deps.environment,
    propose,
    approve,
    execute,
    applyBrokerUpdate,
    refresh,
    recover,
    reconcile: reconcileNow,
    cancelOpenOrders,
    get: (intentId: string) => journal.get(intentId),
  }
}

export type Executor = ReturnType<typeof createExecutor>
