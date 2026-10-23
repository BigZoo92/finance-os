/**
 * Global alpha-spending ledger: family-wise error control over an unbounded
 * stream of pre-registered experiments (registrations, amendments, challengers
 * learned years later, every horizon of every model).
 *
 * Experiment i of a ledger is sealed with the level α_i = α·γ_i, where
 *
 *   γ_i = m / ((i + m − 1)(i + m)),   i = 1, 2, …   (the "scale" m ≥ 1)
 *
 * telescopes: Σ_{i ≤ n} γ_i = n / (n + m) < 1 for every n, and → 1. By the
 * union bound, P(any true-null experiment of the ledger is ever promoted)
 * ≤ Σ_i α_i < α, whatever the dependence between experiments (overlapping
 * windows, shared instruments, correlated models, horizons of one model, a
 * challenger re-proposed after a rejection) and however many are added later.
 * Each experiment's own test must keep P(false promotion) ≤ α_i under
 * continuous monitoring (an e-process does, by Ville's inequality).
 *
 * The first m slots receive half of α between them (each between α/(m + 1)
 * and α/(4m)); every later slot decays as m/i², so the ledger never runs out.
 * The slot is part of the sealed pre-registration: the level is fixed before
 * any evidence and cannot be re-derived later. An amendment before data
 * inherits the slot of the registration it replaces (the replaced one never
 * saw evidence, so it spent nothing).
 */
import { assertOpenUnitInterval, assertPositiveInteger } from './internal'

/** Default scale m: the first 32 experiments share half of the family's α. */
export const DEFAULT_LEDGER_SCALE = 32

export type LedgerSlot = {
  /** Name of the experiment family whose false promotions are controlled together. */
  readonly ledger: string
  /** α of the whole family (e.g. 0.05). */
  readonly familyAlpha: number
  /** 1-based position of the experiment in its ledger. */
  readonly slot: number
  /** Scale m of the spending sequence. */
  readonly scale: number
}

/** γ_i = m / ((i + m − 1)(i + m)). */
export const ledgerShare = (slot: number, scale = DEFAULT_LEDGER_SCALE): number => {
  assertPositiveInteger(slot, 'slot')
  assertPositiveInteger(scale, 'scale')
  return scale / ((slot + scale - 1) * (slot + scale))
}

/** α_i = α·γ_i, the level sealed into the pre-registration of slot i. */
export const ledgerAlpha = ({ familyAlpha, slot, scale }: Omit<LedgerSlot, 'ledger'>): number => {
  assertOpenUnitInterval(familyAlpha, 'familyAlpha')
  return familyAlpha * ledgerShare(slot, scale)
}

/** Σ_{i ≤ n} γ_i = n / (n + m): the fraction of α already allotted to slots 1 … n. */
export const ledgerAllotted = (slots: number, scale = DEFAULT_LEDGER_SCALE): number => {
  if (!(Number.isSafeInteger(slots) && slots >= 0)) {
    throw new RangeError(`slots must be a non-negative integer (received ${String(slots)}).`)
  }
  assertPositiveInteger(scale, 'scale')
  return slots / (slots + scale)
}

export type LedgerAudit = {
  /** Distinct slots in use. */
  readonly slots: number
  /** Σ γ_i over the distinct slots in use (< 1 when the ledger is sound). */
  readonly allotted: number
  /** Slots claimed by two experiments that are not one amendment chain. */
  readonly conflicts: readonly number[]
  /** Next free slot (largest slot in use + 1). */
  readonly nextSlot: number
}

/**
 * Checks a ledger: every registration names its slot and, when it amends a
 * previous registration, that registration's hash. Two registrations may share
 * a slot only along one amendment chain (the amended one never saw evidence).
 */
export const auditLedger = (
  registrations: ReadonlyArray<{
    readonly hash: string
    readonly slot: number
    readonly scale: number
    readonly amends?: string
  }>
): LedgerAudit => {
  const byHash = new Map(registrations.map(row => [row.hash, row]))
  const rootOf = (hash: string): string => {
    let current = byHash.get(hash)
    const seen = new Set<string>()
    while (current?.amends && byHash.has(current.amends) && !seen.has(current.hash)) {
      seen.add(current.hash)
      current = byHash.get(current.amends)
    }
    return current?.hash ?? hash
  }
  const rootsBySlot = new Map<number, Set<string>>()
  let allotted = 0
  for (const row of registrations) {
    const roots = rootsBySlot.get(row.slot) ?? new Set<string>()
    if (roots.size === 0) allotted += ledgerShare(row.slot, row.scale)
    roots.add(rootOf(row.hash))
    rootsBySlot.set(row.slot, roots)
  }
  const conflicts = [...rootsBySlot.entries()]
    .filter(([, roots]) => roots.size > 1)
    .map(([slot]) => slot)
    .sort((left, right) => left - right)
  return {
    slots: rootsBySlot.size,
    allotted,
    conflicts,
    nextSlot: Math.max(0, ...rootsBySlot.keys()) + 1,
  }
}
