import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { LedgerDb } from '../ledger/repository'
import {
  execApproval,
  execIntent,
  execIntentEvent,
  execPaperAuthorization,
  execPaperAuthorizationEvent,
  execPaperAuthorizationUse,
  execPaperFill,
  type IntentState,
} from '../schema/execution'

/**
 * Persistence of the broker execution boundary (`@finance-os/broker`) over
 * the `exec_*` tables of migrations 0043, 0049 and 0051. Row-level and
 * engine-free: the API adapts it to the broker's `ExecutionJournal` and
 * `AuthorizationNonceStore` ports, and checks the IntentState edges there.
 *
 * - Intents: one row per intent (state, broker ids), the immutable intent
 *   material in its PROPOSED event, every transition an append-only event.
 *   Transitions are compare-and-set on the current state.
 * - Authorizations: owner-signed documents (append-only, one per nonce and
 *   per digest), revocation as an event, one use per (nonce, intent hash).
 */

const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`

export type PaperIntentInsert = {
  id: string
  environment: 'simulation' | 'paper'
  venueId: string
  accountId: string
  instrumentId: string
  side: 'BUY' | 'SELL'
  quantity: string
  limitPrice: string
  currency: string
  notionalEur: string
  timeInForce: 'DAY' | 'GTC'
  canonicalHash: string
  clientOrderId: string
  episodeId: string | null
  /** The immutable intent as the broker package built it (stored in the PROPOSED event). */
  material: Record<string, unknown>
  at: Date
}

export type PaperIntentRecord = {
  intent: typeof execIntent.$inferSelect
  /** Null for intents created outside the broker executor (simulation use cases). */
  material: Record<string, unknown> | null
  events: Array<{
    fromState: IntentState | null
    toState: IntentState
    detail: Record<string, unknown>
    /** The executor's clock, or the recording instant for rows written without one. */
    at: Date
  }>
  approval: typeof execApproval.$inferSelect | null
  fills: Array<typeof execPaperFill.$inferSelect>
}

export type StoredPaperAuthorization = typeof execPaperAuthorization.$inferSelect

const materialOf = (detail: Record<string, unknown> | undefined) => {
  const value = detail?.intent
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export const createPaperExecutionRepository = (db: LedgerDb) => {
  const recordsFor = async (
    intents: Array<typeof execIntent.$inferSelect>
  ): Promise<PaperIntentRecord[]> => {
    if (intents.length === 0) return []
    const ids = intents.map(intent => intent.id)
    const [events, approvals, fills] = await Promise.all([
      db
        .select()
        .from(execIntentEvent)
        .where(inArray(execIntentEvent.intentId, ids))
        .orderBy(execIntentEvent.id),
      db.select().from(execApproval).where(inArray(execApproval.intentId, ids)),
      db
        .select()
        .from(execPaperFill)
        .where(inArray(execPaperFill.intentId, ids))
        .orderBy(execPaperFill.id),
    ])
    return intents.map(intent => {
      const own = events.filter(event => event.intentId === intent.id)
      return {
        intent,
        material: materialOf(own.find(event => event.fromState === null)?.detail),
        events: own.map(event => ({
          fromState: event.fromState,
          toState: event.toState,
          detail: event.detail,
          at: event.occurredAt ?? event.recordedAt,
        })),
        approval: approvals.find(approval => approval.intentId === intent.id) ?? null,
        fills: fills.filter(fill => fill.intentId === intent.id),
      }
    })
  }

  const getRecord = async (id: string) => {
    const intents = await db.select().from(execIntent).where(eq(execIntent.id, id))
    return (await recordsFor(intents))[0] ?? null
  }

  const listRecords = async (input: { environment: 'simulation' | 'paper' }) =>
    recordsFor(
      await db
        .select()
        .from(execIntent)
        .where(eq(execIntent.environment, input.environment))
        .orderBy(execIntent.createdAt, execIntent.id)
    )

  /**
   * Inserts the intent in PROPOSED with its material, unless its id or its
   * canonical hash already exists: then returns the existing id.
   */
  const createIntent = async (
    input: PaperIntentInsert
  ): Promise<{ created: true; id: string } | { created: false; existingId: string }> =>
    db.transaction(async tx => {
      const inserted = await tx
        .insert(execIntent)
        .values({
          id: input.id,
          environment: input.environment,
          episodeId: input.episodeId,
          venueId: input.venueId,
          accountId: input.accountId,
          instrumentId: input.instrumentId,
          side: input.side,
          quantity: input.quantity,
          limitPrice: input.limitPrice,
          currency: input.currency,
          notionalEur: input.notionalEur,
          timeInForce: input.timeInForce,
          canonicalHash: input.canonicalHash,
          clientOrderId: input.clientOrderId,
          state: 'PROPOSED',
          createdAt: input.at,
          updatedAt: input.at,
        })
        .onConflictDoNothing()
        .returning({ id: execIntent.id })
      if (inserted.length === 0) {
        const [existing] = await tx
          .select({ id: execIntent.id })
          .from(execIntent)
          .where(
            sql`${execIntent.id} = ${input.id} or ${execIntent.canonicalHash} = ${input.canonicalHash}`
          )
          .orderBy(sql`${execIntent.id} = ${input.id} desc`)
          .limit(1)
        if (!existing) throw new Error('intent insert conflicted without an existing row')
        return { created: false, existingId: existing.id }
      }
      await tx.insert(execIntentEvent).values({
        intentId: input.id,
        fromState: null,
        toState: 'PROPOSED',
        detail: { intent: input.material },
        occurredAt: input.at,
      })
      return { created: true, id: input.id }
    })

  /** Compare-and-set: applies only if the intent is still in `from`. */
  const transition = async (input: {
    intentId: string
    from: IntentState
    to: IntentState
    at: Date
    detail: Record<string, unknown>
  }) =>
    db.transaction(async tx => {
      const updated = await tx
        .update(execIntent)
        .set({ state: input.to, updatedAt: input.at })
        .where(and(eq(execIntent.id, input.intentId), eq(execIntent.state, input.from)))
        .returning({ id: execIntent.id })
      if (updated.length === 0) return false
      await tx.insert(execIntentEvent).values({
        intentId: input.intentId,
        fromState: input.from,
        toState: input.to,
        detail: input.detail,
        occurredAt: input.at,
      })
      return true
    })

  /** One approval per intent; false when one is already recorded. */
  const recordApproval = async (input: {
    intentId: string
    challengeHash: string
    method: 'admin_session' | 'passkey'
    approvedAt: Date
    expiresAt: Date
  }) => {
    const inserted = await db
      .insert(execApproval)
      .values(input)
      .onConflictDoNothing({ target: execApproval.intentId })
      .returning({ id: execApproval.id })
    return inserted.length > 0
  }

  /** Sets the broker order id once; true when it is (or already was) this one. */
  const recordBrokerOrder = async (input: {
    intentId: string
    brokerOrderId: string
    at: Date
  }) => {
    const updated = await db
      .update(execIntent)
      .set({ brokerOrderId: input.brokerOrderId, updatedAt: input.at })
      .where(and(eq(execIntent.id, input.intentId), isNull(execIntent.brokerOrderId)))
      .returning({ id: execIntent.id })
    if (updated.length > 0) return true
    const [current] = await db
      .select({ brokerOrderId: execIntent.brokerOrderId })
      .from(execIntent)
      .where(eq(execIntent.id, input.intentId))
    return current?.brokerOrderId === input.brokerOrderId
  }

  /** Idempotent by broker execution id: false when this execution is already recorded. */
  const recordFill = async (input: {
    intentId: string
    executionId: string
    quantity: string
    price: string
    executedAt: Date | null
    at: Date
  }) =>
    db.transaction(async tx => {
      const [intent] = await tx
        .select({ id: execIntent.id })
        .from(execIntent)
        .where(eq(execIntent.id, input.intentId))
      if (!intent) return false
      const inserted = await tx
        .insert(execPaperFill)
        .values({
          intentId: input.intentId,
          executionId: input.executionId,
          quantity: input.quantity,
          price: input.price,
          executedAt: input.executedAt,
        })
        .onConflictDoNothing({ target: execPaperFill.executionId })
        .returning({ id: execPaperFill.id })
      if (inserted.length === 0) return false
      await tx
        .update(execIntent)
        .set({ updatedAt: input.at })
        .where(eq(execIntent.id, input.intentId))
      return true
    })

  // -------------------------------------------------------------------------
  // Owner-signed paper authorizations
  // -------------------------------------------------------------------------

  /**
   * Stores a verified authorization. The nonce is bound to the first
   * document stored with it: the same document again is a duplicate, another
   * document reusing the nonce is a conflict (both unique indexes hold it).
   */
  const storeAuthorization = async (input: {
    document: Record<string, unknown>
    signature: string
    digest: string
    nonce: string
    accountId: string
    validFrom: Date
    validTo: Date
  }): Promise<'stored' | 'duplicate' | 'nonce_conflict'> =>
    db.transaction(async tx => {
      const [existing] = await tx
        .select({ digest: execPaperAuthorization.digest, nonce: execPaperAuthorization.nonce })
        .from(execPaperAuthorization)
        .where(
          sql`${execPaperAuthorization.nonce} = ${input.nonce} or ${execPaperAuthorization.digest} = ${input.digest}`
        )
        .limit(1)
      if (existing) {
        return existing.digest === input.digest && existing.nonce === input.nonce
          ? 'duplicate'
          : 'nonce_conflict'
      }
      const inserted = await tx
        .insert(execPaperAuthorization)
        .values(input)
        .onConflictDoNothing()
        .returning({ id: execPaperAuthorization.id })
      return inserted.length > 0 ? 'stored' : 'nonce_conflict'
    })

  const authorizationByNonce = async (nonce: string) => {
    const [row] = await db
      .select()
      .from(execPaperAuthorization)
      .where(eq(execPaperAuthorization.nonce, nonce))
    return row ?? null
  }

  const revokedNonces = async () =>
    new Set(
      (
        await db
          .select({ nonce: execPaperAuthorizationEvent.nonce })
          .from(execPaperAuthorizationEvent)
          .where(eq(execPaperAuthorizationEvent.kind, 'REVOKED'))
      ).map(row => row.nonce)
    )

  const isRevoked = async (nonce: string) => {
    const [row] = await db
      .select({ id: execPaperAuthorizationEvent.id })
      .from(execPaperAuthorizationEvent)
      .where(
        and(
          eq(execPaperAuthorizationEvent.nonce, nonce),
          eq(execPaperAuthorizationEvent.kind, 'REVOKED')
        )
      )
      .limit(1)
    return row !== undefined
  }

  /**
   * The authorization that governs the account at `now`: among the stored,
   * unrevoked documents, one whose window contains `now` (latest stored
   * first), otherwise the latest stored. Null when none is stored.
   */
  const currentAuthorization = async (input: { accountId: string; now: Date }) => {
    const revoked = await revokedNonces()
    const rows = (
      await db
        .select()
        .from(execPaperAuthorization)
        .where(eq(execPaperAuthorization.accountId, input.accountId))
        .orderBy(
          desc(
            sql`(${execPaperAuthorization.validFrom} <= ${ts(input.now)} and ${execPaperAuthorization.validTo} > ${ts(input.now)})`
          ),
          desc(execPaperAuthorization.id)
        )
    ).filter(row => !revoked.has(row.nonce))
    return rows[0] ?? null
  }

  /** Revocation is an event; the document itself is never edited. */
  const revokeAuthorization = async (input: {
    nonce: string
    reason: string
  }): Promise<'revoked' | 'already_revoked' | 'not_found'> => {
    if (!(await authorizationByNonce(input.nonce))) return 'not_found'
    if (await isRevoked(input.nonce)) return 'already_revoked'
    await db
      .insert(execPaperAuthorizationEvent)
      .values({ nonce: input.nonce, kind: 'REVOKED', reason: input.reason })
    return 'revoked'
  }

  /** One use per (nonce, intent hash); false when this order already used it. */
  const consumeAuthorization = async (input: { nonce: string; intentHash: string }) => {
    const inserted = await db
      .insert(execPaperAuthorizationUse)
      .values(input)
      .onConflictDoNothing({
        target: [execPaperAuthorizationUse.nonce, execPaperAuthorizationUse.intentHash],
      })
      .returning({ id: execPaperAuthorizationUse.id })
    return inserted.length > 0
  }

  return {
    getRecord,
    listRecords,
    createIntent,
    transition,
    recordApproval,
    recordBrokerOrder,
    recordFill,
    storeAuthorization,
    authorizationByNonce,
    isRevoked,
    currentAuthorization,
    revokeAuthorization,
    consumeAuthorization,
  }
}

export type PaperExecutionRepository = ReturnType<typeof createPaperExecutionRepository>
