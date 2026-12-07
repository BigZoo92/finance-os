import type { GraphAssertionInput } from '@finance-os/db/research'
import type { DecisionInput } from '@finance-os/finance-engine/decision'

/**
 * Household part of the temporal graph (docs/finance-os-intelligence/04 §3-§6):
 * the statements derived from the point-in-time ledger, the classifications,
 * the register evaluations and the decision journal. PostgreSQL stays the
 * source of truth: these assertions go to the append-only journal, and the
 * graph database is a projection rebuilt from it.
 *
 * Pure and diff-based: the builder states what is true now; every managed
 * statement still open in the journal that is no longer true is closed with
 * `validTo` and status OUTDATED (a new version of the same statement), so
 * history is kept and nothing is deleted. A statement only gets a new version
 * when its content changes, never because time passed.
 */

export const MANAGED_PREDICATES = [
  'IS_WRAPPER',
  'CUSTODIED_AT',
  'HOLDS',
  'HAS_ASSET_CLASS',
  'HAS_AUTHORIZATION',
] as const

export type OpenStatement = {
  subjectType: string
  subjectId: string
  predicate: string
  objectType: string
  objectId: string | null
}

export type HouseholdFacts = {
  /** Date of the facts (UTC day of the knowledge watermark). */
  asOf: string
  episodeId: string
  accounts: Array<{ id: string; wrapper: string; venueId: string | null; displayName: string }>
  holdings: Array<{ accountId: string; lines: Array<{ instrumentId: string; quantity: string }> }>
  instruments: Array<{
    id: string
    kind: string
    name: string
    assetClass: string
    classificationSource: 'owner' | 'provider' | 'seed' | 'inferred'
    isBroadIndex: boolean
  }>
  venues: Array<{ id: string; name: string; authorization: string; evidence: string | null }>
  recommendations: Array<{
    id: string
    episodeId: string
    action: string
    instrumentId: string | null
    accountId: string | null
  }>
  /** Managed statements currently open in the journal (latest version, not closed). */
  openStatements: OpenStatement[]
}

const identity = (statement: OpenStatement) =>
  [
    statement.subjectType,
    statement.subjectId,
    statement.predicate,
    statement.objectType,
    statement.objectId ?? '',
  ].join('\u0000')

export const buildHouseholdAssertions = (facts: HouseholdFacts): GraphAssertionInput[] => {
  const common = { partition: 'household' as const, episodeId: facts.episodeId }
  const current: GraphAssertionInput[] = []

  for (const account of facts.accounts) {
    current.push({
      ...common,
      subjectType: 'Account',
      subjectId: account.id,
      predicate: 'IS_WRAPPER',
      objectType: 'Wrapper',
      objectId: account.wrapper,
      properties: { name: account.displayName },
      status: 'AUTHORITATIVE_FACT',
      method: 'ledger',
    })
    if (account.venueId) {
      current.push({
        ...common,
        subjectType: 'Account',
        subjectId: account.id,
        predicate: 'CUSTODIED_AT',
        objectType: 'Venue',
        objectId: account.venueId,
        status: 'AUTHORITATIVE_FACT',
        method: 'ledger',
      })
    }
  }
  for (const holding of facts.holdings) {
    for (const line of holding.lines) {
      if (line.instrumentId.startsWith('cash:')) continue
      current.push({
        ...common,
        subjectType: 'Account',
        subjectId: holding.accountId,
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: line.instrumentId,
        properties: { quantity: line.quantity },
        status: 'AUTHORITATIVE_FACT',
        method: 'ledger',
      })
    }
  }
  for (const instrument of facts.instruments) {
    current.push({
      ...common,
      subjectType: 'Instrument',
      subjectId: instrument.id,
      predicate: 'HAS_ASSET_CLASS',
      objectType: 'AssetClass',
      objectId: instrument.assetClass,
      properties: {
        name: instrument.name,
        kind: instrument.kind,
        broadIndex: instrument.isBroadIndex,
      },
      // An inferred class stays a hypothesis until the owner or a provider declares it.
      status: instrument.classificationSource === 'inferred' ? 'HYPOTHESIS' : 'VERIFIED_FACT',
      method: instrument.classificationSource === 'owner' ? 'owner' : 'ledger',
    })
  }
  for (const venue of facts.venues) {
    current.push({
      ...common,
      subjectType: 'Venue',
      subjectId: venue.id,
      predicate: 'HAS_AUTHORIZATION',
      objectType: 'RegulatoryStatus',
      objectId: venue.authorization,
      properties: { name: venue.name, evidence: venue.evidence },
      status: venue.authorization === 'unknown' ? 'REPORTED_CLAIM' : 'VERIFIED_FACT',
      method: 'registry',
    })
  }

  const stillTrue = new Set(
    current.map(assertion => identity({ ...assertion, objectId: assertion.objectId ?? null }))
  )
  const closing: GraphAssertionInput[] = facts.openStatements
    .filter(statement => (MANAGED_PREDICATES as readonly string[]).includes(statement.predicate))
    .filter(statement => !stillTrue.has(identity(statement)))
    .map(statement => ({
      ...common,
      ...statement,
      validTo: facts.asOf,
      status: 'OUTDATED' as const,
      method:
        statement.predicate === 'HAS_AUTHORIZATION' ? ('registry' as const) : ('ledger' as const),
    }))

  // Decision facts are events: stated once, never closed.
  const decisions: GraphAssertionInput[] = facts.recommendations.flatMap(recommendation => [
    {
      ...common,
      subjectType: 'DecisionEpisode',
      subjectId: recommendation.episodeId,
      predicate: 'RECOMMENDS',
      objectType: 'Recommendation',
      objectId: recommendation.id,
      properties: { action: recommendation.action },
      status: 'AUTHORITATIVE_FACT' as const,
      method: 'rule' as const,
    },
    ...(recommendation.instrumentId
      ? [
          {
            ...common,
            subjectType: 'Recommendation',
            subjectId: recommendation.id,
            predicate: 'CONCERNS',
            objectType: 'Instrument',
            objectId: recommendation.instrumentId,
            status: 'AUTHORITATIVE_FACT' as const,
            method: 'rule' as const,
          },
        ]
      : []),
    ...(recommendation.accountId
      ? [
          {
            ...common,
            subjectType: 'Recommendation',
            subjectId: recommendation.id,
            predicate: 'IN_ACCOUNT',
            objectType: 'Account',
            objectId: recommendation.accountId,
            status: 'AUTHORITATIVE_FACT' as const,
            method: 'rule' as const,
          },
        ]
      : []),
  ])
  return [...current, ...closing, ...decisions]
}

/** Household facts as the decision saw them: one consistent, point-in-time picture. */
export const householdFactsFromDecision = (input: {
  decision: DecisionInput
  episodeId: string
  recommendations: Array<{
    id: string
    action: string
    instrumentId: string | null
    accountId: string | null
  }>
  openStatements: OpenStatement[]
}): HouseholdFacts => {
  const { decision } = input
  const instruments = new Map<string, HouseholdFacts['instruments'][number]>()
  for (const holding of decision.holdings) {
    if (holding.assetClass === 'cash' || instruments.has(holding.instrumentId)) continue
    instruments.set(holding.instrumentId, {
      id: holding.instrumentId,
      kind: holding.isBroadIndex ? 'fund' : holding.assetClass,
      name: holding.name,
      assetClass: holding.assetClass,
      classificationSource:
        holding.classificationSource ??
        (holding.assetClass === 'unclassified' ? 'inferred' : 'provider'),
      isBroadIndex: holding.isBroadIndex,
    })
  }
  const holdingsByAccount = new Map<string, Array<{ instrumentId: string; quantity: string }>>()
  for (const holding of decision.holdings) {
    holdingsByAccount.set(holding.accountId, [
      ...(holdingsByAccount.get(holding.accountId) ?? []),
      { instrumentId: holding.instrumentId, quantity: String(holding.quantity) },
    ])
  }
  const venueIds = new Set(
    decision.accounts.flatMap(account => (account.venueId ? [account.venueId] : []))
  )
  return {
    asOf: decision.asOf,
    episodeId: `decision:${input.episodeId}`,
    accounts: decision.accounts.map(account => ({
      id: account.id,
      wrapper: account.wrapper,
      venueId: account.venueId,
      displayName: account.displayName,
    })),
    holdings: [...holdingsByAccount.entries()].map(([accountId, lines]) => ({ accountId, lines })),
    instruments: [...instruments.values()],
    venues: decision.venues.filter(venue => venueIds.has(venue.id)),
    recommendations: input.recommendations.map(recommendation => ({
      ...recommendation,
      episodeId: input.episodeId,
    })),
    openStatements: input.openStatements,
  }
}

/** Statements of the managed predicates still open in the journal. */
export const openManagedStatements = (
  rows: Array<{
    subjectType: string
    subjectId: string
    predicate: string
    objectType: string
    objectId: string | null
    validTo: string | null
    status: string
  }>
): OpenStatement[] =>
  rows
    .filter(row => (MANAGED_PREDICATES as readonly string[]).includes(row.predicate))
    .filter(row => row.validTo === null && row.status !== 'OUTDATED' && row.status !== 'RETRACTED')
    .map(row => ({
      subjectType: row.subjectType,
      subjectId: row.subjectId,
      predicate: row.predicate,
      objectType: row.objectType,
      objectId: row.objectId,
    }))
