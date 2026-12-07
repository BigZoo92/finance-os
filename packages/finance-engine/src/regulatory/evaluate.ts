import type { TokenStatus, VenueStatus } from '../decision/types'
import {
  emtSymbolCandidates,
  normalizeEntityName,
  normalizeIdentifier,
  toIsoDate,
  type RegisterName,
} from './registers'

/**
 * Venue authorisation and stablecoin status from the latest register contents
 * (05 §10.5 and §10.8). Pure and deterministic: the clock is an input.
 *
 * Venue rules, in order:
 * 1. `authorized` when a fresh authorisation register (AMF white list or ESMA
 *    CASP register) lists the venue with an authorisation in force;
 * 2. `struck_off` when a fresh register records the loss of authorisation
 *    (AMF « Radié », or an ESMA authorisation ended): positive, dated evidence
 *    that a stale authorisation register cannot overturn;
 * 3. `not_listed` when every authorisation register the venue is matched
 *    against is fresh and none lists it;
 * 4. `unknown` otherwise: register stale (`register_stale`, older than the
 *    TTL — 7 days for crypto decisions) or never retrieved (`register_missing`).
 *
 * Stablecoins: `authorized_emt` when the fresh ESMA EMT register holds a white
 * paper in force for the symbol, `not_authorized` when it does not, `unknown`
 * when that register is stale or missing.
 */

export const CRYPTO_REGISTER_TTL_DAYS = 7

const DAY_MS = 86_400_000

export type VenueAuthorization = VenueStatus['authorization']
export type TokenEmtStatus = TokenStatus['status']

/** How a venue is recognised in a register (shape of `venue.register_matchers`). */
export type RegisterMatcher = {
  register: RegisterName
  nameIncludes?: string
  lei?: string
  nationalId?: string
}

export type VenueDefinition = {
  id: string
  name: string
  registerMatchers: readonly RegisterMatcher[]
}

/** A stored register entry (shape of a `reg_register_entry` row). */
export type StoredRegisterEntry = {
  entityName: string
  lei: string | null
  nationalId: string | null
  country: string | null
  status: string | null
  services: readonly string[] | null
  tokenName: string | null
  tokenSymbol: string | null
  raw: Record<string, unknown>
}

/** The content in force of one register and its last successful check. */
export type RegisterContent = {
  register: RegisterName
  snapshotId: number
  lastCheckedAt: Date
  entries: readonly StoredRegisterEntry[]
}

export type RegisterFreshness = {
  register: RegisterName
  status: 'fresh' | 'stale' | 'missing'
  snapshotId: number | null
  lastCheckedAt: string | null
  ageDays: number | null
}

export type RegisterRef = { register: RegisterName; snapshotId: number }

export type MatchedEntry = {
  entityName: string
  lei: string | null
  nationalId: string | null
  country: string | null
  status: string | null
  /** Competent authority acronym (ESMA records), e.g. `BaFin`. */
  authority: string | null
  /** Authorisation start and end, ISO dates. */
  since: string | null
  until: string | null
}

export type VenueSource = RegisterFreshness & { matches: MatchedEntry[] }

export type VenueReason =
  | 'casp_register_match'
  | 'struck_off_register_match'
  | 'authorization_withdrawn'
  | 'absent_from_casp_registers'
  | 'register_stale'
  | 'register_missing'
  | 'no_register_matcher'
  | 'no_authorization_register'

export type VenueAssessment = {
  id: string
  name: string
  authorization: VenueAuthorization
  reason: VenueReason
  /** Short French phrase for explanations, e.g. « radiée du registre AMF le 2026-07-02 ». */
  evidence: string | null
  /** Snapshots that decided the status; empty when unknown. */
  decidedBy: RegisterRef[]
  sources: VenueSource[]
}

export type TokenReason =
  | 'emt_register_match'
  | 'emt_authorization_withdrawn'
  | 'absent_from_emt_register'
  | 'register_stale'
  | 'register_missing'

export type TokenAssessment = {
  symbol: string
  status: TokenEmtStatus
  reason: TokenReason
  evidence: string | null
  decidedBy: RegisterRef[]
  issuer: MatchedEntry | null
}

export type RegulatoryAssessment = {
  asOf: string
  ttlDays: number
  /** Registers the venues or the held stablecoins depend on. */
  registers: RegisterFreshness[]
  venues: VenueAssessment[]
  tokens: TokenAssessment[]
}

export type RegulatoryStatusInput = {
  now: Date
  venues: readonly VenueDefinition[]
  /** One content per register: the latest successfully checked snapshot. */
  registers: readonly RegisterContent[]
  /** Symbols of the stablecoins held (`crypto:<SYMBOL>` instruments). */
  stablecoins: readonly string[]
  ttlDays?: number
}

/** The decision engine's input shape (`DecisionInput.venues` / `.tokens`). */
export type RegulatoryStatus = { venues: VenueStatus[]; tokens: TokenStatus[] }

const REGISTER_ORDER: readonly RegisterName[] = [
  'amf_casp_whitelist',
  'esma_casp_interim',
  'amf_psan_struck_off',
  'esma_emt',
  'esma_art',
]

const AUTHORIZATION_REGISTERS: ReadonlySet<RegisterName> = new Set([
  'amf_casp_whitelist',
  'esma_casp_interim',
])

const REGISTER_LABELS: Readonly<Record<RegisterName, string>> = {
  amf_casp_whitelist: 'AMF des CASP',
  esma_casp_interim: 'ESMA des CASP',
  amf_psan_struck_off: 'AMF des PSAN radiés',
  esma_emt: 'ESMA des EMT',
  esma_art: 'ESMA des ART',
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)

const byRegisterOrder = (left: RegisterName, right: RegisterName) =>
  REGISTER_ORDER.indexOf(left) - REGISTER_ORDER.indexOf(right)

const isoDay = (date: Date) => date.toISOString().slice(0, 10)

const textField = (raw: Record<string, unknown>, key: string) => {
  const value = raw[key]
  return typeof value === 'string' ? value : ''
}

const freshnessOf = (
  register: RegisterName,
  content: RegisterContent | undefined,
  now: Date,
  ttlDays: number
): RegisterFreshness => {
  if (!content) {
    return { register, status: 'missing', snapshotId: null, lastCheckedAt: null, ageDays: null }
  }
  const ageMs = now.getTime() - content.lastCheckedAt.getTime()
  return {
    register,
    status: ageMs > ttlDays * DAY_MS ? 'stale' : 'fresh',
    snapshotId: content.snapshotId,
    lastCheckedAt: content.lastCheckedAt.toISOString(),
    ageDays: Math.max(0, Math.floor(ageMs / DAY_MS)),
  }
}

type IndexedEntry = {
  entry: StoredRegisterEntry
  /** Normalized name padded with spaces, for whole-word containment. */
  name: string
  /** The entry LEI plus every LEI the AMF export gave its service rows. */
  leis: ReadonlySet<string>
  nationalId: string | null
  symbols: ReadonlySet<string>
}

type IndexedContent = { content: RegisterContent; entries: IndexedEntry[] }

const leisOf = (entry: StoredRegisterEntry) => {
  const rowLeis: readonly unknown[] = Array.isArray(entry.raw.leis) ? entry.raw.leis : []
  return new Set(
    [entry.lei, ...rowLeis].flatMap(value =>
      typeof value === 'string' ? (normalizeIdentifier(value) ?? []) : []
    )
  )
}

const indexContent = (content: RegisterContent): IndexedContent => ({
  content,
  entries: content.entries.map(entry => ({
    entry,
    name: ` ${normalizeEntityName(entry.entityName)} `,
    leis: leisOf(entry),
    nationalId: normalizeIdentifier(entry.nationalId),
    symbols:
      content.register === 'esma_emt'
        ? new Set([
            ...emtSymbolCandidates(entry.raw),
            ...(entry.tokenSymbol ? [entry.tokenSymbol.toUpperCase()] : []),
          ])
        : new Set<string>(),
  })),
})

/** Any criterion of the matcher is enough: LEI, national id, or whole words of the name. */
const matchesEntry = (matcher: RegisterMatcher, indexed: IndexedEntry) => {
  const lei = normalizeIdentifier(matcher.lei)
  if (lei && indexed.leis.has(lei)) return true
  const nationalId = normalizeIdentifier(matcher.nationalId)
  if (nationalId && indexed.nationalId === nationalId) return true
  const needle = matcher.nameIncludes ? normalizeEntityName(matcher.nameIncludes) : ''
  return needle !== '' && indexed.name.includes(` ${needle} `)
}

const describeEntry = (register: RegisterName, entry: StoredRegisterEntry): MatchedEntry => {
  const esma = register.startsWith('esma_')
  return {
    entityName: entry.entityName,
    lei: entry.lei,
    nationalId: entry.nationalId,
    country: entry.country,
    status: entry.status,
    authority: esma
      ? (/\(([^()]+)\)\s*$/.exec(textField(entry.raw, 'ae_competentAuthority'))?.[1] ?? null)
      : null,
    since: toIsoDate(
      textField(entry.raw, esma ? 'ac_authorisationNotificationDate' : 'date_debut_autorisation')
    ),
    until: toIsoDate(
      textField(entry.raw, esma ? 'ac_authorisationEndDate' : 'date_fin_autorisation')
    ),
  }
}

/** In force on `today`: authorised without a past end date, or withdrawn only in the future. */
const isAuthorizing = (match: MatchedEntry, today: string) =>
  match.status === 'authorized'
    ? match.until === null || match.until > today
    : match.status === 'withdrawn' && match.until !== null && match.until > today

/** Loss of authorisation: struck off, or withdrawn (an unreadable end date counts). */
const isLossOfAuthorization = (match: MatchedEntry, today: string) =>
  match.status === 'struck_off' ||
  (match.status === 'withdrawn' && (match.until === null || match.until <= today))

const refsOf = (sources: readonly RegisterFreshness[]): RegisterRef[] =>
  sources.flatMap(source =>
    source.snapshotId === null ? [] : [{ register: source.register, snapshotId: source.snapshotId }]
  )

const checkedOn = (source: RegisterFreshness) => source.lastCheckedAt?.slice(0, 10) ?? '?'

const unverifiedEvidence = (source: RegisterFreshness, ttlDays: number) =>
  source.status === 'missing'
    ? `registre ${REGISTER_LABELS[source.register]} jamais vérifié`
    : `registre ${REGISTER_LABELS[source.register]} non vérifié depuis le ${checkedOn(source)} (plus de ${ttlDays} jours)`

const authorizedEvidence = (source: VenueSource, match: MatchedEntry) => {
  const since = match.since ? ` depuis le ${match.since}` : ''
  return source.register === 'amf_casp_whitelist'
    ? `agréée MiCA${since}, liste blanche AMF vérifiée le ${checkedOn(source)}`
    : `agréée MiCA${match.authority ? ` (${match.authority})` : ''}${since}, registre ESMA vérifié le ${checkedOn(source)}`
}

const lossEvidence = (source: VenueSource, match: MatchedEntry) =>
  source.register === 'amf_psan_struck_off'
    ? `radiée du registre AMF${match.until ? ` le ${match.until}` : ''}`
    : `autorisation MiCA retirée${match.until ? ` le ${match.until}` : ''} (registre ${source.register.startsWith('esma_') ? 'ESMA' : 'AMF'})`

const notListedEvidence = (sources: readonly VenueSource[]) => {
  const authorities = sources.map(source =>
    source.register === 'amf_casp_whitelist' ? 'AMF' : 'ESMA'
  )
  const oldestCheck = sources.map(checkedOn).sort(compareText)[0] ?? '?'
  return `absente des registres des CASP (${authorities.join(', ')}) vérifiés le ${oldestCheck}`
}

const assessVenue = (
  venue: VenueDefinition,
  contents: ReadonlyMap<RegisterName, IndexedContent>,
  now: Date,
  ttlDays: number
): VenueAssessment => {
  const today = isoDay(now)
  const base = { id: venue.id, name: venue.name }
  const registers = [...new Set(venue.registerMatchers.map(matcher => matcher.register))].sort(
    byRegisterOrder
  )
  const sources: VenueSource[] = registers.map(register => {
    const indexed = contents.get(register)
    const matchers = venue.registerMatchers.filter(matcher => matcher.register === register)
    return {
      ...freshnessOf(register, indexed?.content, now, ttlDays),
      matches: (indexed?.entries ?? [])
        .filter(entry => matchers.some(matcher => matchesEntry(matcher, entry)))
        .map(entry => describeEntry(register, entry.entry)),
    }
  })
  const unknown = (reason: VenueReason, evidence: string): VenueAssessment => ({
    ...base,
    authorization: 'unknown',
    reason,
    evidence,
    decidedBy: [],
    sources,
  })
  if (sources.length === 0) {
    return unknown('no_register_matcher', 'aucun critère de rapprochement avec les registres')
  }

  const fresh = sources.filter(source => source.status === 'fresh')
  for (const source of fresh) {
    if (!AUTHORIZATION_REGISTERS.has(source.register)) continue
    const match = source.matches.find(candidate => isAuthorizing(candidate, today))
    if (match) {
      return {
        ...base,
        authorization: 'authorized',
        reason: 'casp_register_match',
        evidence: authorizedEvidence(source, match),
        decidedBy: refsOf([source]),
        sources,
      }
    }
  }

  // The AMF struck-off list first: the French register, with its own date.
  const lossSources = [...fresh].sort(
    (left, right) =>
      Number(right.register === 'amf_psan_struck_off') -
      Number(left.register === 'amf_psan_struck_off')
  )
  for (const source of lossSources) {
    const match = source.matches.find(candidate => isLossOfAuthorization(candidate, today))
    if (match) {
      return {
        ...base,
        authorization: 'struck_off',
        reason:
          source.register === 'amf_psan_struck_off'
            ? 'struck_off_register_match'
            : 'authorization_withdrawn',
        evidence: lossEvidence(source, match),
        decidedBy: refsOf([source]),
        sources,
      }
    }
  }

  const authorizationSources = sources.filter(source =>
    AUTHORIZATION_REGISTERS.has(source.register)
  )
  if (authorizationSources.length === 0) {
    return unknown('no_authorization_register', 'aucun registre d’autorisation consulté')
  }
  const unverified = authorizationSources.find(source => source.status !== 'fresh')
  if (unverified) {
    return unknown(
      unverified.status === 'stale' ? 'register_stale' : 'register_missing',
      unverifiedEvidence(unverified, ttlDays)
    )
  }
  return {
    ...base,
    authorization: 'not_listed',
    reason: 'absent_from_casp_registers',
    evidence: notListedEvidence(authorizationSources),
    decidedBy: refsOf(authorizationSources),
    sources,
  }
}

const assessToken = (
  symbol: string,
  emt: IndexedContent | undefined,
  freshness: RegisterFreshness,
  now: Date,
  ttlDays: number
): TokenAssessment => {
  if (!emt || freshness.status !== 'fresh') {
    return {
      symbol,
      status: 'unknown',
      reason: freshness.status === 'stale' ? 'register_stale' : 'register_missing',
      evidence: unverifiedEvidence(freshness, ttlDays),
      decidedBy: [],
      issuer: null,
    }
  }
  const today = isoDay(now)
  const decidedBy = refsOf([freshness])
  const papers = emt.entries
    .filter(entry => entry.symbols.has(symbol))
    .map(entry => describeEntry('esma_emt', entry.entry))
  const inForce = papers.find(paper => isAuthorizing(paper, today))
  if (inForce) {
    return {
      symbol,
      status: 'authorized_emt',
      reason: 'emt_register_match',
      evidence: `EMT autorisé émis par ${inForce.entityName}${inForce.authority ? ` (${inForce.authority})` : ''}, registre ESMA vérifié le ${checkedOn(freshness)}`,
      decidedBy,
      issuer: inForce,
    }
  }
  const withdrawn = papers.find(paper => isLossOfAuthorization(paper, today))
  return withdrawn
    ? {
        symbol,
        status: 'not_authorized',
        reason: 'emt_authorization_withdrawn',
        evidence: `EMT retiré du registre ESMA${withdrawn.until ? ` le ${withdrawn.until}` : ''}`,
        decidedBy,
        issuer: withdrawn,
      }
    : {
        symbol,
        status: 'not_authorized',
        reason: 'absent_from_emt_register',
        evidence: `absent du registre ESMA des EMT vérifié le ${checkedOn(freshness)}`,
        decidedBy,
        issuer: null,
      }
}

/** Detailed assessment: statuses with their reasons, evidence and register snapshots. */
export const assessRegulatoryStatus = (input: RegulatoryStatusInput): RegulatoryAssessment => {
  const ttlDays = input.ttlDays ?? CRYPTO_REGISTER_TTL_DAYS
  const contents = new Map(
    input.registers.map(content => [content.register, indexContent(content)] as const)
  )
  const symbols = [
    ...new Set(input.stablecoins.map(symbol => symbol.trim().toUpperCase()).filter(Boolean)),
  ].sort(compareText)
  const relevant = new Set(
    input.venues.flatMap(venue => venue.registerMatchers.map(matcher => matcher.register))
  )
  if (symbols.length > 0) relevant.add('esma_emt')
  const registers = [...relevant]
    .sort(byRegisterOrder)
    .map(register => freshnessOf(register, contents.get(register)?.content, input.now, ttlDays))
  const emtFreshness =
    registers.find(register => register.register === 'esma_emt') ??
    freshnessOf('esma_emt', undefined, input.now, ttlDays)

  return {
    asOf: input.now.toISOString(),
    ttlDays,
    registers,
    venues: [...input.venues]
      .sort((left, right) => compareText(left.id, right.id))
      .map(venue => assessVenue(venue, contents, input.now, ttlDays)),
    tokens: symbols.map(symbol =>
      assessToken(symbol, contents.get('esma_emt'), emtFreshness, input.now, ttlDays)
    ),
  }
}

/** Projection to the decision engine's `venues` and `tokens` inputs. */
export const toRegulatoryStatus = (assessment: RegulatoryAssessment): RegulatoryStatus => ({
  venues: assessment.venues.map(({ id, name, authorization, evidence }) => ({
    id,
    name,
    authorization,
    evidence,
  })),
  tokens: assessment.tokens.map(({ symbol, status, evidence }) => ({ symbol, status, evidence })),
})

/** Venue and stablecoin statuses in the exact shape the decision engine reads. */
export const evaluateRegulatoryStatus = (input: RegulatoryStatusInput): RegulatoryStatus =>
  toRegulatoryStatus(assessRegulatoryStatus(input))
