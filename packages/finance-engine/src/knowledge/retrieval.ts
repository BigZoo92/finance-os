/**
 * GraphRAG versus RAG, measured. The same statements of the world graph are
 * served two ways:
 *
 * - text retrieval (RAG): each statement rendered as a short document (names,
 *   relation, measure, verbatim quote, source) and ranked by BM25 (Robertson &
 *   Zaragoza, "The Probabilistic Relevance Framework: BM25 and Beyond", 2009);
 *   `rag_dated` drops documents published after the question's date;
 * - graph retrieval (GraphRAG): a deterministic query planner turns the
 *   question into a graph query (one or two hops, intersections, a measure),
 *   evaluated on the statements public at the question's date.
 *
 * The router sends a question the planner can parse to the graph and every
 * other one to dated text retrieval. Answers are scored against a gold set
 * written by hand. Text retrieval gets a generous reader: every entity of the
 * expected type found in the retrieved documents (a model reader could do
 * better or worse; `perfectReaderRecall` bounds what any reader could find).
 * The planner is a fixed set of templates, not a language model: its coverage
 * is reported, and an unparsed question is an abstention, never a guess.
 */

export type RetrievalEntity = {
  readonly id: string
  readonly type: string
  readonly name: string
  readonly aliases: readonly string[]
}

export type RetrievalStatement = {
  readonly key: string
  readonly subject: { readonly type: string; readonly id: string }
  readonly predicate: string
  readonly object: { readonly type: string; readonly id: string }
  readonly measure: number | null
  /** When the statement became public (its source's publication). */
  readonly publicAt: string
  readonly source: { readonly id: string; readonly title: string }
  readonly quote: string | null
}

export type RetrievalWorld = {
  readonly entities: readonly RetrievalEntity[]
  readonly statements: readonly RetrievalStatement[]
}

export type GoldCategory =
  | 'lookup'
  | 'list'
  | 'multi_hop'
  | 'temporal'
  | 'provenance'
  | 'negative'
  /** Phrasings written after the planner was frozen: its out-of-sample coverage. */
  | 'held_out'

export type GoldQuestion = {
  readonly id: string
  readonly category: GoldCategory
  readonly question: string
  /** The instant the question is asked at: nothing public later may be used. */
  readonly asOf: string
  /** An entity type, `value` (a measure) or `source`. */
  readonly answerType: string
  /** Entity ids, values (two decimals) or `source:<id>`; empty when the honest answer is none. */
  readonly answers: readonly string[]
}

export type EngineName = 'rag' | 'rag_dated' | 'graph' | 'router'

export type EngineAnswer = {
  readonly answers: readonly string[]
  readonly abstained: boolean
  /** Statements the answer rests on. */
  readonly usedStatements: readonly string[]
  /** For text retrieval: every candidate of the expected type in the retrieved documents. */
  readonly candidates?: readonly string[]
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

export const normalizeText = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9&%.\s-]/g, ' ')
    .replace(/(?<=\D)\.|\.(?=\D|$)/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const STOPWORDS = new Set(
  'a au aux de des du d en et est l la le les ou par pour que qui quel quelle quels quelles sont un une sur se the of in is by to and or was its it as at for on with an'.split(
    ' '
  )
)

export const tokenize = (text: string) =>
  normalizeText(text)
    .split(' ')
    .filter(token => token.length > 0 && !STOPWORDS.has(token))

const PREDICATE_PHRASES: Readonly<Record<string, string>> = {
  DOMICILED_IN: 'est domicilié en / is domiciled in',
  TRACKS: 'suit l’indice / tracks the index',
  ISSUED_BY: 'est géré ou émis par la société de gestion / is managed or issued by',
  DENOMINATED_IN: 'est libellé en devise / is denominated in',
  ELIGIBLE_IN: 'est éligible au / is eligible in',
  HAS_LISTING: 'est coté sous / has the listing',
  LISTED_ON: 'se négocie sur la place / is listed on',
  EXPOSED_TO: 'est exposé à / is exposed to',
  TRANSITS: 'transite par / transits through',
}

const namesOf = (
  entities: ReadonlyMap<string, RetrievalEntity>,
  ref: { type: string; id: string }
) => {
  const entity = entities.get(ref.id)
  return entity ? [entity.name, ...entity.aliases].join(' / ') : ref.id
}

/** The document a statement becomes for text retrieval. */
export const renderStatement = (
  statement: RetrievalStatement,
  entities: ReadonlyMap<string, RetrievalEntity>
) =>
  [
    `${namesOf(entities, statement.subject)} ${PREDICATE_PHRASES[statement.predicate] ?? statement.predicate} ${namesOf(entities, statement.object)}`,
    statement.measure === null ? '' : `part / share : ${Math.round(statement.measure * 100)} %`,
    statement.quote ?? '',
    `Source : ${statement.source.title}`,
  ]
    .filter(Boolean)
    .join('. ')

export type Bm25Index = {
  readonly search: (query: string, k: number) => Array<{ index: number; score: number }>
}

/** BM25 with k1 = 1.2, b = 0.75 and the probabilistic idf, floored at zero. */
export const createBm25Index = (documents: readonly string[]): Bm25Index => {
  const tokens = documents.map(tokenize)
  const lengths = tokens.map(row => row.length)
  const average = lengths.reduce((sum, value) => sum + value, 0) / Math.max(1, lengths.length)
  const frequency = new Map<string, number>()
  for (const row of tokens) {
    for (const term of new Set(row)) frequency.set(term, (frequency.get(term) ?? 0) + 1)
  }
  const counts = tokens.map(row => {
    const map = new Map<string, number>()
    for (const term of row) map.set(term, (map.get(term) ?? 0) + 1)
    return map
  })
  const idf = (term: string) => {
    const n = frequency.get(term) ?? 0
    return Math.max(0, Math.log((documents.length - n + 0.5) / (n + 0.5) + 1))
  }
  return {
    search: (query, k) => {
      const terms = [...new Set(tokenize(query))]
      return counts
        .map((map, index) => {
          let score = 0
          for (const term of terms) {
            const f = map.get(term) ?? 0
            if (f === 0) continue
            score +=
              (idf(term) * f * 2.2) /
              (f + 1.2 * (1 - 0.75 + (0.75 * (lengths[index] ?? 0)) / average))
          }
          return { index, score }
        })
        .filter(row => row.score > 0)
        .sort((left, right) => right.score - left.score || left.index - right.index)
        .slice(0, k)
    },
  }
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

/**
 * A graph query: one or two hops, an intersection or a measure, whose string
 * leaves name entities. Any planner may produce it (the templates below, or a
 * language model asked for this JSON and validated against the ontology).
 */
export type GraphQueryPlan = Plan

type Plan =
  | { kind: 'objects'; subject: Plan | string; predicate: string; type?: string }
  | { kind: 'subjects'; predicate: string; object: Plan | string; type?: string }
  | { kind: 'and'; left: Plan; right: Plan }
  | { kind: 'measure'; subject: string; predicate: string; object: string }

const ARTICLE = String.raw`(?:le |la |les |l |du |de la |des )?`
const PLACE = String.raw`(?:au |en |aux )`

/** Question templates of the planner, most specific first; each slot names one entity. */
const TEMPLATES: ReadonlyArray<{ pattern: RegExp; plan: (slots: string[]) => Plan }> = [
  {
    pattern: new RegExp(`^quels fonds eligibles au pea suivent ${ARTICLE}(.+)$`),
    plan: ([index = '']) => ({
      kind: 'and',
      left: { kind: 'subjects', predicate: 'TRACKS', object: index },
      right: { kind: 'subjects', predicate: 'ELIGIBLE_IN', object: 'pea' },
    }),
  },
  {
    pattern: new RegExp(
      `^sur quelles places de cotation se negocient les fonds qui suivent ${ARTICLE}(.+)$`
    ),
    plan: ([index = '']) => ({
      kind: 'objects',
      predicate: 'LISTED_ON',
      subject: {
        kind: 'objects',
        predicate: 'HAS_LISTING',
        subject: { kind: 'subjects', predicate: 'TRACKS', object: index },
      },
    }),
  },
  {
    pattern: new RegExp(
      `^quels fonds sont geres par une societe de gestion domiciliee ${PLACE}(.+)$`
    ),
    plan: ([country = '']) => ({
      kind: 'subjects',
      predicate: 'ISSUED_BY',
      object: { kind: 'subjects', predicate: 'DOMICILED_IN', object: country, type: 'LegalEntity' },
    }),
  },
  {
    pattern: new RegExp(
      `^quels fonds sont exposes a une matiere premiere qui transite par ${ARTICLE}(.+)$`
    ),
    plan: ([chokepoint = '']) => ({
      kind: 'subjects',
      predicate: 'EXPOSED_TO',
      object: { kind: 'subjects', predicate: 'TRANSITS', object: chokepoint },
    }),
  },
  {
    pattern: new RegExp(
      `^(?:que savait on de la part|quelle part) ${ARTICLE}(.+?) (?:qui transite|transitait) par ${ARTICLE}(.+?)(?: selon les sources connues)?$`
    ),
    plan: ([commodity = '', chokepoint = '']) => ({
      kind: 'measure',
      subject: commodity,
      predicate: 'TRANSITS',
      object: chokepoint,
    }),
  },
  {
    pattern: new RegExp(`^par quels points de passage savait on que transite ${ARTICLE}(.+)$`),
    plan: ([commodity = '']) => ({ kind: 'objects', subject: commodity, predicate: 'TRANSITS' }),
  },
  {
    pattern: /^ou est domicilie(?:e)? (?:le fonds |la societe de gestion )?(.+)$/,
    plan: ([entity = '']) => ({ kind: 'objects', subject: entity, predicate: 'DOMICILED_IN' }),
  },
  {
    pattern: /^quel indice suit (?:le fonds )?(.+)$/,
    plan: ([fund = '']) => ({ kind: 'objects', subject: fund, predicate: 'TRACKS' }),
  },
  {
    pattern: /^qui gere (?:le fonds )?(.+)$/,
    plan: ([fund = '']) => ({ kind: 'objects', subject: fund, predicate: 'ISSUED_BY' }),
  },
  {
    pattern: /^dans quelle devise est libelle (?:le fonds )?(.+)$/,
    plan: ([fund = '']) => ({ kind: 'objects', subject: fund, predicate: 'DENOMINATED_IN' }),
  },
  {
    pattern: new RegExp(`^quels fonds suivent ${ARTICLE}(.+)$`),
    plan: ([index = '']) => ({ kind: 'subjects', predicate: 'TRACKS', object: index }),
  },
  {
    pattern: new RegExp(`^quels fonds sont domicilies ${PLACE}(.+)$`),
    plan: ([country = '']) => ({
      kind: 'subjects',
      predicate: 'DOMICILED_IN',
      object: country,
      type: 'Instrument',
    }),
  },
  {
    pattern: /^quels fonds sont eligibles au (pea)$/,
    plan: ([wrapper = '']) => ({ kind: 'subjects', predicate: 'ELIGIBLE_IN', object: wrapper }),
  },
  {
    pattern: /^quels fonds sont geres par (.+)$/,
    plan: ([manager = '']) => ({ kind: 'subjects', predicate: 'ISSUED_BY', object: manager }),
  },
  {
    pattern: new RegExp(`^quels fonds sont exposes a ${ARTICLE}(.+)$`),
    plan: ([target = '']) => ({ kind: 'subjects', predicate: 'EXPOSED_TO', object: target }),
  },
  {
    pattern: new RegExp(`^quelles matieres premieres transitent par ${ARTICLE}(.+)$`),
    plan: ([chokepoint = '']) => ({ kind: 'subjects', predicate: 'TRANSITS', object: chokepoint }),
  },
]

/** Question text without its date prefix (`Au 1er janvier 2025, …`) and final punctuation. */
const questionBody = (question: string) =>
  normalizeText(question.replace(/[?！!]+\s*$/, '')).replace(/^au [^,]*? \d{4} /, '')

export const planQuestion = (question: string): Plan | null => {
  const body = questionBody(question)
  for (const template of TEMPLATES) {
    const match = body.match(template.pattern)
    if (match) return template.plan(match.slice(1).map(slot => slot.trim()))
  }
  return null
}

export type QueryPlanner = (question: string) => GraphQueryPlan | null

const createGraphEngine = (world: RetrievalWorld, planner: QueryPlanner) => {
  const byName = new Map<string, string[]>()
  for (const entity of world.entities) {
    for (const name of [entity.name, ...entity.aliases]) {
      const key = normalizeText(name)
      byName.set(key, [...new Set([...(byName.get(key) ?? []), entity.id])])
    }
  }
  const typeOf = new Map(world.entities.map(entity => [entity.id, entity.type]))
  const resolve = (slot: string) => byName.get(normalizeText(slot)) ?? []

  return (question: GoldQuestion): EngineAnswer => {
    const plan = planner(question.question)
    if (!plan) return { answers: [], abstained: true, usedStatements: [] }
    const asOf = Date.parse(question.asOf)
    const known = world.statements.filter(statement => Date.parse(statement.publicAt) <= asOf)
    const used = new Set<string>()
    let unresolved = false
    const ids = (node: Plan | string): Set<string> => {
      if (typeof node === 'string') {
        const found = resolve(node)
        if (found.length === 0) unresolved = true
        return new Set(found)
      }
      if (node.kind === 'and') {
        const right = ids(node.right)
        return new Set([...ids(node.left)].filter(id => right.has(id)))
      }
      if (node.kind === 'measure') return new Set()
      const result = new Set<string>()
      if (node.kind === 'objects') {
        const subjects = ids(node.subject)
        for (const statement of known) {
          if (statement.predicate !== node.predicate || !subjects.has(statement.subject.id))
            continue
          if (node.type && statement.object.type !== node.type) continue
          used.add(statement.key)
          result.add(statement.object.id)
        }
      } else {
        const objects = ids(node.object)
        for (const statement of known) {
          if (statement.predicate !== node.predicate || !objects.has(statement.object.id)) continue
          if (
            node.type &&
            (typeOf.get(statement.subject.id) ?? statement.subject.type) !== node.type
          )
            continue
          used.add(statement.key)
          result.add(statement.subject.id)
        }
      }
      return result
    }
    if (plan.kind === 'measure') {
      const subjects = new Set(resolve(plan.subject))
      const objects = new Set(resolve(plan.object))
      if (subjects.size === 0 || objects.size === 0) {
        return { answers: [], abstained: true, usedStatements: [] }
      }
      const found = known.filter(
        statement =>
          statement.predicate === plan.predicate &&
          subjects.has(statement.subject.id) &&
          objects.has(statement.object.id) &&
          statement.measure !== null
      )
      return {
        answers: [...new Set(found.map(statement => (statement.measure as number).toFixed(2)))],
        abstained: false,
        usedStatements: found.map(statement => statement.key),
      }
    }
    const answers = [...ids(plan)].sort()
    // A slot naming nothing known is a failed parse, not an empty answer.
    if (unresolved) return { answers: [], abstained: true, usedStatements: [] }
    return { answers, abstained: false, usedStatements: [...used] }
  }
}

const createTextEngine = (world: RetrievalWorld, options: { k: number; dated: boolean }) => {
  const entities = new Map(world.entities.map(entity => [entity.id, entity]))
  const documents = world.statements.map(statement => renderStatement(statement, entities))
  const index = createBm25Index(documents)
  const typeOf = (ref: { type: string; id: string }) => entities.get(ref.id)?.type ?? ref.type
  return (question: GoldQuestion): EngineAnswer => {
    const asOf = Date.parse(question.asOf)
    const hits = index
      .search(question.question, options.dated ? world.statements.length : options.k)
      .map(hit => world.statements[hit.index] as RetrievalStatement)
      .filter(statement => !options.dated || Date.parse(statement.publicAt) <= asOf)
      .slice(0, options.k)
    if (question.answerType === 'value' || question.answerType === 'source') {
      const valueOf = (statement: RetrievalStatement) =>
        question.answerType === 'value'
          ? statement.measure === null
            ? null
            : statement.measure.toFixed(2)
          : `source:${statement.source.id}`
      const candidates = hits.map(valueOf).filter((value): value is string => value !== null)
      const top = hits.find(statement => valueOf(statement) !== null)
      return {
        answers: top ? [valueOf(top) as string] : [],
        abstained: false,
        usedStatements: top ? [top.key] : [],
        candidates: [...new Set(candidates)],
      }
    }
    const found = new Map<string, string>()
    for (const statement of hits) {
      for (const ref of [statement.subject, statement.object]) {
        if (typeOf(ref) === question.answerType && !found.has(ref.id))
          found.set(ref.id, statement.key)
      }
    }
    const answers = [...found.keys()].sort()
    return {
      answers,
      abstained: false,
      usedStatements: [...new Set(found.values())],
      candidates: answers,
    }
  }
}

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

export type QuestionResult = {
  readonly id: string
  readonly category: GoldCategory
  readonly engine: EngineName
  readonly answers: readonly string[]
  readonly abstained: boolean
  readonly precision: number
  readonly recall: number
  readonly f1: number
  /** The answer rests on a statement published after the question's date. */
  readonly lookAhead: boolean
  /** Share of the gold answers present anywhere in the retrieved documents (text engines). */
  readonly perfectReaderRecall: number | null
}

/** Set F1; an empty gold set is answered correctly only by an empty, non-abstaining answer. */
export const scoreAnswer = (
  gold: readonly string[],
  answer: Pick<EngineAnswer, 'answers' | 'abstained'>
) => {
  if (answer.abstained) return { precision: 0, recall: 0, f1: 0 }
  if (gold.length === 0) {
    const right = answer.answers.length === 0 ? 1 : 0
    return { precision: right, recall: right, f1: right }
  }
  const hits = answer.answers.filter(item => gold.includes(item)).length
  const precision = answer.answers.length === 0 ? 0 : hits / answer.answers.length
  const recall = hits / gold.length
  return {
    precision,
    recall,
    f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
  }
}

export const runRetrievalBenchmark = (
  world: RetrievalWorld,
  gold: readonly GoldQuestion[],
  options: {
    k?: number
    /** Defaults to the template planner. */
    planner?: QueryPlanner
  } = {}
): QuestionResult[] => {
  const k = options.k ?? 10
  const publicAt = new Map(world.statements.map(statement => [statement.key, statement.publicAt]))
  const engines: Record<Exclude<EngineName, 'router'>, (question: GoldQuestion) => EngineAnswer> = {
    rag: createTextEngine(world, { k, dated: false }),
    rag_dated: createTextEngine(world, { k, dated: true }),
    graph: createGraphEngine(world, options.planner ?? planQuestion),
  }
  const results: QuestionResult[] = []
  for (const question of gold) {
    const answered: Record<EngineName, EngineAnswer> = {
      rag: engines.rag(question),
      rag_dated: engines.rag_dated(question),
      graph: engines.graph(question),
      router: { answers: [], abstained: true, usedStatements: [] },
    }
    // The router: the graph when the planner parsed the question, dated text otherwise.
    answered.router = answered.graph.abstained ? answered.rag_dated : answered.graph
    for (const engine of ['rag', 'rag_dated', 'graph', 'router'] as const) {
      const answer = answered[engine]
      const score = scoreAnswer(question.answers, answer)
      const candidates = answer.candidates
      results.push({
        id: question.id,
        category: question.category,
        engine,
        answers: answer.answers,
        abstained: answer.abstained,
        ...score,
        lookAhead: answer.usedStatements.some(
          key => Date.parse(publicAt.get(key) ?? question.asOf) > Date.parse(question.asOf)
        ),
        perfectReaderRecall:
          candidates === undefined || question.answers.length === 0
            ? null
            : question.answers.filter(item => candidates.includes(item)).length /
              question.answers.length,
      })
    }
  }
  return results
}

export type EngineSummary = {
  readonly engine: EngineName
  readonly questions: number
  readonly meanF1: number
  readonly exact: number
  readonly abstentions: number
  readonly lookAheadAnswers: number
  readonly byCategory: Readonly<Record<string, number>>
}

export const summarizeRetrieval = (results: readonly QuestionResult[]): EngineSummary[] =>
  (['rag', 'rag_dated', 'graph', 'router'] as const).map(engine => {
    const rows = results.filter(row => row.engine === engine)
    const byCategory: Record<string, number> = {}
    for (const category of new Set(rows.map(row => row.category))) {
      const members = rows.filter(row => row.category === category)
      byCategory[category] = members.reduce((sum, row) => sum + row.f1, 0) / members.length
    }
    return {
      engine,
      questions: rows.length,
      meanF1: rows.reduce((sum, row) => sum + row.f1, 0) / Math.max(1, rows.length),
      exact: rows.filter(row => row.f1 === 1).length,
      abstentions: rows.filter(row => row.abstained).length,
      lookAheadAnswers: rows.filter(row => row.lookAhead).length,
      byCategory,
    }
  })
