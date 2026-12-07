#!/usr/bin/env bun
/**
 * GraphRAG versus RAG on the world seed, against the hand-written gold set
 * (`packages/finance-engine/src/knowledge/retrieval-gold.ts`). Deterministic,
 * no database, no model: the planner is a set of templates and the text
 * reader keeps every entity of the expected type it retrieved.
 *
 * Usage: bun scripts/research/retrieval-benchmark.ts [--report=path.md]
 */
import { writeFile } from 'node:fs/promises'
import { buildWorldSeed } from '../../apps/worker/src/knowledge/world-seed/build'
import { retrievalWorldOf } from '../../apps/worker/src/knowledge/world-seed/retrieval-world'
import {
  RETRIEVAL_GOLD_SET,
  RETRIEVAL_GOLD_SET_VERSION,
  RETRIEVAL_HELD_OUT_SET,
  runRetrievalBenchmark,
  summarizeRetrieval,
} from '../../packages/finance-engine/src/knowledge'

const reportPath =
  process.argv.find(arg => arg.startsWith('--report='))?.slice('--report='.length) ?? ''
const world = retrievalWorldOf(buildWorldSeed())
const lines: string[] = []
const out = (line = '') => {
  lines.push(line)
  console.log(line)
}
const pct = (value: number) => `${(value * 100).toFixed(0)} %`
const categories = ['lookup', 'list', 'multi_hop', 'temporal', 'provenance', 'negative'] as const

out(
  `Monde : ${world.entities.length} entités, ${world.statements.length} déclarations ; jeu de référence \`${RETRIEVAL_GOLD_SET_VERSION}\`, ${RETRIEVAL_GOLD_SET.length} questions.`
)
out()
for (const k of [5, 10, 20]) {
  const results = runRetrievalBenchmark(world, RETRIEVAL_GOLD_SET, { k })
  out(`### k = ${k} documents`)
  out()
  out(
    `| Moteur | F1 moyen | Exactes | Abstentions | Réponses avec fuite temporelle | ${categories.join(' | ')} |`
  )
  out(`|---|---:|---:|---:|---:|${categories.map(() => '---:').join('|')}|`)
  for (const row of summarizeRetrieval(results)) {
    out(
      `| ${row.engine} | ${row.meanF1.toFixed(2)} | ${row.exact}/${row.questions} | ${row.abstentions} | ${row.lookAheadAnswers} | ${categories.map(category => (row.byCategory[category] ?? 0).toFixed(2)).join(' | ')} |`
    )
  }
  const rag = results.filter(row => row.engine === 'rag' && row.perfectReaderRecall !== null)
  out()
  out(
    `Rappel d'un lecteur parfait sur les documents récupérés (RAG, questions à réponse non vide) : ${pct(rag.reduce((sum, row) => sum + (row.perfectReaderRecall ?? 0), 0) / Math.max(1, rag.length))}.`
  )
  out()
  if (k === 10) {
    out('| Question | Catégorie | rag | rag_dated | graph | router |')
    out('|---|---|---:|---:|---:|---:|')
    for (const question of RETRIEVAL_GOLD_SET) {
      const cell = (engine: string) => {
        const row = results.find(item => item.id === question.id && item.engine === engine)
        if (!row) return '—'
        return `${row.f1.toFixed(2)}${row.abstained ? ' (abst.)' : ''}${row.lookAhead ? ' ⚠' : ''}`
      }
      out(
        `| ${question.id} | ${question.category} | ${cell('rag')} | ${cell('rag_dated')} | ${cell('graph')} | ${cell('router')} |`
      )
    }
    out()
    out('⚠ : la réponse repose sur une déclaration publiée après la date de la question.')
    out()
  }
}
const held = runRetrievalBenchmark(world, RETRIEVAL_HELD_OUT_SET, { k: 10 })
out(
  `### Formulations réservées (${RETRIEVAL_HELD_OUT_SET.length} questions écrites après le gel du planificateur, k = 10)`
)
out()
out('| Moteur | F1 moyen | Exactes | Abstentions | Réponses avec fuite temporelle |')
out('|---|---:|---:|---:|---:|')
for (const row of summarizeRetrieval(held)) {
  out(
    `| ${row.engine} | ${row.meanF1.toFixed(2)} | ${row.exact}/${row.questions} | ${row.abstentions} | ${row.lookAheadAnswers} |`
  )
}
out()
out('| Question | rag | rag_dated | graph | router |')
out('|---|---:|---:|---:|---:|')
for (const question of RETRIEVAL_HELD_OUT_SET) {
  const cell = (engine: string) => {
    const row = held.find(item => item.id === question.id && item.engine === engine)
    return row
      ? `${row.f1.toFixed(2)}${row.abstained ? ' (abst.)' : ''}${row.lookAhead ? ' ⚠' : ''}`
      : '—'
  }
  out(
    `| ${question.id} | ${cell('rag')} | ${cell('rag_dated')} | ${cell('graph')} | ${cell('router')} |`
  )
}
out()
if (reportPath) await writeFile(reportPath, `${lines.join('\n')}\n`)
