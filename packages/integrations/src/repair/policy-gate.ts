/**
 * Deterministic risk policy gate over a candidate unified diff (pure).
 *
 * The verdict depends only on the diff text and the provider policy, never on
 * the model that wrote the patch or on its own claims. Low risk requires all
 * of: every path inside the provider's adapter paths, no high-risk path or
 * content, at least one added or changed test, at least one contract fixture,
 * and a bounded size. Anything else is high risk and needs the owner.
 */
import type { IntegrationPolicy } from '../providers'

export interface DiffFile {
  readonly path: string
  readonly added: ReadonlyArray<string>
  readonly removed: number
  readonly deleted: boolean
}

/** Parses a git unified diff (paths from `diff --git` / `+++` headers). */
export const parseUnifiedDiff = (diff: string): ReadonlyArray<DiffFile> => {
  const files: { path: string; added: string[]; removed: number; deleted: boolean }[] = []
  let current: (typeof files)[number] | null = null
  for (const line of diff.split('\n')) {
    const header = /^diff --git a\/(\S+) b\/(\S+)/.exec(line)
    if (header) {
      current = { path: header[2] ?? header[1] ?? '', added: [], removed: 0, deleted: false }
      files.push(current)
      continue
    }
    if (current === null) continue
    if (line.startsWith('deleted file mode')) current.deleted = true
    else if (line.startsWith('+++ ') || line.startsWith('--- ')) {
      const renamed = /^\+\+\+ b\/(\S+)/.exec(line)
      if (renamed?.[1]) current.path = renamed[1]
    } else if (line.startsWith('+')) current.added.push(line.slice(1))
    else if (line.startsWith('-')) current.removed += 1
  }
  return files
}

const HIGH_RISK_PATHS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\/)auth(\/|[-_.])|session|login|guard\.ts$/i, 'auth'],
  [/(^|\/)\.env|(^|\/)packages\/env\/|(^|\/)env\.ts$|secret|credential/i, 'secrets_or_env'],
  [/(^|\/)drizzle\/|migrations?\/|\.sql$|packages\/db\/src\/schema\//i, 'migration_or_schema'],
  [
    /packages\/finance-engine\/|\/ledger\/|\/decision\/|valuation|packages\/broker\//i,
    'financial_calculation',
  ],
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

export const evaluateRepairDiff = (input: {
  readonly diff: string
  readonly policy: IntegrationPolicy
  readonly limits?: PolicyGateLimits
}): PolicyVerdict => {
  const limits = input.limits ?? DEFAULT_GATE_LIMITS
  const files = parseUnifiedDiff(input.diff)
  const reasons = new Set<string>()

  if (files.length === 0) reasons.add('empty_diff')
  if (!input.policy.repairEligible || input.policy.adapterPaths.length === 0) {
    reasons.add('provider_not_repair_eligible')
  }
  if (files.length > limits.maxFiles) reasons.add('too_many_files')
  const changed = files.reduce((sum, file) => sum + file.added.length + file.removed, 0)
  if (changed > limits.maxChangedLines) reasons.add('diff_too_large')

  for (const file of files) {
    for (const [pattern, reason] of HIGH_RISK_PATHS) {
      if (pattern.test(file.path)) reasons.add(`path:${reason}`)
    }
    if (!input.policy.adapterPaths.some(prefix => file.path.startsWith(prefix))) {
      reasons.add('path:outside_adapter')
    }
    if (file.deleted) reasons.add('file_deleted')
    // Tests may mention anything in string literals; content rules apply to source files.
    if (!isTest(file.path) && !isFixture(file.path)) {
      for (const line of file.added) {
        for (const [pattern, reason] of HIGH_RISK_CONTENT) {
          if (pattern.test(line)) reasons.add(`content:${reason}`)
        }
      }
    }
  }

  const domains = new Set(files.map(file => file.path.split('/').slice(0, 2).join('/')))
  if (
    domains.size > 1 &&
    !input.policy.adapterPaths.some(prefix => files.every(f => f.path.startsWith(prefix)))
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
