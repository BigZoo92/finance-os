import { describe, expect, it } from 'bun:test'
import {
  RETRIEVAL_GOLD_SET,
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
