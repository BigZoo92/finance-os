/**
 * Deterministic risk gate for a candidate repair diff (CI or local).
 *
 * Preferred (a repository is available; run this file from a trusted checkout):
 *   bun infra/repair/gate.ts --repo <candidate-checkout> --base <ref> --head <ref> <provider>
 * The gate then asks git itself for the text diff and the NUL-separated
 * `--raw -z` path list (modes, renames, copies, deletions), so the verdict does
 * not depend on parsing paths out of diff text.
 *
 * Fallback (diff text only, strict parser as defense in depth):
 *   bun infra/repair/gate.ts <diff-file> <provider>
 *
 * Exit 0 = low risk, 1 = high risk (reasons printed), 2 = usage error.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { createIntegrationRegistry } from '../../packages/integrations/src'
import {
  evaluateRepairDiff,
  parseGitRawZ,
  type GitRawEntry,
} from '../../packages/integrations/src/repair'

const USAGE =
  'usage: bun infra/repair/gate.ts --repo <dir> --base <ref> --head <ref> <provider>\n' +
  '       bun infra/repair/gate.ts <diff-file> <provider>'

function usage(): never {
  console.error(USAGE)
  process.exit(2)
}

const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  options: { repo: { type: 'string' }, base: { type: 'string' }, head: { type: 'string' } },
  allowPositionals: true,
  strict: true,
})

const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/
const provider = positionals.at(-1)
const policy = provider ? createIntegrationRegistry().policyOf(provider) : undefined
if (!policy) usage()

let diff: string
let gitEntries: ReadonlyArray<GitRawEntry> | undefined
if (values.repo !== undefined) {
  const { repo, base, head } = values
  if (positionals.length !== 1 || !base || !head || !REF.test(base) || !REF.test(head)) usage()
  const range = `${base}...${head}`
  // Rename/copy detection on so a moved guarded file shows both paths; no external diff drivers.
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-C',
        repo,
        '-c',
        'core.quotePath=false',
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        '-M',
        '-C',
        ...args,
        range,
      ],
      {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      }
    )
  diff = git()
  gitEntries = parseGitRawZ(git('--raw', '-z', '--no-abbrev'))
} else {
  const [diffPath] = positionals
  if (positionals.length !== 2 || !diffPath) usage()
  diff = readFileSync(diffPath, 'utf8')
}

const verdict = evaluateRepairDiff({
  diff,
  policy,
  ...(gitEntries === undefined ? {} : { gitEntries }),
})
console.log(
  JSON.stringify({ risk: verdict.risk, reasons: verdict.reasons, files: verdict.files }, null, 2)
)
process.exit(verdict.risk === 'low' ? 0 : 1)
