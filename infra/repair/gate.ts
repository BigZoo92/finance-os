/**
 * Deterministic risk gate for a candidate repair diff (CI or local).
 * Usage: bun infra/repair/gate.ts <diff-file> <provider>
 * Exit 0 = low risk, 1 = high risk (reasons printed), 2 = usage error.
 */
import { readFileSync } from 'node:fs'
import { createIntegrationRegistry } from '../../packages/integrations/src'
import { evaluateRepairDiff } from '../../packages/integrations/src/repair'

const [diffPath, provider] = process.argv.slice(2)
const policy = provider ? createIntegrationRegistry().policyOf(provider) : undefined
if (!diffPath || !policy) {
  console.error('usage: bun infra/repair/gate.ts <diff-file> <provider>')
  process.exit(2)
}
const verdict = evaluateRepairDiff({ diff: readFileSync(diffPath, 'utf8'), policy })
console.log(
  JSON.stringify({ risk: verdict.risk, reasons: verdict.reasons, files: verdict.files }, null, 2)
)
process.exit(verdict.risk === 'low' ? 0 : 1)
