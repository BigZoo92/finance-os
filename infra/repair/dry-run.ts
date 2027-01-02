/**
 * Local dry run of the reliability pipeline on the synthetic provider:
 * no database, no network, no Discord. Writes the Discord outbox (JSONL) and
 * the mode A task artefacts to infra/repair/outbox/ (gitignored).
 * Usage: bun infra/repair/dry-run.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runSyntheticDryRun } from '../../packages/integrations/src/testing/dry-run'

const outbox = join(dirname(fileURLToPath(import.meta.url)), 'outbox')

const summary = await runSyntheticDryRun((path, content) => {
  const target = join(outbox, path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content)
})
console.log(JSON.stringify({ ...summary, outbox }, null, 2))
