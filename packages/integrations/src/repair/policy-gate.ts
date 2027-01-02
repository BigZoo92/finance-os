/**
 * Deterministic risk policy gate over a candidate unified diff (pure).
 *
 * The verdict depends only on the diff text (and, when the caller has a
 * repository, the `git diff --raw -z` path list) and the provider policy,
 * never on the model that wrote the patch or on its own claims. Low risk
 * requires all of: every path (pre- and post-image) inside the provider's
 * adapter paths, no high-risk path or content (added or removed), no rename,
 * copy, mode, binary or deletion change, at least one added or changed test,
 * at least one contract fixture, and a bounded size. Anything else, including
 * a diff that does not parse strictly, is high risk and needs the owner.
 */
import type { IntegrationPolicy } from '../providers'

export interface DiffFile {
  /** Display path: the post-image path, or the pre-image path of a deletion. */
  readonly path: string
  /** Every path the section names (a/, b/, ---/+++ headers, rename/copy from/to), deduplicated. */
  readonly paths: ReadonlyArray<string>
  readonly added: ReadonlyArray<string>
  readonly removed: ReadonlyArray<string>
  readonly deleted: boolean
  readonly renamedOrCopied: boolean
  /** A mode line changes the mode, or a new file is not a regular 100644 file. */
  readonly modeChange: boolean
  readonly binary: boolean
}

export interface ParsedDiff {
  readonly files: ReadonlyArray<DiffFile>
  /** True when any line does not fit the unified-diff grammar: the gate then fails closed. */
  readonly malformed: boolean
}

interface MutableFile {
  path: string
  paths: string[]
  added: string[]
  removed: string[]
  deleted: boolean
  renamedOrCopied: boolean
  modeChange: boolean
  binary: boolean
}

const REGULAR_MODE = '100644'
const NO_MODE = '000000'
const DIFF_GIT_PREFIX = 'diff --git '
const DIFF_GIT_HEADER = /^diff --git a\/(\S+) b\/(\S+)$/
const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/
const HEADER_PATH = /^(?:---|\+\+\+) (?:[ab]\/(\S+)|\/dev\/null)$/
const EXTENDED_HEADER =
  /^(old mode|new mode|deleted file mode|new file mode|similarity index|dissimilarity index|rename from|rename to|copy from|copy to|index) (.+)$/

const newFile = (oldPath: string, newPath: string): MutableFile => ({
  path: newPath,
  paths: oldPath === newPath ? [oldPath] : [oldPath, newPath],
  added: [],
  removed: [],
  deleted: false,
  renamedOrCopied: false,
  modeChange: false,
  binary: false,
})

const addPath = (file: MutableFile, path: string) => {
  if (!file.paths.includes(path)) file.paths.push(path)
}

/** Relative, slash-separated, no empty, `.` or `..` segment, no backslash. */
const isCanonicalRepoPath = (path: string) =>
  path.length > 0 &&
  !path.includes('\\') &&
  path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..')

/**
 * Parses a git unified diff strictly. Headers (`---`, `+++`, mode, rename,
 * copy, binary) are accepted only between `diff --git` and the first hunk.
 * Inside a hunk, lines are counted against the `@@` line counts, so an added
 * line that looks like a header stays an added line. Anything that does not
 * fit marks the diff malformed.
 */
export const parseDiff = (diff: string): ParsedDiff => {
  const files: MutableFile[] = []
  let current: MutableFile | null = null
  let malformed = false
  // preamble: after `diff --git`, before any hunk; between: after a complete hunk.
  let state: 'none' | 'preamble' | 'hunk' | 'between' = 'none'
  let oldLeft = 0
  let newLeft = 0

  const lines = diff.split('\n')
  if (lines.at(-1) === '') lines.pop()
  for (const line of lines) {
    if (state === 'hunk' && current !== null) {
      const marker = line[0]
      if (marker === '\\') continue
      if (marker === ' ' && oldLeft > 0 && newLeft > 0) {
        oldLeft -= 1
        newLeft -= 1
      } else if (marker === '-' && oldLeft > 0) {
        oldLeft -= 1
        current.removed.push(line.slice(1))
      } else if (marker === '+' && newLeft > 0) {
        newLeft -= 1
        current.added.push(line.slice(1))
      } else {
        malformed = true
      }
      if (oldLeft === 0 && newLeft === 0) state = 'between'
      continue
    }

    if (line.startsWith(DIFF_GIT_PREFIX)) {
      const header = DIFF_GIT_HEADER.exec(line)
      if (!header?.[1] || !header[2]) {
        malformed = true
        current = null
        state = 'none'
        continue
      }
      current = newFile(header[1], header[2])
      files.push(current)
      state = 'preamble'
      continue
    }
    if (current === null) {
      malformed = true
      continue
    }
    if (state === 'between' && line.startsWith('\\')) continue
    const hunk = HUNK_HEADER.exec(line)
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1])
      newLeft = hunk[2] === undefined ? 1 : Number(hunk[2])
      state = oldLeft === 0 && newLeft === 0 ? 'between' : 'hunk'
      continue
    }
    if (state !== 'preamble') {
      malformed = true
      continue
    }
    const headerPath = HEADER_PATH.exec(line)
    if (headerPath) {
      if (headerPath[1]) addPath(current, headerPath[1])
      continue
    }
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      current.binary = true
      continue
    }
    const extended = EXTENDED_HEADER.exec(line)
    const key = extended?.[1]
    const value = extended?.[2]
    if (!key || !value) {
      malformed = true
      continue
    }
    if (key === 'old mode' || key === 'new mode') current.modeChange = true
    else if (key === 'new file mode') current.modeChange ||= value !== REGULAR_MODE
    else if (key === 'deleted file mode') current.deleted = true
    else if (key.startsWith('rename ') || key.startsWith('copy ')) {
      current.renamedOrCopied = true
      addPath(current, value)
    } else if (key !== 'index') current.renamedOrCopied = true
  }
  if (state === 'hunk') malformed = true

  for (const file of files) {
    if (file.deleted && file.paths[0]) file.path = file.paths[0]
    // Prefix rules only mean something on canonical repository paths: `packages/home/../../apps`
    // would match the adapter prefix while targeting another tree.
    if (!file.paths.every(isCanonicalRepoPath) || !isCanonicalRepoPath(file.path)) malformed = true
  }
  return { files, malformed }
}

/** Parses a git unified diff into its file sections (see `parseDiff`). */
export const parseUnifiedDiff = (diff: string): ReadonlyArray<DiffFile> => parseDiff(diff).files

/** One entry of `git diff --raw -z` (status letter without its score). */
export interface GitRawEntry {
  readonly status: string
  readonly oldMode: string
  readonly newMode: string
  readonly paths: ReadonlyArray<string>
}

const RAW_META = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/

/**
 * Parses `git diff --raw -z` output: NUL-separated, so no path quoting or
 * newline ambiguity. Renames and copies carry two paths. Throws on anything
 * unexpected; the caller fails closed.
 */
export const parseGitRawZ = (output: string): ReadonlyArray<GitRawEntry> => {
  const tokens = output.split('\0')
  if (tokens.at(-1) === '') tokens.pop()
  const entries: GitRawEntry[] = []
  let index = 0
  while (index < tokens.length) {
    const meta = RAW_META.exec(tokens[index] ?? '')
    if (!meta?.[1] || !meta[2] || !meta[3]) throw new Error('parseGitRawZ: unexpected entry')
    const status = meta[3]
    const pathCount = status === 'R' || status === 'C' ? 2 : 1
    const paths = tokens.slice(index + 1, index + 1 + pathCount)
    if (paths.length !== pathCount || paths.some(path => path.length === 0)) {
      throw new Error('parseGitRawZ: missing path')
    }
    entries.push({ status, oldMode: meta[1], newMode: meta[2], paths })
    index += 1 + pathCount
  }
  return entries
}

const HIGH_RISK_PATHS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\/)auth(\/|[-_.])|session|login|guard\.ts$/i, 'auth'],
  [/(^|\/)\.env|(^|\/)packages\/env\/|(^|\/)env\.ts$|secret|credential/i, 'secrets_or_env'],
  [/(^|\/)drizzle\/|migrations?\/|\.sql$|packages\/db\/src\/schema\//i, 'migration_or_schema'],
  [
    /packages\/finance-engine\/|\/ledger\/|\/decision\/|valuation|packages\/broker\//i,
    'financial_calculation',
  ],
  // Read-only finance boundary (IBKR Flex, Binance GET allowlist): never auto-repaired.
  [/(^|\/)packages\/external-investments\/|external-investment/i, 'external_investments'],
  [/^\.github\/|^infra\/|dockerfile|docker-compose|^\.moon\/|^scripts\//i, 'infra_or_ci'],
  [/deploy|dokploy|release/i, 'deployment'],
  [
    /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|bun\.lockb?|go\.(mod|sum)|cargo\.(toml|lock))$/i,
    'dependencies',
  ],
  [
    /packages\/integrations\/|apps\/worker\/src\/reliability\/|apps\/api\/src\/routes\/ops\/|packages\/provider-runtime\/|^infra\/repair\//i,
    'repair_system',
  ],
  [
    /(^|\/)(agents|claude)\.md$|^\.claude\/|^\.agentic\/|^\.agents\/|cors|csp|security|biome\.json|tsconfig/i,
    'security_config',
  ],
]

const HIGH_RISK_CONTENT: ReadonlyArray<readonly [RegExp, string]> = [
  [/process\.env|Bun\.env|import\.meta\.env/, 'env_access'],
  [/\b(secret|password|api[_-]?key|private[_-]?key|access[_-]?token)\b/i, 'secret_material'],
  [/child_process|\bexec(Sync)?\(|\bspawn\(|Bun\.spawn|\beval\(|new Function\(/, 'code_execution'],
  [/https?:\/\//i, 'new_network_destination'],
  [/\b(drop|alter|truncate)\s+table\b|\bdelete\s+from\b/i, 'destructive_sql'],
  [
    /--no-verify|dangerouslyDisableSandbox|eslint-disable|biome-ignore|@ts-ignore|@ts-expect-error/,
    'check_bypass',
  ],
  [
    /\b(place|submit|create|cancel|execute)_?(order|withdraw\w*|transfer|trade|convert)\w*\s*\(|method:\s*['"](post|put|patch|delete)['"]/i,
    'execution_capability',
  ],
]

/** Removing one of these (in any file, tests included) weakens a guard. */
const GUARD_CONTENT: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\b(?:require|assert|ensure|verify|check)(?:Admin|Auth|Session|Owner|ReadOnly|Signed|Signature|Allowed|Scope|Consent|Mode)\w*|\bisAdmin\b|DEMO_MODE_FORBIDDEN|demoOrReal|timingSafeEqual|allow-?list|\bALLOWED_\w+|\bredact\w*|\bread-?only\b/i,
    'guard',
  ],
  [/process\.env|Bun\.env|import\.meta\.env/, 'env_access'],
  [/--no-verify|eslint-disable|biome-ignore|@ts-ignore|@ts-expect-error/, 'check_bypass'],
]

const isTest = (path: string) => /\.test\.[cm]?[jt]sx?$|_test\.go$/.test(path)
const isFixture = (path: string) => /(^|\/)(fixtures?|__fixtures__)\/|\.fixture\.json$/.test(path)

export interface PolicyGateLimits {
  readonly maxFiles: number
  readonly maxChangedLines: number
}

export const DEFAULT_GATE_LIMITS: PolicyGateLimits = { maxFiles: 8, maxChangedLines: 400 }

export interface PolicyVerdict {
  readonly risk: 'low' | 'high'
  readonly reasons: ReadonlyArray<string>
  readonly files: ReadonlyArray<string>
}

const checkPath = (path: string, policy: IntegrationPolicy, reasons: Set<string>) => {
  for (const [pattern, reason] of HIGH_RISK_PATHS) {
    if (pattern.test(path)) reasons.add(`path:${reason}`)
  }
  if (!policy.adapterPaths.some(prefix => path.startsWith(prefix))) {
    reasons.add('path:outside_adapter')
  }
}

const checkGitEntries = (
  entries: ReadonlyArray<GitRawEntry>,
  textPaths: ReadonlySet<string>,
  policy: IntegrationPolicy,
  limits: PolicyGateLimits,
  reasons: Set<string>
) => {
  const gitPaths = new Set(entries.flatMap(entry => entry.paths))
  if (gitPaths.size !== textPaths.size || [...gitPaths].some(path => !textPaths.has(path))) {
    reasons.add('diff_path_mismatch')
  }
  if (entries.length > limits.maxFiles) reasons.add('too_many_files')
  for (const entry of entries) {
    for (const path of entry.paths) checkPath(path, policy, reasons)
    if (entry.status === 'R' || entry.status === 'C') reasons.add('rename_or_copy')
    if (entry.status === 'D') reasons.add('file_deleted')
    if (entry.status === 'T') reasons.add('mode_change')
    if (entry.status === 'A' && entry.newMode !== REGULAR_MODE) reasons.add('mode_change')
    if (entry.oldMode !== NO_MODE && entry.newMode !== NO_MODE && entry.oldMode !== entry.newMode) {
      reasons.add('mode_change')
    }
  }
}

export const evaluateRepairDiff = (input: {
  readonly diff: string
  readonly policy: IntegrationPolicy
  readonly limits?: PolicyGateLimits
  /** Authoritative path list from `git diff --raw -z` when the caller has a repository. */
  readonly gitEntries?: ReadonlyArray<GitRawEntry>
}): PolicyVerdict => {
  const limits = input.limits ?? DEFAULT_GATE_LIMITS
  const { files, malformed } = parseDiff(input.diff)
  const reasons = new Set<string>()

  if (malformed) reasons.add('diff_malformed')
  if (files.length === 0) reasons.add('empty_diff')
  if (!input.policy.repairEligible || input.policy.adapterPaths.length === 0) {
    reasons.add('provider_not_repair_eligible')
  }
  if (files.length > limits.maxFiles) reasons.add('too_many_files')
  const changed = files.reduce((sum, file) => sum + file.added.length + file.removed.length, 0)
  if (changed > limits.maxChangedLines) reasons.add('diff_too_large')

  for (const file of files) {
    for (const path of file.paths) checkPath(path, input.policy, reasons)
    if (file.deleted) reasons.add('file_deleted')
    if (file.renamedOrCopied) reasons.add('rename_or_copy')
    if (file.modeChange) reasons.add('mode_change')
    if (file.binary) reasons.add('binary_change')
    // Tests may mention anything in string literals; added-content rules apply to source files.
    if (!isTest(file.path) && !isFixture(file.path)) {
      for (const line of file.added) {
        for (const [pattern, reason] of HIGH_RISK_CONTENT) {
          if (pattern.test(line)) reasons.add(`content:${reason}`)
        }
      }
    }
    // Removing a guard weakens it wherever it lives, including its tests.
    for (const line of file.removed) {
      for (const [pattern, reason] of GUARD_CONTENT) {
        if (pattern.test(line)) reasons.add(`content_removed:${reason}`)
      }
    }
  }

  if (input.gitEntries !== undefined) {
    const textPaths = new Set(files.flatMap(file => file.paths))
    checkGitEntries(input.gitEntries, textPaths, input.policy, limits, reasons)
  }

  const allPaths = files.flatMap(file => file.paths)
  const domains = new Set(allPaths.map(path => path.split('/').slice(0, 2).join('/')))
  if (
    domains.size > 1 &&
    !input.policy.adapterPaths.some(prefix => allPaths.every(path => path.startsWith(prefix)))
  ) {
    reasons.add('cross_domain')
  }
  if (!files.some(file => isTest(file.path) && file.added.length > 0))
    reasons.add('missing_regression_test')
  if (!files.some(file => isFixture(file.path))) reasons.add('missing_contract_fixture')

  const sorted = [...reasons].sort()
  return {
    risk: sorted.length === 0 ? 'low' : 'high',
    reasons: sorted,
    files: files.map(file => file.path),
  }
}
