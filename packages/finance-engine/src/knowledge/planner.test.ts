import { describe, expect, it } from 'bun:test'
import {
  entityCatalogOf,
  plannerDocumentText,
  plannerFromPlans,
  validateGraphQueryPlan,
} from './planner'
import { runRetrievalBenchmark, type GoldQuestion, type RetrievalWorld } from './retrieval'

// A SYNTHETIC miniature world (not the seed): two funds, an index, countries, a venue.
const world: RetrievalWorld = {
  entities: [
    { id: 'isin:A', type: 'Instrument', name: 'Fund A', aliases: [] },
    { id: 'isin:B', type: 'Instrument', name: 'Fund B', aliases: [] },
    { id: 'index:w', type: 'Index', name: 'World Index', aliases: [] },
    { id: 'country:IE', type: 'Country', name: 'Ireland', aliases: ['Irlande'] },
    { id: 'lei:m', type: 'LegalEntity', name: 'Manager Ltd', aliases: [] },
    { id: 'commodity:gold', type: 'Commodity', name: 'Gold', aliases: ['or'] },
    { id: 'chokepoint:h', type: 'Chokepoint', name: 'Strait of Hormuz', aliases: ['Ormuz'] },
  ],
  statements: [
    {
      key: 's1',
      subject: { type: 'Instrument', id: 'isin:A' },
      predicate: 'TRACKS',
      object: { type: 'Index', id: 'index:w' },
      measure: null,
      publicAt: '2026-01-01T00:00:00.000Z',
      source: { id: 'src', title: 'Source' },
      quote: null,
    },
    {
      key: 's2',
      subject: { type: 'Instrument', id: 'isin:A' },
      predicate: 'ISSUED_BY',
      object: { type: 'LegalEntity', id: 'lei:m' },
      measure: null,
      publicAt: '2026-01-01T00:00:00.000Z',
      source: { id: 'src', title: 'Source' },
      quote: null,
    },
    {
      key: 's3',
      subject: { type: 'LegalEntity', id: 'lei:m' },
      predicate: 'DOMICILED_IN',
      object: { type: 'Country', id: 'country:IE' },
      measure: null,
      publicAt: '2026-01-01T00:00:00.000Z',
      source: { id: 'src', title: 'Source' },
      quote: null,
    },
  ],
}
const catalog = entityCatalogOf(world)

describe('model planner validation (the ontology decides, never the model)', () => {
  it('accepts plans whose predicates, directions and names fit the ontology', () => {
    expect(
      validateGraphQueryPlan(
        {
          kind: 'subjects',
          predicate: 'ISSUED_BY',
          object: {
            kind: 'subjects',
            predicate: 'DOMICILED_IN',
            object: 'irlande',
            type: 'LegalEntity',
          },
        },
        catalog
      )
    ).toMatchObject({ ok: true })
    expect(
      validateGraphQueryPlan(
        { kind: 'measure', subject: 'Gold', predicate: 'TRANSITS', object: 'Ormuz' },
        catalog
      )
    ).toMatchObject({ ok: true })
  })

  it('rejects unknown predicates, wrong directions, unknown names and malformed plans', () => {
    const errorsOf = (plan: unknown) => {
      const result = validateGraphQueryPlan(plan, catalog)
      return result.ok ? [] : result.errors
    }
    expect(errorsOf({ kind: 'objects', subject: 'Fund A', predicate: 'MANAGES' })).toEqual([
      'predicate outside the ontology: MANAGES',
    ])
    // TRACKS goes from an instrument to an index, not the other way.
    expect(errorsOf({ kind: 'objects', subject: 'World Index', predicate: 'TRACKS' })).toEqual([
      'TRACKS: subject of type Index not allowed',
    ])
    expect(errorsOf({ kind: 'objects', subject: 'Fund Z', predicate: 'TRACKS' })).toEqual([
      'unknown entity: Fund Z',
    ])
    expect(
      errorsOf({ kind: 'measure', subject: 'Fund A', predicate: 'TRACKS', object: 'World Index' })
    ).toEqual(['TRACKS has no measure'])
    expect(errorsOf('Fund A; MATCH (n) DETACH DELETE n')).toEqual([
      'unknown entity: Fund A; MATCH (n) DETACH DELETE n',
    ])
    expect(errorsOf({ kind: 'cypher', query: 'MATCH (n) RETURN n' })).toEqual([
      'unknown plan kind: cypher',
    ])
    expect(errorsOf(null)).toEqual(['plan node is not an object or an entity name'])
  })

  it('plugs precomputed plans into the benchmark; a missing or rejected plan abstains', () => {
    const question: GoldQuestion = {
      id: 'q',
      category: 'multi_hop',
      question: 'Which funds are run from Ireland?',
      asOf: '2026-06-01T00:00:00.000Z',
      answerType: 'Instrument',
      answers: ['isin:A'],
    }
    const plan = validateGraphQueryPlan(
      {
        kind: 'subjects',
        predicate: 'ISSUED_BY',
        object: { kind: 'subjects', predicate: 'DOMICILED_IN', object: 'Ireland' },
      },
      catalog
    )
    const planner = plannerFromPlans(new Map([[question.question, plan.ok ? plan.plan : null]]))
    const graph = runRetrievalBenchmark(world, [question], { planner }).find(
      row => row.engine === 'graph'
    )
    expect(graph).toMatchObject({ abstained: false, f1: 1 })
    const none = runRetrievalBenchmark(world, [question], { planner: plannerFromPlans(new Map()) })
    expect(none.find(row => row.engine === 'graph')?.abstained).toBe(true)
  })

  it('gives the model the predicates, the catalogue and the question as data', () => {
    const text = plannerDocumentText(world, 'Où est domicilié Manager Ltd ?')
    expect(text).toContain('TRACKS: Instrument -> Index')
    expect(text).toContain('Country: Ireland | Irlande')
    expect(text.endsWith('Question: Où est domicilié Manager Ltd ?')).toBe(true)
    // Never the statements or their dates.
    expect(text).not.toContain('2026-01-01')
  })
})
