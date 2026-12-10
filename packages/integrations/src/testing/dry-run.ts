/**
 * Synthetic dry run of the whole pipeline (no database, network or Discord):
 * two schema-change failures, the incident, the mode A task, the notices.
 * `write(relativePath, content)` receives every artefact (the CLI writes them
 * to infra/repair/outbox/).
 */
import { Effect } from 'effect'
import { createTaskArtefactExecutor } from '../repair/executors'
import { startRepair } from '../repair/orchestrator'
import { recordRun } from '../runtime'
import {
  createSyntheticHarness,
  PROMPT_INJECTION_PAYLOAD,
  SYNTHETIC_PROVIDER,
  SYNTHETIC_V1_SAMPLE,
  SYNTHETIC_V2_SAMPLE,
} from './synthetic'

export const runSyntheticDryRun = async (write: (path: string, content: string) => void) => {
  const harness = createSyntheticHarness({
    executor: createTaskArtefactExecutor({
      write: (taskId, artefacts) =>
        Effect.sync(() => {
          write(`${taskId}/task.md`, artefacts.markdown)
          write(`${taskId}/task.json`, artefacts.json)
          write(`${taskId}/issue-body.md`, artefacts.issueBody)
          write(`${taskId}/pr-body.md`, artefacts.prBody)
        }),
    }),
  })
  const failure = (minute: number) => ({
    provider: SYNTHETIC_PROVIDER,
    operation: 'daily-readings',
    outcome: 'failure' as const,
    errorClass: 'schema_change' as const,
    durationMs: 10,
    requestId: `dry-run-${minute}`,
    at: new Date(Date.UTC(2026, 11, 1, 8, minute)),
    evidence: {
      connectorVersion: 'synthetic@1.0.0',
      error: { name: 'SchemaError', message: `unexpected payload: ${PROMPT_INJECTION_PAYLOAD}` },
      expectedSample: SYNTHETIC_V1_SAMPLE,
      actualSample: SYNTHETIC_V2_SAMPLE,
      sourceLocations: ['packages/synthetic/src/adapter/parse.ts'],
      reproduction: {
        deterministic: true,
        fixturePath: 'packages/synthetic/src/adapter/fixtures/v2.json',
      },
      testCommands: ['pnpm --filter @finance-os/synthetic test'],
    },
  })
  await harness.run(recordRun(failure(0)))
  const broken = await harness.run(recordRun(failure(1)))
  const repair =
    broken.incidentId === null ? null : await harness.run(startRepair(broken.incidentId))
  write(
    'discord.jsonl',
    `${harness.state.notifications.map(notice => JSON.stringify(notice)).join('\n')}\n`
  )
  return {
    state: broken.state,
    incidentId: broken.incidentId,
    repair: repair?.status ?? null,
    notices: harness.state.notifications.map(notice => `${notice.kind}:${notice.delivery}`),
  }
}
