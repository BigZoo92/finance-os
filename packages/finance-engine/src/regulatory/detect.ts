import type {
  RegisterRef,
  RegulatoryAssessment,
  TokenEmtStatus,
  VenueAuthorization,
  VenueSource,
} from './evaluate'

/**
 * SQL-first state-change detector (04 §13, 05 §10.7): compares the previous
 * regulatory status with the new assessment and returns typed state changes,
 * each propagated to the ledger accounts and instruments it affects. Pure:
 * the caller loads the inputs and records the drafts (`recordStateChange`).
 *
 * - VENUE_AUTHORIZATION_CHANGED / STABLECOIN_STATUS_CHANGED: the status moved
 *   (including the first observation, flagged `baseline`). An `unknown`
 *   status is never a change: the last verified status stands and the stale
 *   register is reported as REGISTER_STALE instead.
 * - REGISTER_STALE: a register the venues or held stablecoins depend on is
 *   older than its TTL or was never retrieved; one change per stale episode.
 * - RULE_EXPIRED: a rule in force whose verification exceeded its TTL.
 * - DEADLINE_APPROACHING: a dated rule (`value.date`) within the window.
 *
 * Dedupe keys are deterministic and detector-agnostic, so a re-run (or the
 * graph detector reporting the same change) records nothing new, while a
 * later transition (a re-authorisation) gets a new key from its new status
 * and snapshot.
 */

export type RegulatoryChangeKind =
  | 'VENUE_AUTHORIZATION_CHANGED'
  | 'STABLECOIN_STATUS_CHANGED'
  | 'REGISTER_STALE'
  | 'RULE_EXPIRED'
  | 'DEADLINE_APPROACHING'

export type AffectedLedger = { accountIds: string[]; instrumentIds: string[] }

/** Shaped for `recordStateChange` (minus `detector`, set by the caller). */
export type StateChangeDraft = {
  kind: RegulatoryChangeKind
  subjectType: 'venue' | 'token' | 'register' | 'rule' | 'deadline'
  subjectId: string
  before: Record<string, unknown> | null
  after: Record<string, unknown>
  detectedAt: Date
  sourceRef: string
  affected: AffectedLedger
  dedupeKey: string
}

/** The last recorded statuses; the `evaluateRegulatoryStatus` output fits. */
export type PreviousRegulatoryStatus = {
  venues: ReadonlyArray<{ id: string; authorization: VenueAuthorization }>
  tokens: ReadonlyArray<{ symbol: string; status: TokenEmtStatus }>
}

/** A rule in force (shape of a `rulesInForce` row). */
export type RuleState = {
  ruleKey: string
  version: number
  domain: string
  value: unknown
  sourceUrl: string
  verifiedAt: Date
  /** Verification older than the rule TTL. */
  stale: boolean
}

export type LedgerAccountRef = { id: string; venueId: string | null; wrapper: string }

/** One held line (quantity not zero) of the latest complete holdings. */
export type HoldingRef = { accountId: string; instrumentId: string }

export type DetectRegulatoryChangesInput = {
  now: Date
  /** Null on the very first run: every verified status is a baseline change. */
  previous: PreviousRegulatoryStatus | null
  current: RegulatoryAssessment
  rules: readonly RuleState[]
  accounts: readonly LedgerAccountRef[]
  holdings: readonly HoldingRef[]
  deadlineWindowDays?: number
}

export const DEADLINE_WINDOW_DAYS = 30

const DAY_MS = 86_400_000

/** Ledger id of a crypto asset (`deriveInstrumentId` in packages/db). */
export const cryptoInstrumentId = (symbol: string) => `crypto:${symbol.toUpperCase()}`

/** Wrappers whose accounts a rule concerns, by rule-key prefix. */
const RULE_WRAPPERS: ReadonlyArray<readonly [prefix: string, wrappers: readonly string[]]> = [
  ['fr.savings.livret_a.', ['LIVRET_A']],
  ['fr.savings.ldds.', ['LDDS']],
  ['fr.savings.lep.', ['LEP']],
  ['fr.savings.regulated_rates.', ['LIVRET_A', 'LDDS', 'LEP']],
  ['fr.pea_pme.', ['PEA', 'PEA_PME']],
  ['fr.pea.', ['PEA']],
]

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)

const sortedUnique = (values: Iterable<string>) => [...new Set(values)].sort(compareText)

const refKey = (refs: readonly RegisterRef[]) =>
  refs
    .map(ref => `${ref.register}#${ref.snapshotId}`)
    .sort(compareText)
    .join('+') || 'none'

const deadlineOf = (rule: RuleState) => {
  if (rule.domain !== 'calendar' || typeof rule.value !== 'object' || rule.value === null) {
    return null
  }
  const date = (rule.value as { date?: unknown }).date
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null
}

const compactSource = (source: VenueSource) => {
  const [match] = source.matches
  return {
    register: source.register,
    status: source.status,
    snapshotId: source.snapshotId,
    lastCheckedAt: source.lastCheckedAt,
    match: match
      ? {
          entityName: match.entityName,
          lei: match.lei,
          nationalId: match.nationalId,
          status: match.status,
          since: match.since,
          until: match.until,
        }
      : null,
  }
}

const append = (map: Map<string, string[]>, key: string, value: string) => {
  const values = map.get(key)
  if (values) {
    values.push(value)
  } else {
    map.set(key, [value])
  }
}

export const detectRegulatoryStateChanges = (
  input: DetectRegulatoryChangesInput
): StateChangeDraft[] => {
  const { current, now: detectedAt } = input
  const today = detectedAt.toISOString().slice(0, 10)
  const windowDays = input.deadlineWindowDays ?? DEADLINE_WINDOW_DAYS

  const previousVenues = new Map(
    (input.previous?.venues ?? []).map(venue => [venue.id, venue.authorization] as const)
  )
  const previousTokens = new Map(
    (input.previous?.tokens ?? []).map(token => [token.symbol.toUpperCase(), token.status] as const)
  )
  const instrumentsByAccount = new Map<string, string[]>()
  const accountsByInstrument = new Map<string, string[]>()
  for (const holding of input.holdings) {
    append(instrumentsByAccount, holding.accountId, holding.instrumentId)
    append(accountsByInstrument, holding.instrumentId, holding.accountId)
  }

  /** The accounts and everything they hold. */
  const throughAccounts = (accountIds: Iterable<string>): AffectedLedger => {
    const ids = sortedUnique(accountIds)
    return {
      accountIds: ids,
      instrumentIds: sortedUnique(ids.flatMap(id => instrumentsByAccount.get(id) ?? [])),
    }
  }
  /** The instruments and the accounts holding them. */
  const throughInstruments = (instrumentIds: Iterable<string>): AffectedLedger => {
    const ids = sortedUnique(instrumentIds)
    return {
      accountIds: sortedUnique(ids.flatMap(id => accountsByInstrument.get(id) ?? [])),
      instrumentIds: ids,
    }
  }
  const accountsOnVenues = (venueIds: ReadonlySet<string>) =>
    input.accounts
      .filter(account => account.venueId !== null && venueIds.has(account.venueId))
      .map(account => account.id)
  const stablecoinsWith = (accept: (status: TokenEmtStatus) => boolean) =>
    current.tokens
      .filter(token => accept(token.status))
      .map(token => cryptoInstrumentId(token.symbol))
  const registerAffected = (register: string) =>
    register === 'esma_emt'
      ? throughInstruments(stablecoinsWith(() => true))
      : throughAccounts(
          accountsOnVenues(
            new Set(
              current.venues
                .filter(venue => venue.sources.some(source => source.register === register))
                .map(venue => venue.id)
            )
          )
        )
  const ruleAffected = (ruleKey: string) => {
    if (ruleKey.includes('stablecoin')) {
      return throughInstruments(stablecoinsWith(status => status === 'not_authorized'))
    }
    const wrappers = RULE_WRAPPERS.find(([prefix]) => ruleKey.startsWith(prefix))?.[1] ?? []
    return throughAccounts(
      input.accounts
        .filter(account => wrappers.includes(account.wrapper))
        .map(account => account.id)
    )
  }

  const changes: StateChangeDraft[] = []

  for (const venue of current.venues) {
    if (venue.authorization === 'unknown') continue
    const before = previousVenues.get(venue.id) ?? null
    if (before === venue.authorization) continue
    const evidenceRef = refKey(venue.decidedBy)
    changes.push({
      kind: 'VENUE_AUTHORIZATION_CHANGED',
      subjectType: 'venue',
      subjectId: venue.id,
      before: before === null ? null : { authorization: before },
      after: {
        name: venue.name,
        authorization: venue.authorization,
        reason: venue.reason,
        evidence: venue.evidence,
        sources: venue.sources.map(compactSource),
        ...(before === null ? { baseline: true } : {}),
      },
      detectedAt,
      sourceRef: evidenceRef,
      affected: throughAccounts(accountsOnVenues(new Set([venue.id]))),
      dedupeKey: `VENUE_AUTHORIZATION_CHANGED:venue:${venue.id}:${before ?? 'none'}->${venue.authorization}:${evidenceRef}`,
    })
  }

  for (const token of current.tokens) {
    if (token.status === 'unknown') continue
    const before = previousTokens.get(token.symbol) ?? null
    if (before === token.status) continue
    const evidenceRef = refKey(token.decidedBy)
    changes.push({
      kind: 'STABLECOIN_STATUS_CHANGED',
      subjectType: 'token',
      subjectId: token.symbol,
      before: before === null ? null : { status: before },
      after: {
        status: token.status,
        reason: token.reason,
        evidence: token.evidence,
        issuer: token.issuer
          ? { entityName: token.issuer.entityName, lei: token.issuer.lei }
          : null,
        ...(before === null ? { baseline: true } : {}),
      },
      detectedAt,
      sourceRef: evidenceRef,
      affected: throughInstruments([cryptoInstrumentId(token.symbol)]),
      dedupeKey: `STABLECOIN_STATUS_CHANGED:token:${token.symbol}:${before ?? 'none'}->${token.status}:${evidenceRef}`,
    })
  }

  for (const register of current.registers) {
    if (register.status === 'fresh') continue
    changes.push({
      kind: 'REGISTER_STALE',
      subjectType: 'register',
      subjectId: register.register,
      before: null,
      after: {
        status: register.status,
        lastCheckedAt: register.lastCheckedAt,
        ageDays: register.ageDays,
        ttlDays: current.ttlDays,
      },
      detectedAt,
      sourceRef:
        register.snapshotId === null
          ? register.register
          : `${register.register}#${register.snapshotId}`,
      affected: registerAffected(register.register),
      dedupeKey: `REGISTER_STALE:register:${register.register}:${register.lastCheckedAt ?? 'never'}`,
    })
  }

  const rules = [...input.rules].sort(
    (left, right) => compareText(left.ruleKey, right.ruleKey) || left.version - right.version
  )

  for (const rule of rules) {
    if (!rule.stale) continue
    const verifiedAt = rule.verifiedAt.toISOString()
    changes.push({
      kind: 'RULE_EXPIRED',
      subjectType: 'rule',
      subjectId: rule.ruleKey,
      before: null,
      after: {
        ruleKey: rule.ruleKey,
        version: rule.version,
        verifiedAt,
        sourceUrl: rule.sourceUrl,
      },
      detectedAt,
      sourceRef: `reg_rule:${rule.ruleKey}@v${rule.version}`,
      affected: ruleAffected(rule.ruleKey),
      dedupeKey: `RULE_EXPIRED:rule:${rule.ruleKey}:v${rule.version}:${verifiedAt}`,
    })
  }

  for (const rule of rules) {
    const date = deadlineOf(rule)
    if (!date) continue
    const daysRemaining = Math.round(
      (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS
    )
    if (daysRemaining < 0 || daysRemaining > windowDays) continue
    changes.push({
      kind: 'DEADLINE_APPROACHING',
      subjectType: 'deadline',
      subjectId: rule.ruleKey,
      before: null,
      after: {
        ruleKey: rule.ruleKey,
        version: rule.version,
        date,
        daysRemaining,
        sourceUrl: rule.sourceUrl,
      },
      detectedAt,
      sourceRef: `reg_rule:${rule.ruleKey}@v${rule.version}`,
      affected: ruleAffected(rule.ruleKey),
      dedupeKey: `DEADLINE_APPROACHING:deadline:${rule.ruleKey}:${date}`,
    })
  }

  return changes
}
