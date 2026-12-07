import {
  createInMemoryNonceStore,
  signPaperAuthorization,
  type AuthorizationKey,
  type PaperTradingAuthorization,
} from './authorization'
import { createExecutor, type KillSwitchPort } from './executor'
import { createFakeIbkrGateway, FAKE_GATEWAY_BASE_URL, FAKE_PAPER_ACCOUNT } from './fake-gateway'
import { createIbkrPaperAdapter, type IbkrPaperAdapterOptions } from './ibkr-paper-adapter'
import { createExecutionIntent, type ExecutionIntentInput } from './intent'
import { createInMemoryJournal, type JournalRecord } from './journal'
import { createPaperGuard } from './paper-guard'
import type { ExecutionIntent, KillSwitchState } from './types'

/**
 * TEST SUPPORT ONLY: deterministic fixtures. Keys are generated per test
 * run and thrown away; account ids, hosts and nonces are obviously fake.
 */

export const NOW = new Date('2026-10-21T09:00:00.000Z')
export const TEST_CONID = '756733'
export const TEST_ISIN = 'IE00B4L5Y983'

const hoursFrom = (date: Date, hours: number) =>
  new Date(date.getTime() + hours * 3_600_000).toISOString()

export const intentInput = (
  overrides: Partial<ExecutionIntentInput> = {}
): ExecutionIntentInput => {
  const input = baseIntentInput(overrides)
  // Unless a test sets it, the declared notional is the exposure at the limit (EUR instrument).
  const exposure = input.size.kind === 'quantity' ? input.size.quantity * input.limitPrice : null
  return overrides.notionalEur === undefined && exposure !== null && exposure > 0
    ? { ...input, notionalEur: exposure }
    : input
}

const baseIntentInput = (overrides: Partial<ExecutionIntentInput>): ExecutionIntentInput => ({
  id: 'intent-1',
  environment: 'paper',
  venueId: 'ibkr',
  accountId: FAKE_PAPER_ACCOUNT,
  instrument: { conid: TEST_CONID, isin: TEST_ISIN, symbol: 'IWDA', currency: 'EUR' },
  side: 'BUY',
  size: { kind: 'quantity', quantity: 2 },
  limitPrice: 100.5,
  collar: { referencePrice: 100, referenceAsOf: hoursFrom(NOW, -1), maxDeviationPct: 0.01 },
  notionalEur: 201,
  timeInForce: 'DAY',
  source: { decisionEpisodeId: 'episode-1', selectedActionId: 'action-1' },
  createdAt: NOW.toISOString(),
  ...overrides,
})

export const makeIntent = (overrides: Partial<ExecutionIntentInput> = {}): ExecutionIntent => {
  const result = createExecutionIntent(intentInput(overrides))
  if (!result.ok) throw new Error(`invalid test intent: ${result.problems.join(', ')}`)
  return result.intent
}

/** A throwaway Ed25519 pair standing in for the owner's offline key. */
export const generateOwnerKeys = async () =>
  // The Node typings resolve the Ed25519 overload to a single key; it is a pair.
  (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as unknown as {
    publicKey: AuthorizationKey
    privateKey: AuthorizationKey
  }

export const authorizationFor = (
  overrides: Partial<PaperTradingAuthorization> = {}
): PaperTradingAuthorization => ({
  version: 1,
  scope: 'paper',
  accountId: FAKE_PAPER_ACCOUNT,
  maxOrderEur: 500,
  maxDailyEur: 1_000,
  instruments: [{ conid: TEST_CONID, isin: TEST_ISIN }],
  validFrom: hoursFrom(NOW, -24),
  validTo: hoursFrom(NOW, 24 * 30),
  nonce: 'test-nonce-not-random-0001',
  issuedAt: hoursFrom(NOW, -24),
  ...overrides,
})

export const createKillSwitch = (initial: KillSwitchState | null = 'ARMED') => {
  let state = initial
  const trips: string[] = []
  const port: KillSwitchPort & { trips: string[]; set(next: KillSwitchState): void } = {
    state: async () => state,
    trip: async reason => {
      state = 'TRIPPED'
      trips.push(reason)
    },
    trips,
    set: next => {
      state = next
    },
  }
  return port
}

/** A complete paper stack over the fake gateway: guard, adapter, journal, executor. */
export const createPaperHarness = async (
  options: {
    seed?: readonly JournalRecord[]
    adapter?: Partial<Omit<IbkrPaperAdapterOptions, 'guard' | 'fetch'>>
    /** Signed authorization document to store; `null` stores none; omitted signs a default one. */
    document?: unknown
    keys?: Awaited<ReturnType<typeof generateOwnerKeys>>
  } = {}
) => {
  let now = NOW
  const clock = { now: () => now, advance: (ms: number) => (now = new Date(now.getTime() + ms)) }
  const gateway = createFakeIbkrGateway({ now: clock.now })
  const guard = createPaperGuard({
    environment: 'paper',
    accountId: FAKE_PAPER_ACCOUNT,
    gatewayBaseUrl: FAKE_GATEWAY_BASE_URL,
    allowedGatewayHosts: ['paper-gateway.test'],
  })
  const delays: number[] = []
  const adapter = createIbkrPaperAdapter({
    guard,
    fetch: gateway.fetch,
    timeoutMs: 20,
    sleep: async ms => {
      delays.push(ms)
    },
    random: () => 0.5,
    ...options.adapter,
  })
  const keys = options.keys ?? (await generateOwnerKeys())
  let document: unknown =
    options.document === undefined
      ? await signPaperAuthorization(authorizationFor(), keys.privateKey)
      : options.document
  const nonces = createInMemoryNonceStore()
  const journal = createInMemoryJournal(options.seed)
  const killSwitch = createKillSwitch()
  const executor = createExecutor({
    environment: 'paper',
    adapter,
    journal,
    killSwitch,
    venueAuthorization: async () => 'authorized',
    now: clock.now,
    paper: {
      guard,
      authorization: { current: async () => document, publicKey: keys.publicKey, nonces },
    },
  })
  return {
    clock,
    gateway,
    guard,
    adapter,
    delays,
    keys,
    nonces,
    journal,
    killSwitch,
    executor,
    setDocument: (next: unknown) => {
      document = next
    },
  }
}

/** Proposes and approves an intent; returns its id. */
export const proposeAndApprove = async (
  harness: Awaited<ReturnType<typeof createPaperHarness>>,
  intent: ExecutionIntent = makeIntent()
) => {
  const proposed = await harness.executor.propose(intent)
  if (!proposed.ok || proposed.state !== 'AWAITING_APPROVAL') {
    throw new Error(`proposal failed: ${JSON.stringify(proposed)}`)
  }
  const approved = await harness.executor.approve({
    intentId: intent.id,
    challengeHash: intent.canonicalHash,
  })
  if (!approved.ok) throw new Error(`approval failed: ${JSON.stringify(approved)}`)
  return intent.id
}
