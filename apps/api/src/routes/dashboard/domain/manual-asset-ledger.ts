import type {
  DashboardManualAssetLedgerSync,
  DashboardManualAssetLedgerWrapper,
} from '@finance-os/api-contract/dashboard'
import type {
  EnsureInstrumentInput,
  LedgerAccountInput,
  LedgerHoldingLineInput,
  LedgerRepository,
} from '@finance-os/db/ledger'
import { logApiEvent, toErrorLogFields } from '../../../observability/logger'

/**
 * Mirrors an owner-entered manual asset into the point-in-time ledger the
 * decision system reads. The ledger is append-only: every write is a new
 * complete holding snapshot available from now, never backdated, so a past
 * decision replays exactly what was known then.
 */

/** Wrappers whose balance is cash: one cash line, like a bank balance. */
const CASH_LIKE_WRAPPERS: ReadonlySet<DashboardManualAssetLedgerWrapper> = new Set([
  'LIVRET_A',
  'LDDS',
  'LEP',
  'CURRENT',
  'SAVINGS_OTHER',
])

export const isCashLikeLedgerWrapper = (wrapper: DashboardManualAssetLedgerWrapper) =>
  CASH_LIKE_WRAPPERS.has(wrapper)

export const manualAssetLedgerAccountId = (assetId: number) => `manual:${assetId}`

export type ManualAssetLedgerSource = {
  assetId: number
  name: string
  currency: string
  /** Persisted decimal text; null when unknown. */
  valuation: string | null
  valuationAsOf: Date | null
  enabled: boolean
  ledgerWrapper: DashboardManualAssetLedgerWrapper | null
}

export type ManualAssetLedgerPlan =
  | { shared: false }
  | {
      shared: true
      account: LedgerAccountInput & { wrapper: DashboardManualAssetLedgerWrapper }
      instrument: EnsureInstrumentInput
      line: Omit<LedgerHoldingLineInput, 'instrumentId'>
      includesCash: boolean
      observedAt: Date
    }

/**
 * What the ledger should hold for a manual asset. An asset that is hidden,
 * not shared or without a known value holds nothing. A cash-like wrapper holds
 * its value as cash (same instrument as bank balances); an investment wrapper
 * holds one opaque line valued at the declared amount, never invented
 * positions, so the engine sees an unclassified line and abstains on it.
 */
export const planManualAssetLedgerMirror = (
  asset: ManualAssetLedgerSource,
  now: Date
): ManualAssetLedgerPlan => {
  if (!asset.enabled || asset.ledgerWrapper === null || asset.valuation === null) {
    return { shared: false }
  }
  const currency = asset.currency.trim().toUpperCase()
  const wrapper = asset.ledgerWrapper
  const cashLike = isCashLikeLedgerWrapper(wrapper)
  const observedAt =
    asset.valuationAsOf && asset.valuationAsOf.getTime() < now.getTime() ? asset.valuationAsOf : now
  return {
    shared: true,
    account: {
      id: manualAssetLedgerAccountId(asset.assetId),
      wrapper,
      displayName: asset.name,
      currency,
      source: 'manual',
      sourceRef: `asset:${asset.assetId}`,
      metadata: { manualAssetId: asset.assetId },
    },
    instrument: cashLike
      ? { kind: 'cash', name: `${currency} cash`, currency, source: 'manual' }
      : {
          kind: 'other',
          name: asset.name,
          currency,
          source: 'manual',
          fallbackKey: `asset:${asset.assetId}`,
        },
    line: cashLike
      ? { quantity: asset.valuation, marketValue: asset.valuation, marketValueCurrency: currency }
      : { quantity: '1', marketValue: asset.valuation, marketValueCurrency: currency },
    includesCash: cashLike,
    observedAt,
  }
}

export type ManualAssetLedgerDeps = {
  ledger: Pick<
    LedgerRepository,
    | 'upsertAccount'
    | 'declareAccount'
    | 'ensureInstrument'
    | 'recordHoldingSnapshot'
    | 'holdingsAsOf'
  >
  now: () => Date
}

/** Every snapshot recorded so far, whatever its dates. */
const END_OF_TIME = new Date('9999-12-31T00:00:00.000Z')

/** `date`, or just after `floor` when `floor` is not earlier (snapshots stay ordered). */
const notBefore = (date: Date, floor: Date) =>
  floor.getTime() >= date.getTime() ? new Date(floor.getTime() + 1) : date

/**
 * Applies the plan to the ledger. `asset: null` means the asset was deleted.
 * Fail-soft: a ledger error is logged without amounts or names and reported
 * as `failed`; the manual asset write itself has already succeeded.
 */
export const mirrorManualAssetToLedger = async (
  deps: ManualAssetLedgerDeps,
  input: { assetId: number; asset: ManualAssetLedgerSource | null; requestId?: string }
): Promise<DashboardManualAssetLedgerSync> => {
  const accountId = manualAssetLedgerAccountId(input.assetId)
  try {
    const now = deps.now()
    const plan: ManualAssetLedgerPlan = input.asset
      ? planManualAssetLedgerMirror(input.asset, now)
      : { shared: false }
    const [latest] = await deps.ledger.holdingsAsOf({
      asOf: END_OF_TIME,
      knownAt: END_OF_TIME,
      accountIds: [accountId],
    })

    if (!plan.shared) {
      if (!latest) return 'not_shared'
      // The balance leaves the advisor from now on; earlier snapshots stay.
      if (latest.lines.length > 0) {
        await deps.ledger.recordHoldingSnapshot({
          accountId,
          observedAt: notBefore(now, latest.observedAt),
          availableAt: now,
          source: 'manual',
          isComplete: true,
          includesCash: latest.includesCash,
          lines: [],
        })
      }
      await deps.ledger.declareAccount({ id: accountId, closedAt: now.toISOString().slice(0, 10) })
      return 'not_shared'
    }

    await deps.ledger.upsertAccount(plan.account)
    await deps.ledger.declareAccount({
      id: accountId,
      wrapper: plan.account.wrapper,
      closedAt: null,
    })
    const instrumentId = await deps.ledger.ensureInstrument(plan.instrument)
    const record = (observedAt: Date) =>
      deps.ledger.recordHoldingSnapshot({
        accountId,
        observedAt,
        availableAt: now,
        source: 'manual',
        isComplete: true,
        includesCash: plan.includesCash,
        lines: [{ instrumentId, ...plan.line }],
      })
    // A valuation dated before the latest recorded state (a retirement or a
    // newer value) cannot rewrite it: it applies from now.
    const observedAt =
      latest && latest.observedAt.getTime() > plan.observedAt.getTime()
        ? notBefore(now, latest.observedAt)
        : plan.observedAt
    const result = await record(observedAt)
    // Same content as an older snapshot at that instant (a value set back):
    // the unique key keeps the old row, so restate the value from now.
    if (!result.created && latest && result.snapshotId !== latest.snapshotId) {
      await record(notBefore(now, latest.observedAt))
    }
    return 'synced'
  } catch (error) {
    // Name and database code only: a message can echo the amount or the name.
    const fields: Record<string, unknown> = toErrorLogFields({ error, includeStack: false })
    logApiEvent({
      level: 'warn',
      msg: 'manual asset ledger mirror failed',
      ...(input.requestId ? { requestId: input.requestId } : {}),
      assetId: input.assetId,
      errName: fields.errName,
      ...(typeof fields.errCode === 'string' ? { errCode: fields.errCode } : {}),
    })
    return 'failed'
  }
}
