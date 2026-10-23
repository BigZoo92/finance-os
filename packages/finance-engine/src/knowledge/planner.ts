import { NODE_TYPES, PREDICATES } from './ontology'
import {
  normalizeText,
  type GraphQueryPlan,
  type QueryPlanner,
  type RetrievalWorld,
} from './retrieval'

/**
 * A language-model query planner for the GraphRAG engine, kept honest by the ontology: the model
 * (task `graph_query_plan` of `@finance-os/ai/extraction`, through the model router: cache,
 * budget, cost log) only proposes a `GraphQueryPlan` (JSON); the plan is validated here before
 * anything runs
 * (known predicates, domain and range, entity names that resolve in the world, bounded depth),
 * and an invalid plan is an abstention, never a guess. The model never sees answers, dates or
 * statements: only the grammar, the predicates and the catalogue of entity names.
 *
 * The planner interface of `runRetrievalBenchmark` is synchronous, so plans are obtained first
 * (one model call per question) and served from a map (`plannerFromPlans`).
 */

export const MODEL_PLANNER_VERSION = 'graph-plan-llm-v2'

/** Predicates a plan may use: the relations the retrieval world states. */
export const PLANNER_PREDICATES = [
  'DOMICILED_IN',
  'TRACKS',
  'ISSUED_BY',
  'DENOMINATED_IN',
  'ELIGIBLE_IN',
  'HAS_LISTING',
  'LISTED_ON',
  'EXPOSED_TO',
  'TRANSITS',
] as const

const MAX_DEPTH = 4

/** The entity names a plan may use, as the graph engine resolves them (normalised text). */
export const entityCatalogOf = (world: RetrievalWorld) => {
  const byName = new Map<string, Set<string>>()
  for (const entity of world.entities) {
    for (const name of [entity.name, ...entity.aliases]) {
      const key = normalizeText(name)
      byName.set(key, new Set([...(byName.get(key) ?? []), entity.type]))
    }
  }
  return byName
}

/** The catalogue the model reads: one line per entity, `Type: name | alias | …`. */
export const catalogText = (world: RetrievalWorld) =>
  world.entities
    .map(entity => `${entity.type}: ${[entity.name, ...entity.aliases].join(' | ')}`)
    .sort()
    .join('\n')

/** The predicates the model reads, with domain, range and measure. */
export const predicateText = () =>
  PLANNER_PREDICATES.map(name => {
    const spec = PREDICATES[name]
    return `${name}: ${spec?.domain.join('|')} -> ${spec?.range.join('|')}${spec?.measure ? ` (measure: ${spec.measure})` : ''} — ${spec?.description}`
  }).join('\n')

export type PlanValidation =
  | { ok: true; plan: GraphQueryPlan }
  | { ok: false; errors: readonly string[] }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Validates a proposed plan against the ontology and the entity catalogue. Types flow through the
 * plan: a literal names entities of known types, a hop yields the predicate's range (or domain),
 * an intersection the common types; every hop must accept what it is given.
 */
export const validateGraphQueryPlan = (
  raw: unknown,
  catalog: ReadonlyMap<string, ReadonlySet<string>>
): PlanValidation => {
  const errors: string[] = []
  const typesOf = (node: unknown, depth: number): Set<string> => {
    if (depth > MAX_DEPTH) {
      errors.push('plan too deep')
      return new Set()
    }
    if (typeof node === 'string') {
      const types = catalog.get(normalizeText(node))
      if (!types) errors.push(`unknown entity: ${node.slice(0, 80)}`)
      return new Set(types ?? [])
    }
    if (!isRecord(node)) {
      errors.push('plan node is not an object or an entity name')
      return new Set()
    }
    const predicate = typeof node.predicate === 'string' ? node.predicate : ''
    const spec = (PLANNER_PREDICATES as readonly string[]).includes(predicate)
      ? PREDICATES[predicate]
      : undefined
    if (node.kind === 'and') {
      const left = typesOf(node.left, depth + 1)
      const right = typesOf(node.right, depth + 1)
      const common = new Set([...left].filter(type => right.has(type)))
      if (left.size > 0 && right.size > 0 && common.size === 0) errors.push('and: disjoint types')
      return common
    }
    if (node.kind !== 'objects' && node.kind !== 'subjects' && node.kind !== 'measure') {
      errors.push(`unknown plan kind: ${String(node.kind).slice(0, 20)}`)
      return new Set()
    }
    if (!spec) {
      errors.push(`predicate outside the ontology: ${predicate.slice(0, 40)}`)
      return new Set()
    }
    const filter = node.type
    if (filter !== undefined && !(NODE_TYPES as readonly unknown[]).includes(filter)) {
      errors.push(`unknown type filter: ${JSON.stringify(filter).slice(0, 40)}`)
    }
    const accepts = (given: Set<string>, allowed: readonly string[], role: string) => {
      if (given.size > 0 && ![...given].some(type => allowed.includes(type))) {
        errors.push(`${predicate}: ${role} of type ${[...given].join('|')} not allowed`)
      }
    }
    if (node.kind === 'measure') {
      if (!spec.measure) errors.push(`${predicate} has no measure`)
      if (typeof node.subject !== 'string' || typeof node.object !== 'string') {
        errors.push('measure: subject and object must be entity names')
        return new Set()
      }
      accepts(typesOf(node.subject, depth + 1), spec.domain, 'subject')
      accepts(typesOf(node.object, depth + 1), spec.range, 'object')
      return new Set()
    }
    if (node.kind === 'objects') {
      accepts(typesOf(node.subject, depth + 1), spec.domain, 'subject')
      const range = typeof filter === 'string' ? [filter] : [...spec.range]
      return new Set(range)
    }
    accepts(typesOf(node.object, depth + 1), spec.range, 'object')
    const domain = typeof filter === 'string' ? [filter] : [...spec.domain]
    return new Set(domain)
  }
  typesOf(raw, 0)
  return errors.length === 0
    ? { ok: true, plan: raw as GraphQueryPlan }
    : { ok: false, errors: [...new Set(errors)] }
}

/**
 * What the model reads besides its fixed instructions (the `graph_query_plan` task of
 * `@finance-os/ai/extraction`): the predicates with their domain and range, the entity catalogue
 * and the question, all data.
 */
export const plannerDocumentText = (world: RetrievalWorld, question: string) =>
  [
    'Predicates (domain -> range):',
    predicateText(),
    '',
    'Entity catalogue (Type: name | aliases):',
    catalogText(world),
    '',
    `Question: ${question}`,
  ].join('\n')

/** The synchronous planner of precomputed plans: unknown or rejected questions abstain. */
export const plannerFromPlans =
  (plans: ReadonlyMap<string, GraphQueryPlan | null>): QueryPlanner =>
  question =>
    plans.get(question) ?? null
