/**
 * Ontology of the temporal knowledge graph (alphafabric/01_DESIGN.md AF-07).
 * Three partitions share one assertion journal:
 * - `household`: the owner's accounts, holdings and decisions (ledger, owner);
 * - `world`: facts from authoritative or deterministic sources, and claims
 *   promoted by the deterministic rules of `promotion.ts`;
 * - `research`: quarantine — every LLM extraction lands here first and never
 *   becomes a fact by itself.
 * Every predicate declares its domain, range, cardinality and the methods
 * allowed to assert it directly into `world`.
 */

export const ONTOLOGY_VERSION = 'world-1'

export type GraphPartitionName = 'household' | 'world' | 'research'

export const NODE_TYPES = [
  // Economic world
  'LegalEntity',
  'Instrument',
  'Listing',
  'FundShareClass',
  'Venue',
  'Country',
  'Currency',
  'Commodity',
  'Industry',
  'SupplyChainNode',
  'Chokepoint',
  'Regulator',
  'Person',
  'Index',
  // Knowledge and reasoning
  'Event',
  'Episode',
  'Claim',
  'Evidence',
  'Thesis',
  'Assumption',
  'Signal',
  'Forecast',
  'Scenario',
  'Regime',
  // Household (projection of the ledger and decisions)
  'Account',
  'Wrapper',
  'AssetClass',
  'RegulatoryStatus',
  'DecisionEpisode',
  'Recommendation',
] as const

export type NodeType = (typeof NODE_TYPES)[number]

export type AssertionMethod =
  | 'registry'
  | 'ledger'
  | 'owner'
  | 'curated'
  | 'rule'
  | 'issuer_file'
  | 'parser'
  | 'llm_extraction'

/** Methods whose output is authoritative or deterministic: allowed straight into `world`. */
export const AUTHORITATIVE_METHODS: readonly AssertionMethod[] = [
  'registry',
  'ledger',
  'owner',
  'curated',
  'rule',
  'issuer_file',
  'parser',
]

export type PredicateSpec = {
  readonly domain: readonly NodeType[]
  readonly range: readonly NodeType[]
  /** One object per subject at any valid instant: two different objects contradict. */
  readonly functional: boolean
  /** Numeric property compared across sources (e.g. a holding weight). */
  readonly measure?: string
  readonly description: string
}

const ENTITY_LIKE: readonly NodeType[] = ['LegalEntity', 'Instrument', 'Index', 'FundShareClass']
const EXPOSURE_TARGETS: readonly NodeType[] = [
  'Country',
  'Currency',
  'Commodity',
  'Industry',
  'Chokepoint',
  'LegalEntity',
]
const REASONING: readonly NodeType[] = ['Claim', 'Thesis', 'Assumption', 'Forecast', 'Signal']

export const PREDICATES: Readonly<Record<string, PredicateSpec>> = {
  ISSUED_BY: {
    domain: ['Instrument', 'FundShareClass'],
    range: ['LegalEntity'],
    functional: true,
    description: 'émetteur ou gestionnaire',
  },
  SHARE_CLASS_OF: {
    domain: ['FundShareClass'],
    range: ['Instrument'],
    functional: true,
    description: 'part d’un fonds',
  },
  HAS_LISTING: {
    domain: ['Instrument'],
    range: ['Listing'],
    functional: false,
    description: 'cotation',
  },
  LISTED_ON: {
    domain: ['Listing'],
    range: ['Venue'],
    functional: true,
    description: 'place de cotation',
  },
  TRACKS: {
    domain: ['Instrument'],
    range: ['Index'],
    functional: true,
    description: 'indice répliqué',
  },
  HOLDS: {
    domain: ['Account', 'Instrument', 'LegalEntity'],
    range: ['Instrument', 'LegalEntity'],
    functional: false,
    measure: 'weight',
    description: 'détention (poids ou quantité)',
  },
  OWNS: {
    domain: ['LegalEntity', 'Person'],
    range: ['LegalEntity'],
    functional: false,
    measure: 'stake',
    description: 'participation',
  },
  DOMICILED_IN: {
    domain: ['LegalEntity', 'Instrument', 'Venue'],
    range: ['Country'],
    functional: true,
    description: 'domicile juridique',
  },
  OPERATES_IN: {
    domain: ['LegalEntity'],
    range: ['Country', 'Industry'],
    functional: false,
    measure: 'share',
    description: 'activité',
  },
  BELONGS_TO_INDUSTRY: {
    domain: ['LegalEntity'],
    range: ['Industry'],
    functional: true,
    description: 'secteur principal',
  },
  SUPPLIES: {
    domain: ['LegalEntity', 'SupplyChainNode'],
    range: ['LegalEntity', 'SupplyChainNode'],
    functional: false,
    measure: 'share',
    description: 'fournisseur de',
  },
  CUSTOMER_OF: {
    domain: ['LegalEntity'],
    range: ['LegalEntity'],
    functional: false,
    measure: 'share',
    description: 'client de',
  },
  DEPENDS_ON: {
    domain: ['LegalEntity', 'SupplyChainNode', 'Industry', 'Country'],
    range: ['Commodity', 'Chokepoint', 'SupplyChainNode', 'LegalEntity'],
    functional: false,
    measure: 'share',
    description: 'dépendance',
  },
  TRANSITS: {
    domain: ['Commodity'],
    range: ['Chokepoint'],
    functional: false,
    measure: 'share',
    description: 'part du flux mondial transitant',
  },
  EXPOSED_TO: {
    domain: [...ENTITY_LIKE, 'Account', 'Industry'],
    range: EXPOSURE_TARGETS,
    functional: false,
    measure: 'weight',
    description: 'exposition économique',
  },
  DENOMINATED_IN: {
    domain: ['Instrument', 'Account'],
    range: ['Currency'],
    functional: true,
    description: 'devise',
  },
  COMPETES_WITH: {
    domain: ['LegalEntity'],
    range: ['LegalEntity'],
    functional: false,
    description: 'concurrent',
  },
  CORRELATED_WITH: {
    domain: ['Instrument', 'Index'],
    range: ['Instrument', 'Index'],
    functional: false,
    measure: 'correlation',
    description: 'corrélation mesurée',
  },
  AFFECTS: {
    domain: ['Event'],
    range: [...ENTITY_LIKE, 'Country', 'Commodity', 'Industry', 'Chokepoint', 'Venue', 'Currency'],
    functional: false,
    description: 'événement touchant',
  },
  SUPPORTS: {
    domain: ['Evidence', 'Claim', 'Event'],
    range: REASONING,
    functional: false,
    description: 'soutient',
  },
  CONTRADICTS: {
    domain: ['Evidence', 'Claim', 'Event'],
    range: REASONING,
    functional: false,
    description: 'contredit',
  },
  INVALIDATES: {
    domain: ['Event', 'Claim', 'Evidence'],
    range: ['Thesis', 'Assumption', 'Forecast'],
    functional: false,
    description: 'invalide',
  },
  SUCCESSOR_OF: {
    domain: ['LegalEntity', 'Instrument'],
    range: ['LegalEntity', 'Instrument'],
    functional: true,
    description: 'successeur (fusion, changement de code)',
  },
  ELIGIBLE_IN: {
    domain: ['Instrument'],
    range: ['Wrapper'],
    functional: false,
    description: 'éligible à une enveloppe',
  },
  DERIVED_FROM: {
    domain: ['Signal', 'Forecast', 'Claim', 'Thesis'],
    range: ['Evidence', 'Episode', 'Forecast', 'Signal', 'Claim'],
    functional: false,
    description: 'provenance',
  },
  REGULATED_BY: {
    domain: ['Venue', 'LegalEntity'],
    range: ['Regulator'],
    functional: false,
    description: 'superviseur',
  },
  // Household predicates (intelligence/v1 journal).
  IS_WRAPPER: {
    domain: ['Account'],
    range: ['Wrapper'],
    functional: true,
    description: 'enveloppe du compte',
  },
  CUSTODIED_AT: {
    domain: ['Account'],
    range: ['Venue'],
    functional: true,
    description: 'teneur de compte',
  },
  HAS_ASSET_CLASS: {
    domain: ['Instrument'],
    range: ['AssetClass'],
    functional: true,
    description: 'classe d’actifs',
  },
  HAS_AUTHORIZATION: {
    domain: ['Venue', 'Instrument', 'LegalEntity'],
    range: ['RegulatoryStatus'],
    functional: true,
    description: 'statut réglementaire',
  },
  RECOMMENDS: {
    domain: ['DecisionEpisode'],
    range: ['Recommendation'],
    functional: false,
    description: 'recommandation de l’épisode',
  },
  CONCERNS: {
    domain: ['Recommendation'],
    range: ['Instrument'],
    functional: false,
    description: 'instrument visé',
  },
  IN_ACCOUNT: {
    domain: ['Recommendation'],
    range: ['Account'],
    functional: true,
    description: 'compte visé',
  },
}

export type AssertionCandidate = {
  readonly subjectType: string
  readonly predicate: string
  readonly objectType: string
  readonly partition: GraphPartitionName
  readonly method: AssertionMethod
  readonly status: string
}

export type OntologyViolation =
  | 'unknown_predicate'
  | 'unknown_subject_type'
  | 'unknown_object_type'
  | 'domain'
  | 'range'
  | 'llm_outside_research'
  | 'fact_status_in_research'

const isNodeType = (value: string): value is NodeType =>
  (NODE_TYPES as readonly string[]).includes(value)

/**
 * Validates a statement before it is journaled. An LLM extraction can only
 * enter `research`; `world` takes authoritative methods or a promotion (a new
 * version written by `promotion.ts`, flagged by `promoted: true`).
 */
export const validateAssertion = (
  candidate: AssertionCandidate,
  options: { promoted?: boolean } = {}
): OntologyViolation[] => {
  const violations: OntologyViolation[] = []
  const spec = PREDICATES[candidate.predicate]
  if (!spec) violations.push('unknown_predicate')
  if (!isNodeType(candidate.subjectType)) violations.push('unknown_subject_type')
  if (!isNodeType(candidate.objectType)) violations.push('unknown_object_type')
  if (spec && isNodeType(candidate.subjectType) && !spec.domain.includes(candidate.subjectType)) {
    violations.push('domain')
  }
  if (spec && isNodeType(candidate.objectType) && !spec.range.includes(candidate.objectType)) {
    violations.push('range')
  }
  if (
    candidate.method === 'llm_extraction' &&
    candidate.partition !== 'research' &&
    !options.promoted
  ) {
    violations.push('llm_outside_research')
  }
  if (
    candidate.partition === 'research' &&
    (candidate.status === 'AUTHORITATIVE_FACT' || candidate.status === 'VERIFIED_FACT')
  ) {
    violations.push('fact_status_in_research')
  }
  return violations
}
