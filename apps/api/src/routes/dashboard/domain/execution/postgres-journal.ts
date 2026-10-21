import {
  clientOrderIdFor,
  indicativeQuantity,
  type AuthorizationNonceStore,
  type BrokerEnvironment,
  type ExecutionIntent,
  type ExecutionJournal,
  type JournalRecord,
} from '@finance-os/broker'
import type { PaperExecutionRepository, PaperIntentRecord } from '@finance-os/db/execution'
import { canTransition } from '@finance-os/finance-engine/automation'

/**
 * The broker executor's ports over PostgreSQL (`@finance-os/db/execution`),
 * with the semantics of the in-memory reference implementations of
 * `@finance-os/broker`: compare-and-set transitions along the IntentState
 * machine, one approval, one broker order id, executions keyed by id, and
 * a nonce consumed once per intent hash. Every decision of the executor is
 * re-read from here, so a restarted process resumes from what is stored.
 */

type JournalRepository = Pick<
  PaperExecutionRepository,
  | 'getRecord'
  | 'listRecords'
  | 'createIntent'
  | 'transition'
  | 'recordApproval'
  | 'recordBrokerOrder'
  | 'recordFill'
>

const iso = (date: Date) => date.toISOString()

/** The stored intent, or null for rows the executor did not create (simulation use cases). */
const intentOf = (record: PaperIntentRecord): ExecutionIntent | null => {
  const material = record.material
  if (
    !material ||
    material.id !== record.intent.id ||
    material.canonicalHash !== record.intent.canonicalHash
  ) {
    return null
  }
  // Integrity is re-checked by the executor (the hash is recomputed before any approval or send).
  return material as unknown as ExecutionIntent
}

const toJournalRecord = (record: PaperIntentRecord): JournalRecord | null => {
  const intent = intentOf(record)
  if (!intent) return null
  return {
    intent,
    state: record.intent.state,
    approval: record.approval
      ? {
          challengeHash: record.approval.challengeHash,
          method: record.approval.method,
          approvedAt: iso(record.approval.approvedAt),
          expiresAt: iso(record.approval.expiresAt),
        }
      : null,
    clientOrderId: record.intent.clientOrderId ?? clientOrderIdFor(intent),
    brokerOrderId: record.intent.brokerOrderId,
    fills: record.fills.map(fill => ({
      executionId: fill.executionId,
      quantity: Number(fill.quantity),
      price: Number(fill.price),
      executedAt: fill.executedAt ? iso(fill.executedAt) : null,
    })),
    events: record.events.map(event => {
      // The PROPOSED event carries the intent material; the journal exposes the move only.
      const { intent: _material, ...detail } = event.detail
      return {
        from: event.fromState,
        to: event.toState,
        at: iso(event.at),
        detail: event.fromState === null ? detail : event.detail,
      }
    }),
    updatedAt: iso(record.intent.updatedAt),
  }
}

export const createPostgresExecutionJournal = (
  repository: JournalRepository,
  environment: BrokerEnvironment
): ExecutionJournal => {
  const get = async (intentId: string) => {
    const record = await repository.getRecord(intentId)
    return record ? toJournalRecord(record) : null
  }

  return {
    get,
    list: async () =>
      (await repository.listRecords({ environment })).flatMap(record => {
        const journal = toJournalRecord(record)
        return journal ? [journal] : []
      }),
    create: async (intent, at) => {
      const result = await repository.createIntent({
        id: intent.id,
        environment: intent.environment,
        venueId: intent.venueId,
        accountId: intent.accountId,
        instrumentId:
          intent.instrument.conid ??
          intent.instrument.isin ??
          intent.instrument.symbol ??
          'unknown',
        side: intent.side,
        quantity: String(indicativeQuantity(intent)),
        limitPrice: String(intent.limitPrice),
        currency: intent.instrument.currency,
        notionalEur: String(intent.notionalEur),
        timeInForce: intent.timeInForce,
        canonicalHash: intent.canonicalHash,
        clientOrderId: clientOrderIdFor(intent),
        episodeId: intent.source.decisionEpisodeId,
        material: structuredClone(intent),
        at: new Date(at),
      })
      const id = result.created ? result.id : result.existingId
      const record = await get(id)
      if (!record) throw new Error('the journal holds an intent the executor did not create')
      return result.created ? { created: true, record } : { created: false, existing: record }
    },
    transition: async ({ intentId, from, to, at, detail = {} }) =>
      canTransition(from, to) &&
      repository.transition({ intentId, from, to, at: new Date(at), detail }),
    recordApproval: async (intentId, approval) =>
      repository.recordApproval({
        intentId,
        challengeHash: approval.challengeHash,
        method: approval.method,
        approvedAt: new Date(approval.approvedAt),
        expiresAt: new Date(approval.expiresAt),
      }),
    recordBrokerOrder: async (intentId, brokerOrderId, at) =>
      repository.recordBrokerOrder({ intentId, brokerOrderId, at: new Date(at) }),
    recordFill: async (intentId, fill, at) =>
      repository.recordFill({
        intentId,
        executionId: fill.executionId,
        quantity: String(fill.quantity),
        price: String(fill.price),
        executedAt: fill.executedAt ? new Date(fill.executedAt) : null,
        at: new Date(at),
      }),
  }
}

/**
 * Replay protection over `exec_paper_authorization*`. A nonce is bound to the
 * first document stored with it (unique index, at storage through the admin
 * route), so `bind` only confirms that binding: a document that was never
 * stored, or another document reusing a stored nonce, is a conflict.
 */
export const createPostgresNonceStore = (
  repository: Pick<
    PaperExecutionRepository,
    'authorizationByNonce' | 'isRevoked' | 'consumeAuthorization'
  >
): AuthorizationNonceStore => ({
  bind: async (nonce, documentDigest) =>
    (await repository.authorizationByNonce(nonce))?.digest === documentDigest ? 'same' : 'conflict',
  isRevoked: nonce => repository.isRevoked(nonce),
  consume: (nonce, intentHash) => repository.consumeAuthorization({ nonce, intentHash }),
})
