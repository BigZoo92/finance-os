import { describe, expect, it } from 'bun:test'
import {
  createBm25Index,
  planQuestion,
  runRetrievalBenchmark,
  scoreAnswer,
  summarizeRetrieval,
  type GoldQuestion,
  type RetrievalWorld,
} from './retrieval'

const source = { id: 'src', title: 'A source' }
const world: RetrievalWorld = {
  entities: [
    { id: 'isin:A', type: 'Instrument', name: 'Alpha World Fund', aliases: [] },
    { id: 'isin:B', type: 'Instrument', name: 'Beta World Fund', aliases: [] },
    { id: 'index:w', type: 'Index', name: 'World Index', aliases: [] },
    { id: 'country:IE', type: 'Country', name: 'Ireland', aliases: ['Irlande'] },
    { id: 'commodity:oil', type: 'Commodity', name: 'Oil', aliases: ['pétrole'] },
    { id: 'chokepoint:h', type: 'Chokepoint', name: 'Strait of Hormuz', aliases: ['Ormuz'] },
  ],
  statements: [
    {
      key: 's1',
      subject: { type: 'Instrument', id: 'isin:A' },
      predicate: 'TRACKS',
      object: { type: 'Index', id: 'index:w' },
      measure: null,
      publicAt: '2020-01-01T00:00:00.000Z',
      source,
      quote: null,
    },
    {
      key: 's2',
      subject: { type: 'Instrument', id: 'isin:B' },
      predicate: 'DOMICILED_IN',
      object: { type: 'Country', id: 'country:IE' },
      measure: null,
      publicAt: '2020-01-01T00:00:00.000Z',
      source,
      quote: null,
    },
    {
      key: 's3',
      subject: { type: 'Commodity', id: 'commodity:oil' },
      predicate: 'TRANSITS',
      object: { type: 'Chokepoint', id: 'chokepoint:h' },
      measure: 0.2,
      publicAt: '2025-06-17T00:00:00.000Z',
      source: { id: 'eia', title: 'EIA' },
      quote: 'about 20% of global petroleum liquids consumption',
    },
  ],
}

describe('retrieval benchmark', () => {
  it('ranks documents by BM25', () => {
    const index = createBm25Index(['gold bars delivery', 'oil through the strait', 'gold and oil'])
    expect(index.search('gold delivery', 3).map(hit => hit.index)).toEqual([0, 2])
  })

  it('plans structural questions and abstains on the rest', () => {
    expect(planQuestion('Quels fonds suivent le World Index ?')).toMatchObject({
      kind: 'subjects',
      predicate: 'TRACKS',
    })
    expect(
      planQuestion(
        'Au 1er janvier 2025, que savait-on de la part du pétrole qui transite par Ormuz ?'
      )
    ).toMatchObject({ kind: 'measure', subject: 'petrole', object: 'ormuz' })
    expect(planQuestion('Quelle source parle du pétrole ?')).toBeNull()
  })

  it('scores sets, empty answers and abstentions', () => {
    expect(scoreAnswer(['a', 'b'], { answers: ['a'], abstained: false }).f1).toBeCloseTo(2 / 3, 12)
    expect(scoreAnswer([], { answers: [], abstained: false }).f1).toBe(1)
    expect(scoreAnswer([], { answers: [], abstained: true }).f1).toBe(0)
  })

  it('answers as known at the question date; plain text retrieval looks ahead', () => {
    const gold: GoldQuestion[] = [
      {
        id: 'temporal',
        category: 'temporal',
        question:
          'Au 1er janvier 2025, que savait-on de la part du pétrole qui transite par Ormuz ?',
        asOf: '2025-01-01T00:00:00.000Z',
        answerType: 'value',
        answers: [],
      },
      {
        id: 'list',
        category: 'list',
        question: 'Quels fonds suivent le World Index ?',
        asOf: '2026-01-01T00:00:00.000Z',
        answerType: 'Instrument',
        answers: ['isin:A'],
      },
    ]
    const results = runRetrievalBenchmark(world, gold, { k: 5 })
    const of = (id: string, engine: string) =>
      results.find(row => row.id === id && row.engine === engine)
    expect(of('temporal', 'graph')).toMatchObject({ answers: [], f1: 1, lookAhead: false })
    expect(of('temporal', 'rag')).toMatchObject({ answers: ['0.20'], f1: 0, lookAhead: true })
    expect(of('temporal', 'rag_dated')?.lookAhead).toBe(false)
    expect(of('list', 'graph')?.f1).toBe(1)
    // The text reader also picks the other "World" fund: lower precision.
    expect(of('list', 'rag')?.precision).toBeLessThan(1)
    expect(of('list', 'rag')?.perfectReaderRecall).toBe(1)
    const summary = summarizeRetrieval(results)
    expect(summary.find(row => row.engine === 'router')?.meanF1).toBe(1)
  })
})
