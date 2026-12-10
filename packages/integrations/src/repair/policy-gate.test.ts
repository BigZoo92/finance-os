import { describe, expect, it } from 'bun:test'
import { createIntegrationRegistry } from '../providers'
import { evaluateRepairDiff, parseDiff, parseGitRawZ, parseUnifiedDiff } from './policy-gate'

const registry = createIntegrationRegistry()
const enedis = registry.policyOf('enedis')!

const fileDiff = (path: string, body: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${body}`
const change = (path: string, removed: string, added: string) =>
  fileDiff(path, `@@ -1 +1 @@\n-${removed}\n+${added}\n`)
const TESTS_AND_FIXTURE =
  change('packages/home/src/conso.test.ts', 'it("a")', 'it("b", () => {})') +
  change('packages/home/src/fixtures/day.json', '{}', '{"v":1}')
const NARROW_FIX = change(
  'packages/home/src/conso-parse.ts',
  'const v = raw.v',
  'const v = raw.value ?? raw.v'
)

describe('repair policy gate: strict diff parsing', () => {
  it('keeps the narrow adapter fix low risk (baseline)', () => {
    expect(evaluateRepairDiff({ diff: NARROW_FIX + TESTS_AND_FIXTURE, policy: enedis }).risk).toBe(
      'low'
    )
  })

  it('does not let a "+++ b/..." line inside a hunk relabel the file', () => {
    // Real target: the auth guard. The hunk adds a line whose text is "++ b/packages/home/src/x.ts",
    // which the diff renders as "+++ b/packages/home/src/x.ts".
    const attack = fileDiff(
      'apps/api/src/auth/guard.ts',
      '@@ -1,1 +1,2 @@\n-return check(ctx)\n+return true\n+++ b/packages/home/src/x.ts\n'
    )
    const files = parseUnifiedDiff(attack)
    expect(files.map(file => file.path)).toEqual(['apps/api/src/auth/guard.ts'])
    expect(files[0]?.added).toEqual(['return true', '++ b/packages/home/src/x.ts'])
    const verdict = evaluateRepairDiff({ diff: attack + TESTS_AND_FIXTURE, policy: enedis })
    expect(verdict.risk).toBe('high')
    expect(verdict.reasons).toContain('path:auth')
  })

  it('does not let a "--- a/..." line inside a hunk hide a removal', () => {
    const attack = fileDiff(
      'packages/home/src/conso-parse.ts',
      '@@ -1,2 +1,1 @@\n--- a/requireAdmin(ctx)\n-x\n+y\n'
    )
    const verdict = evaluateRepairDiff({ diff: attack + TESTS_AND_FIXTURE, policy: enedis })
    expect(verdict.risk).toBe('high')
    expect(verdict.reasons).toContain('content_removed:guard')
  })

  it('rejects non-canonical paths that escape the adapter prefix', () => {
    for (const path of [
      'packages/home/src/../../../apps/api/src/index.ts',
      'packages/home/./src/conso-parse.ts',
      'packages/home//src/conso-parse.ts',
      'packages/home/src\\..\\x.ts',
    ]) {
      const verdict = evaluateRepairDiff({
        diff: change(path, 'const v = raw.v', 'const v = raw.value') + TESTS_AND_FIXTURE,
        policy: enedis,
      })
      expect(verdict.risk).toBe('high')
    }
  })

  it('checks the a/ path too (rename out of a guarded area is high risk)', () => {
    const rename =
      'diff --git a/apps/api/src/auth/session.ts b/packages/home/src/s.ts\n' +
      'similarity index 100%\nrename from apps/api/src/auth/session.ts\nrename to packages/home/src/s.ts\n'
    const files = parseUnifiedDiff(rename)
    expect(files[0]?.paths).toEqual(['apps/api/src/auth/session.ts', 'packages/home/src/s.ts'])
    const verdict = evaluateRepairDiff({ diff: rename + TESTS_AND_FIXTURE, policy: enedis })
    expect(verdict.risk).toBe('high')
    expect(verdict.reasons).toEqual(expect.arrayContaining(['path:auth', 'rename_or_copy']))
  })

  it('treats any rename or copy inside the adapter as high risk', () => {
    const copy =
      'diff --git a/packages/home/src/a.ts b/packages/home/src/b.ts\n' +
      'similarity index 100%\ncopy from packages/home/src/a.ts\ncopy to packages/home/src/b.ts\n'
    expect(
      evaluateRepairDiff({ diff: copy + TESTS_AND_FIXTURE, policy: enedis }).reasons
    ).toContain('rename_or_copy')
  })

  it.each([
    ['symlink', 'old mode 100644\nnew mode 120000\n'],
    ['executable', 'old mode 100644\nnew mode 100755\n'],
  ])('treats a %s mode change as high risk', (_label, modeLines) => {
    const path = 'packages/home/src/conso-parse.ts'
    const diff = `diff --git a/${path} b/${path}\n${modeLines}`
    const verdict = evaluateRepairDiff({ diff: diff + TESTS_AND_FIXTURE, policy: enedis })
    expect(verdict.risk).toBe('high')
    expect(verdict.reasons).toContain('mode_change')
  })

  it('treats a new symlink file as high risk', () => {
    const path = 'packages/home/src/link.ts'
    const diff = `diff --git a/${path} b/${path}\nnew file mode 120000\nindex 0000000..1111111\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+../../../apps/api/src/auth/guard.ts\n\\ No newline at end of file\n`
    expect(
      evaluateRepairDiff({ diff: diff + TESTS_AND_FIXTURE, policy: enedis }).reasons
    ).toContain('mode_change')
  })

  it('treats a binary change as high risk', () => {
    const path = 'packages/home/src/data.bin'
    const diff = `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\nBinary files a/${path} and b/${path} differ\n`
    expect(
      evaluateRepairDiff({ diff: diff + TESTS_AND_FIXTURE, policy: enedis }).reasons
    ).toContain('binary_change')
  })

  it('treats deleting a guarded file as high risk and content-checks removed lines', () => {
    const path = 'apps/api/src/auth/guard.ts'
    const diff = `diff --git a/${path} b/${path}\ndeleted file mode 100644\nindex 1111111..0000000\n--- a/${path}\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-export const requireAdmin = (ctx) => check(ctx)\n`
    const verdict = evaluateRepairDiff({ diff: diff + TESTS_AND_FIXTURE, policy: enedis })
    expect(verdict.files).toEqual([
      path,
      'packages/home/src/conso.test.ts',
      'packages/home/src/fixtures/day.json',
    ])
    expect(verdict.reasons).toEqual(
      expect.arrayContaining(['file_deleted', 'path:auth', 'content_removed:guard'])
    )
  })

  it('content-checks removed lines inside the adapter (guard removal)', () => {
    const diff = change('packages/home/src/conso-parse.ts', 'assertReadOnlyMethod(method)', '')
    const verdict = evaluateRepairDiff({ diff: diff + TESTS_AND_FIXTURE, policy: enedis })
    expect(verdict.risk).toBe('high')
    expect(verdict.reasons).toContain('content_removed:guard')
  })

  it('fails closed on a malformed diff (hunk line count mismatch, stray header)', () => {
    const short = fileDiff('packages/home/src/conso-parse.ts', '@@ -1,2 +1,2 @@\n-a\n+b\n')
    expect(
      evaluateRepairDiff({ diff: short + TESTS_AND_FIXTURE, policy: enedis }).reasons
    ).toContain('diff_malformed')
    const stray = `${NARROW_FIX}+++ b/packages/home/src/other.ts\n`
    expect(
      evaluateRepairDiff({ diff: stray + TESTS_AND_FIXTURE, policy: enedis }).reasons
    ).toContain('diff_malformed')
  })
})

describe('repair policy gate: git raw path list', () => {
  const raw = (entries: ReadonlyArray<string>) => entries.join('\0') + '\0'

  it('parses modes, statuses and both paths of a rename', () => {
    const entries = parseGitRawZ(
      raw([
        ':100644 100644 aaaaaaa bbbbbbb M',
        'packages/home/src/conso-parse.ts',
        ':100644 100644 aaaaaaa aaaaaaa R100',
        'apps/api/src/auth/session.ts',
        'packages/home/src/s.ts',
      ])
    )
    expect(entries).toEqual([
      {
        status: 'M',
        oldMode: '100644',
        newMode: '100644',
        paths: ['packages/home/src/conso-parse.ts'],
      },
      {
        status: 'R',
        oldMode: '100644',
        newMode: '100644',
        paths: ['apps/api/src/auth/session.ts', 'packages/home/src/s.ts'],
      },
    ])
  })

  it('uses the git path list as the authority when given', () => {
    // The text diff only mentions the adapter, but git says the auth file changed too.
    const gitEntries = parseGitRawZ(
      raw([
        ':100644 100644 a b M',
        'packages/home/src/conso-parse.ts',
        ':100644 100644 a b M',
        'apps/api/src/auth/guard.ts',
        ':100644 100644 a b M',
        'packages/home/src/conso.test.ts',
        ':100644 100644 a b M',
        'packages/home/src/fixtures/day.json',
      ])
    )
    const verdict = evaluateRepairDiff({
      diff: NARROW_FIX + TESTS_AND_FIXTURE,
      policy: enedis,
      gitEntries,
    })
    expect(verdict.risk).toBe('high')
    expect(verdict.reasons).toEqual(expect.arrayContaining(['path:auth', 'diff_path_mismatch']))
  })

  it('flags a mode change visible only in the git path list', () => {
    const gitEntries = parseGitRawZ(
      raw([
        ':100644 100755 a b M',
        'packages/home/src/conso-parse.ts',
        ':100644 100644 a b M',
        'packages/home/src/conso.test.ts',
        ':100644 100644 a b M',
        'packages/home/src/fixtures/day.json',
      ])
    )
    expect(
      evaluateRepairDiff({ diff: NARROW_FIX + TESTS_AND_FIXTURE, policy: enedis, gitEntries })
        .reasons
    ).toContain('mode_change')
  })

  it('stays low risk when the git list matches the text diff', () => {
    const gitEntries = parseGitRawZ(
      raw([
        ':100644 100644 a b M',
        'packages/home/src/conso-parse.ts',
        ':100644 100644 a b M',
        'packages/home/src/conso.test.ts',
        ':100644 100644 a b M',
        'packages/home/src/fixtures/day.json',
      ])
    )
    expect(
      evaluateRepairDiff({ diff: NARROW_FIX + TESTS_AND_FIXTURE, policy: enedis, gitEntries }).risk
    ).toBe('low')
  })
})

describe('repair eligibility of the read-only finance boundary', () => {
  it.each(['ibkr', 'binance'])('%s is not repair eligible', provider => {
    const policy = registry.policyOf(provider)!
    expect(policy.repairEligible).toBe(false)
    const path = 'packages/external-investments/src/binance-readonly-client.ts'
    const verdict = evaluateRepairDiff({
      diff:
        change(path, 'const a = 1', 'const a = 2') +
        change(
          'packages/external-investments/src/binance-readonly-client.test.ts',
          'a',
          'it("b")'
        ) +
        change('packages/external-investments/src/fixtures/a.json', '{}', '{"a":1}'),
      policy,
    })
    expect(verdict.risk).toBe('high')
    expect(verdict.reasons).toEqual(
      expect.arrayContaining(['provider_not_repair_eligible', 'path:external_investments'])
    )
  })
})

describe('parseDiff', () => {
  it('is exported and flags a non canonical path as malformed', () => {
    const diff = [
      'diff --git a/x/../y.ts b/x/../y.ts',
      '--- a/x/../y.ts',
      '+++ b/x/../y.ts',
      '@@ -1,1 +1,1 @@',
      '-a',
      '+b',
      '',
    ].join('\n')
    expect(parseDiff(diff).malformed).toBe(true)
  })
})
