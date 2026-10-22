import type { KnowledgeRepository } from '@finance-os/db/knowledge'
import type { GraphJournalRepository } from '@finance-os/db/research'
import type { WorldSeedPlan } from './build'

/**
 * Writes the seed plan: episodes (content-addressed), entities and aliases
 * (insert-only), evidence quotes, then every statement through the journal,
 * where an identical restatement is a no-op. Re-applying the same plan
 * creates nothing.
 */
export const applyWorldSeed = async (
  plan: WorldSeedPlan,
  deps: {
    knowledge: Pick<
      KnowledgeRepository,
      'captureEpisode' | 'upsertEntities' | 'addAliases' | 'recordEvidence'
    >
    journal: Pick<GraphJournalRepository, 'assert'>
  }
) => {
  const episodeOf = new Map<string, string>()
  let episodesCreated = 0
  for (const { id: _id, source, ...capture } of plan.episodes) {
    const captured = await deps.knowledge.captureEpisode(capture)
    episodeOf.set(source, captured.id)
    if (captured.created) episodesCreated += 1
  }
  const entities = await deps.knowledge.upsertEntities(plan.entities)
  const aliases = await deps.knowledge.addAliases(plan.aliases)
  let statementsCreated = 0
  for (const statement of plan.statements) {
    const episodeId = episodeOf.get(statement.source)
    if (!episodeId) throw new Error(`seed source without an episode: ${statement.source}`)
    const evidenceId = statement.quote
      ? await deps.knowledge.recordEvidence({
          episodeId,
          locator: 'quote',
          quote: statement.quote,
        })
      : null
    const result = await deps.journal.assert({
      ...statement.assertion,
      episodeId,
      ...(evidenceId ? { evidenceId } : {}),
    })
    if (result.created) statementsCreated += 1
  }
  return {
    episodesCreated,
    entitiesCreated: entities.created,
    aliasesCreated: aliases.created,
    statementsCreated,
    statements: plan.statements.length,
  }
}
