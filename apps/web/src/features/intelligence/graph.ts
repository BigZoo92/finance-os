import type {
  DecisionActionDto,
  GraphEntityDto,
  GraphStatementDto,
  GraphStatusDto,
  WrapperDto,
} from '@finance-os/api-contract/intelligence'
import type { BadgeVariant, StatusTone } from '@finance-os/ui/components'
import { ApiRequestError } from '@/lib/api'
import { shadowKindLabel } from './alpha'
import { ACTION_LABEL, formatDecimal, VENUE_STATUS_VIEW, WRAPPER_LABEL } from './labels'
import { ASSET_CLASS_LABEL } from './settings'

/*
 * Human vocabulary and pure helpers of the household graph explorer. The graph is a read-only
 * projection of the decision journal: nothing here decides, and no figure is computed. The
 * entity index carries names for accounts, venues and instruments only: the other types are
 * named from the web vocabulary, never shown as raw database identifiers when a label exists.
 */

// ---------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------

export type GraphFailure = 'disabled' | 'unavailable' | 'not_found'

/** The answers that mean something to the owner; anything else is a plain failed read. */
export const graphFailureOf = (error: unknown): GraphFailure | null => {
  if (!(error instanceof ApiRequestError)) return null
  if (error.code === 'GRAPH_PROJECTION_DISABLED') return 'disabled'
  if (error.code === 'GRAPH_UNAVAILABLE') return 'unavailable'
  if (error.status === 404) return 'not_found'
  return null
}

// ---------------------------------------------------------------------------
// Search params and instants (no clock: every instant comes from the URL or the API)
// ---------------------------------------------------------------------------

/** The instant format the API accepts (`knownAt`, `from`, `to`). */
const INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/

/** `Type:id`, as the API validates it. */
export const ENTITY_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}:.{1,200}$/

/** An instant from the URL as a UTC ISO string, or `undefined` when unreadable. */
export const normalizeInstant = (value: string): string | undefined => {
  if (!INSTANT_PATTERN.test(value)) return undefined
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined
}

export const GRAPH_HOPS = [1, 2, 3] as const
export type GraphHops = (typeof GRAPH_HOPS)[number]
/** The API's own default distance. */
export const DEFAULT_GRAPH_HOPS: GraphHops = 2

export const CHANGE_WINDOWS = [7, 30, 90, 365] as const
export type ChangeWindowDays = (typeof CHANGE_WINDOWS)[number]
export const DEFAULT_CHANGE_WINDOW: ChangeWindowDays = 30

/** The explorer's search params, as the route validates them. */
export type GraphSearch = {
  knownAt?: string | undefined
  entity?: string | undefined
  hops?: GraphHops | undefined
  days?: ChangeWindowDays | undefined
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * "What changed" ends at the effective instant (the chosen `knownAt`, or the API's own answer
 * when none is chosen) and starts `days` before it. Unknown until that instant is known.
 */
export const changesWindow = ({
  anchor,
  days,
}: {
  anchor: string | undefined
  days: ChangeWindowDays
}) => {
  if (!anchor) return null
  const to = Date.parse(anchor)
  if (!Number.isFinite(to)) return null
  return { from: new Date(to - days * DAY_MS).toISOString(), to: new Date(to).toISOString() }
}

// The product reads dates on the Paris calendar: a chosen day means "known at its end, in Paris".
const PARIS_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

const parisParts = (instant: number) => {
  const parts = Object.fromEntries(
    PARIS_PARTS.formatToParts(instant).map(part => [part.type, part.value])
  )
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    wallClockAsUtc: Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second)
    ),
  }
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** `2026-10-01T07:00:00Z` → `2026-10-01`, the Paris calendar day of an instant. */
export const parisDayOf = (instant: string) => {
  const parsed = Date.parse(instant)
  return Number.isFinite(parsed) ? parisParts(parsed).day : null
}

/** `2026-09-15` → the last second of that day in Paris, as a UTC instant. */
export const endOfParisDay = (day: string) => {
  if (!DAY_PATTERN.test(day)) return null
  const asUtc = Date.parse(`${day}T23:59:59Z`)
  if (!Number.isFinite(asUtc)) return null
  const offset = parisParts(asUtc).wallClockAsUtc - asUtc
  return new Date(asUtc - offset).toISOString()
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

type EpistemicStatus = GraphStatementDto['status']

/** How much a statement can be trusted; a hypothesis or a claim is never shown as a fact. */
export const EPISTEMIC_STATUS_VIEW: Record<EpistemicStatus, { label: string; tone: StatusTone }> = {
  AUTHORITATIVE_FACT: { label: 'Fait de référence', tone: 'neutral' },
  VERIFIED_FACT: { label: 'Fait vérifié', tone: 'neutral' },
  REPORTED_CLAIM: { label: 'Déclaré, non vérifié', tone: 'attention' },
  HYPOTHESIS: { label: 'Hypothèse', tone: 'attention' },
  RETRACTED: { label: 'Rétracté', tone: 'negative' },
  OUTDATED: { label: 'Périmé', tone: 'neutral' },
}

export const CHANGE_KIND_VIEW: Record<
  GraphStatementDto['change'],
  { label: string; badge: BadgeVariant }
> = {
  added: { label: 'Ajouté', badge: 'outline' },
  changed: { label: 'Modifié', badge: 'outline' },
  ended: { label: 'Clos', badge: 'outline' },
  retracted: { label: 'Rétracté', badge: 'warning' },
}

const PREDICATE_LABEL: Record<string, string> = {
  HOLDS: 'détient',
  CUSTODIED_AT: 'conservé chez',
  IS_WRAPPER: 'enveloppe',
  HAS_ASSET_CLASS: 'classe d’actifs',
  HAS_AUTHORIZATION: 'statut réglementaire',
  RECOMMENDS: 'recommande',
  CONCERNS: 'concerne',
  IN_ACCOUNT: 'dans le compte',
}

/** An unknown predicate keeps its meaning in lower case rather than disappearing. */
export const predicateLabel = (predicate: string) =>
  PREDICATE_LABEL[predicate] ?? predicate.toLowerCase().replaceAll('_', ' ')

const METHOD_LABEL: Record<string, string> = {
  ledger: 'Grand livre',
  registry: 'Registre',
  rule: 'Règle du moteur',
  owner: 'Déclaré par vous',
}

export const methodLabel = (method: string) => METHOD_LABEL[method] ?? null

const ENTITY_TYPE_VIEW: Record<string, { one: string; many: string; order: number }> = {
  Account: { one: 'Compte', many: 'Comptes', order: 0 },
  Venue: { one: 'Plateforme', many: 'Plateformes', order: 1 },
  Instrument: { one: 'Instrument', many: 'Instruments', order: 2 },
  Recommendation: { one: 'Recommandation', many: 'Recommandations', order: 3 },
  DecisionEpisode: { one: 'Décision', many: 'Décisions', order: 4 },
  Wrapper: { one: 'Enveloppe', many: 'Enveloppes', order: 5 },
  AssetClass: { one: 'Classe d’actifs', many: 'Classes d’actifs', order: 6 },
  RegulatoryStatus: { one: 'Statut réglementaire', many: 'Statuts réglementaires', order: 7 },
}

export const entityTypeLabel = (type: string) => ENTITY_TYPE_VIEW[type]?.one ?? type

/** A venue without an authorization statement is unknown, never presented as authorized. */
export const venueAuthorizationView = (authorization: string | null) =>
  VENUE_STATUS_VIEW[(authorization ?? 'unknown') as keyof typeof VENUE_STATUS_VIEW] ??
  VENUE_STATUS_VIEW.unknown

export const assetClassLabel = (assetClass: string | null) =>
  assetClass === null
    ? 'Sans classe'
    : (ASSET_CLASS_LABEL[assetClass as keyof typeof ASSET_CLASS_LABEL] ?? assetClass)

export const wrapperLabel = (wrapper: string | null) =>
  wrapper === null ? null : (WRAPPER_LABEL[wrapper as WrapperDto] ?? wrapper)

/** The graph carries quantities as decimal strings, never amounts: `0.05` → `0,05`. */
export const formatQuantity = (quantity: string | null) => {
  if (quantity === null) return null
  const parsed = Number(quantity)
  return Number.isFinite(parsed) ? formatDecimal(parsed, 8) : quantity
}

// ---------------------------------------------------------------------------
// Entity names
// ---------------------------------------------------------------------------

type EntityRef = { type: string; id: string }
type IndexedEntity = GraphStatusDto['entities'][number]

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A generated identifier is shortened to its first block; a readable one is kept. */
const shortId = (id: string) => (UUID_PATTERN.test(id) ? id.slice(0, 8) : id)

const isAction = (value: string | undefined): value is DecisionActionDto =>
  value !== undefined && Object.hasOwn(ACTION_LABEL, value)

/**
 * Names every entity of the graph: the name the journal stated, else the web vocabulary of its
 * type. A recommendation id is `episode:ACTION:account:instrument[:detail]` (engine contract);
 * it is read as its action and the account or instrument it concerns.
 */
export const createEntityNamer = (entities: readonly IndexedEntity[] | undefined) => {
  const byKey = new Map((entities ?? []).map(entity => [entity.key, entity]))
  const instruments = (entities ?? []).filter(entity => entity.type === 'Instrument')
  const nameOf = (type: string, id: string) => byKey.get(`${type}:${id}`)?.name ?? null

  const recommendationName = (id: string) => {
    const [episodeId = '', action, accountId, ...rest] = id.split(':')
    // Meta-comparison candidates: episode:meta:KIND:resource:index (decision engine contract).
    if (action === 'meta' && accountId) {
      const [resource, index] = rest
      const where =
        resource === 'surplus'
          ? 'surplus'
          : resource
            ? (nameOf('Line', resource) ?? resource)
            : null
      const tranche =
        index !== undefined && /^\d+$/.test(index) ? `tranche ${Number(index) + 1}` : null
      return [shadowKindLabel(accountId), where, tranche, `décision ${shortId(episodeId)}`]
        .filter(Boolean)
        .join(', ')
    }
    if (!isAction(action)) return `Recommandation ${shortId(id)}`
    const remainder = rest.join(':')
    const instrument = instruments
      .filter(item => remainder === item.id || remainder.startsWith(`${item.id}:`))
      .sort((left, right) => right.id.length - left.id.length)[0]
    const target = instrument
      ? (instrument.name ?? instrument.id)
      : accountId && accountId !== '-'
        ? (nameOf('Account', accountId) ?? accountId)
        : null
    return `${ACTION_LABEL[action]}${target ? ` ${target}` : ''}, décision ${shortId(episodeId)}`
  }

  return (ref: EntityRef): string => {
    const stated = nameOf(ref.type, ref.id)
    if (stated) return stated
    switch (ref.type) {
      case 'Wrapper':
        return wrapperLabel(ref.id) ?? ref.id
      case 'AssetClass':
        return assetClassLabel(ref.id)
      case 'RegulatoryStatus':
        return venueAuthorizationView(ref.id).label
      case 'DecisionEpisode':
        return `Décision ${shortId(ref.id)}`
      case 'Recommendation':
        return recommendationName(ref.id)
      default:
        return shortId(ref.id)
    }
  }
}

export type EntityNamer = ReturnType<typeof createEntityNamer>

const typeOrder = (type: string) => ENTITY_TYPE_VIEW[type]?.order ?? Number.MAX_SAFE_INTEGER

/** The entity index grouped by type (known types first), each group in alphabetical order. */
export const groupEntitiesByType = (
  entities: readonly IndexedEntity[],
  nameOf: EntityNamer,
  filter = ''
) => {
  const needle = filter.trim().toLocaleLowerCase('fr')
  const groups = new Map<string, Array<{ key: string; label: string }>>()
  for (const entity of entities) {
    const label = nameOf(entity)
    if (needle && !label.toLocaleLowerCase('fr').includes(needle)) continue
    groups.set(entity.type, [...(groups.get(entity.type) ?? []), { key: entity.key, label }])
  }
  return [...groups.entries()]
    .sort(([left], [right]) => typeOrder(left) - typeOrder(right) || left.localeCompare(right))
    .map(([type, items]) => ({
      type,
      label: ENTITY_TYPE_VIEW[type]?.many ?? type,
      items: items.sort((left, right) => left.label.localeCompare(right.label, 'fr')),
    }))
}

/** Reached entities by distance, nearest first. */
export const groupReachByHops = (reach: GraphEntityDto['reach']) => {
  const groups = new Map<number, GraphEntityDto['reach']>()
  for (const item of reach) groups.set(item.hops, [...(groups.get(item.hops) ?? []), item])
  return [...groups.entries()]
    .sort(([left], [right]) => left - right)
    .map(([hops, items]) => ({ hops, items }))
}

/** The statement as subject, predicate and object, with the held quantity when there is one. */
export const statementView = (statement: GraphStatementDto, nameOf: EntityNamer) => {
  const quantity =
    statement.predicate === 'HOLDS' && typeof statement.properties?.quantity === 'string'
      ? formatQuantity(statement.properties.quantity)
      : null
  return {
    subject: nameOf(statement.subject),
    predicate: predicateLabel(statement.predicate),
    object: nameOf(statement.object),
    quantity,
  }
}
