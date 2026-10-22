import { createHash } from 'node:crypto'
import {
  isBrokerEnvironment,
  type ExecutionIntent,
  type InstrumentRef,
  type IntentSource,
  type OrderSize,
  type PriceCollar,
} from './types'

/**
 * Stable JSON: object keys sorted recursively, `undefined` entries omitted,
 * dates as ISO strings. Same output as `canonicalJson` in
 * `@finance-os/db/ledger` for JSON-safe values; it additionally refuses
 * non-finite numbers, which `JSON.stringify` would silently turn into null.
 */
export const canonicalJson = (value: unknown): string => JSON.stringify(sortValue(value))

const sortValue = (value: unknown): unknown => {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new TypeError('canonical JSON refuses non-finite numbers')
  }
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(sortValue)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .flatMap(key => {
          const entry = (value as Record<string, unknown>)[key]
          return entry === undefined ? [] : [[key, sortValue(entry)]]
        })
    )
  }
  return value
}

export const sha256Hex = (input: string | Uint8Array) =>
  createHash('sha256').update(input).digest('hex')

/** The material an intent's identity, approval and client order id are bound to. */
export type IntentMaterial = Omit<ExecutionIntent, 'id' | 'canonicalHash' | 'createdAt'>

/**
 * Canonical hash of the order's material. `id` and `createdAt` are excluded:
 * the same order proposed twice from the same episode and action is a
 * duplicate, whatever row id it was given.
 */
export const executionIntentHash = (intent: IntentMaterial): string =>
  sha256Hex(
    canonicalJson({
      kind: 'finance-os/execution-intent/v1',
      environment: intent.environment,
      venueId: intent.venueId,
      accountId: intent.accountId,
      instrument: intent.instrument,
      side: intent.side,
      size: intent.size,
      limitPrice: intent.limitPrice,
      collar: intent.collar,
      notionalEur: intent.notionalEur,
      timeInForce: intent.timeInForce,
      source: intent.source,
    })
  )

/** True when the stored hash still describes the stored material. */
export const intentHashIsIntact = (intent: ExecutionIntent) =>
  executionIntentHash(intent) === intent.canonicalHash

/**
 * Client order id sent to the broker: a prefix of the canonical hash, so a
 * duplicate submission of the same order is recognisable at the broker and
 * an ambiguous submission can be found again by reconciliation.
 */
export const clientOrderIdFor = (intent: Pick<ExecutionIntent, 'canonicalHash'>) =>
  `fos-${intent.canonicalHash.slice(0, 24)}`

export type ExecutionIntentInput = Readonly<{
  id: string
  environment: ExecutionIntent['environment']
  venueId: string
  accountId: string
  instrument: InstrumentRef
  side: ExecutionIntent['side']
  size: OrderSize
  limitPrice: number
  collar: PriceCollar
  notionalEur: number
  /** EUR per unit of the instrument's currency, required for a non-EUR instrument. */
  fxToEur?: number
  timeInForce: ExecutionIntent['timeInForce']
  source: IntentSource
  createdAt: string
}>

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/
const CONID = /^\d{1,12}$/
const CURRENCY = /^[A-Z]{3}$/
const ID = /^[A-Za-z0-9:_-]{1,128}$/

const positive = (value: number) => Number.isFinite(value) && value > 0
const isIsoInstant = (value: string) =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value) && !Number.isNaN(Date.parse(value))

const deepFreeze = <T>(value: T): T => {
  if (value !== null && typeof value === 'object') {
    for (const entry of Object.values(value)) deepFreeze(entry)
    Object.freeze(value)
  }
  return value
}

/**
 * Validates an order proposal and returns it frozen with its canonical hash.
 * Every rule is a refusal, never a correction.
 */
export const createExecutionIntent = (
  input: ExecutionIntentInput
): { ok: true; intent: ExecutionIntent } | { ok: false; problems: string[] } => {
  const problems: string[] = []
  if (!isBrokerEnvironment(input.environment)) problems.push('environment')
  if (!ID.test(input.id)) problems.push('id')
  if (!ID.test(input.venueId)) problems.push('venueId')
  if (!ID.test(input.accountId)) problems.push('accountId')
  const { instrument } = input
  if (instrument.conid === null && instrument.isin === null) problems.push('instrument')
  if (instrument.conid !== null && !CONID.test(instrument.conid)) problems.push('instrument.conid')
  if (instrument.isin !== null && !ISIN.test(instrument.isin)) problems.push('instrument.isin')
  if (!CURRENCY.test(instrument.currency)) problems.push('instrument.currency')
  if (input.side !== 'BUY' && input.side !== 'SELL') problems.push('side')
  if (input.timeInForce !== 'DAY' && input.timeInForce !== 'GTC') problems.push('timeInForce')
  const sizeValue = input.size.kind === 'quantity' ? input.size.quantity : input.size.notional
  if (!positive(sizeValue)) problems.push('size')
  if (!positive(input.limitPrice)) problems.push('limitPrice')
  if (!positive(input.notionalEur)) problems.push('notionalEur')
  if (!positive(input.collar.referencePrice)) problems.push('collar.referencePrice')
  if (!isIsoInstant(input.collar.referenceAsOf)) problems.push('collar.referenceAsOf')
  if (!(input.collar.maxDeviationPct > 0 && input.collar.maxDeviationPct <= 0.1)) {
    problems.push('collar.maxDeviationPct')
  }
  if (!ID.test(input.source.decisionEpisodeId)) problems.push('source.decisionEpisodeId')
  if (!ID.test(input.source.selectedActionId)) problems.push('source.selectedActionId')
  if (!isIsoInstant(input.createdAt)) problems.push('createdAt')
  if (problems.length === 0) {
    // Every cap (owner authorization, pre-trade controls) reads `notionalEur`: it may never
    // understate the order's exposure at its limit, converted at an explicit rate if foreign.
    const exposure =
      input.size.kind === 'quantity' ? input.size.quantity * input.limitPrice : input.size.notional
    const fx = instrument.currency === 'EUR' ? 1 : input.fxToEur
    if (fx === undefined || !positive(fx)) problems.push('fxToEur')
    else if (input.notionalEur < exposure * fx * (1 - 1e-9)) problems.push('notionalEur')
  }
  if (problems.length > 0) return { ok: false, problems }

  const material: IntentMaterial = {
    environment: input.environment,
    venueId: input.venueId,
    accountId: input.accountId,
    instrument: { ...instrument },
    side: input.side,
    size: { ...input.size },
    limitPrice: input.limitPrice,
    collar: { ...input.collar },
    notionalEur: input.notionalEur,
    timeInForce: input.timeInForce,
    source: { ...input.source },
  }
  return {
    ok: true,
    intent: deepFreeze({
      id: input.id,
      canonicalHash: executionIntentHash(material),
      ...material,
      createdAt: input.createdAt,
    }),
  }
}

/** Quantity the order represents at its limit (a notional order is converted). */
export const indicativeQuantity = (intent: Pick<ExecutionIntent, 'size' | 'limitPrice'>) =>
  intent.size.kind === 'quantity' ? intent.size.quantity : intent.size.notional / intent.limitPrice

/** Account ids are personal identifiers: keep only the shape in messages. */
export const maskAccountId = (accountId: string) =>
  accountId.length <= 4 ? '***' : `${accountId.slice(0, 2)}***${accountId.slice(-2)}`
