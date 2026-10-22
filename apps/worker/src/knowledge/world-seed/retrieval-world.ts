import { RETRIEVAL_FRENCH_ALIASES, type RetrievalWorld } from '@finance-os/finance-engine/knowledge'
import type { WorldSeedPlan } from './build'

/**
 * The world seed as the retrieval benchmark reads it: every entity (with its
 * French names), every statement with its source, publication time and
 * verbatim quote. The PEA, a wrapper rather than a registered entity, is named
 * for both engines.
 */
export const retrievalWorldOf = (plan: WorldSeedPlan): RetrievalWorld => {
  const episodeOf = new Map(plan.episodes.map(episode => [episode.source, episode]))
  return {
    entities: [
      ...plan.entities.map(entity => ({
        id: entity.id,
        type: entity.type,
        name: entity.name,
        aliases: [...(RETRIEVAL_FRENCH_ALIASES[entity.id] ?? [])],
      })),
      { id: 'PEA', type: 'Wrapper', name: 'PEA', aliases: ['plan d’épargne en actions'] },
    ],
    statements: plan.statements.flatMap((statement, index) => {
      const { assertion } = statement
      const episode = episodeOf.get(statement.source)
      if (!assertion.objectId || !episode) return []
      const measure = assertion.properties?.share ?? assertion.properties?.weight
      return [
        {
          key: `seed:${index}`,
          subject: { type: assertion.subjectType, id: assertion.subjectId },
          predicate: assertion.predicate,
          object: { type: assertion.objectType, id: assertion.objectId },
          measure: typeof measure === 'number' ? measure : null,
          publicAt: (assertion.availableAt ?? episode.availableAt).toISOString(),
          source: { id: statement.source, title: episode.title },
          quote: statement.quote ?? null,
        },
      ]
    }),
  }
}
