import { describe, expect, it } from 'bun:test'
import {
  RETRIEVAL_GOLD_SET,
  RETRIEVAL_HELD_OUT_SET,
  RETRIEVAL_UNTOUCHED_SET,
  runRetrievalBenchmark,
  summarizeRetrieval,
} from '@finance-os/finance-engine/knowledge'
import { buildWorldSeed } from './build'
import { retrievalWorldOf } from './retrieval-world'

describe('GraphRAG versus RAG on the world seed', () => {
  const results = runRetrievalBenchmark(retrievalWorldOf(buildWorldSeed()), RETRIEVAL_GOLD_SET, {
    k: 10,
  })
  const summary = Object.fromEntries(summarizeRetrieval(results).map(row => [row.engine, row]))

  it('never answers from a statement published after the question date, except plain text retrieval', () => {
    expect(summary.graph?.lookAheadAnswers).toBe(0)
    expect(summary.rag_dated?.lookAheadAnswers).toBe(0)
    expect(summary.router?.lookAheadAnswers).toBe(0)
  })

  it('keeps the router at least as good as each engine alone (regression guard)', () => {
    const router = summary.router?.meanF1 ?? 0
    expect(router).toBeGreaterThanOrEqual(summary.graph?.meanF1 ?? 1)
    expect(router).toBeGreaterThanOrEqual(summary.rag_dated?.meanF1 ?? 1)
  })
})

describe('untouched question set (structure only: no planner is run here)', () => {
  const world = retrievalWorldOf(buildWorldSeed())
  const typeOf = new Map(world.entities.map(entity => [entity.id, entity.type]))

  it('names only entities of the world, of the declared answer type', () => {
    for (const question of RETRIEVAL_UNTOUCHED_SET) {
      if (question.answerType === 'value' || question.answerType === 'source') continue
      for (const answer of question.answers) {
        expect(`${question.id} ${answer} ${typeOf.get(answer)}`).toBe(
          `${question.id} ${answer} ${question.answerType}`
        )
      }
    }
  })

  it('has at least 15 questions, unique ids and phrasings new to the earlier sets', () => {
    expect(RETRIEVAL_UNTOUCHED_SET.length).toBeGreaterThanOrEqual(15)
    expect(new Set(RETRIEVAL_UNTOUCHED_SET.map(question => question.id)).size).toBe(
      RETRIEVAL_UNTOUCHED_SET.length
    )
    const earlier = new Set(
      [...RETRIEVAL_GOLD_SET, ...RETRIEVAL_HELD_OUT_SET].map(question => question.question)
    )
    expect(RETRIEVAL_UNTOUCHED_SET.filter(question => earlier.has(question.question))).toEqual([])
  })
})
