import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { forbiddenIn } from './finance-os-plugin.mjs'

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const OXLINT = join(REPO_ROOT, 'node_modules', '.bin', 'oxlint')
const PLUGIN = join(REPO_ROOT, 'scripts', 'oxlint', 'finance-os-plugin.mjs')

const lint = async (t, source) => {
  const dir = await mkdtemp(join(tmpdir(), 'finance-os-oxlint-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const config = join(dir, 'oxlintrc.json')
  await writeFile(
    config,
    JSON.stringify({
      plugins: [],
      categories: {},
      jsPlugins: [PLUGIN],
      rules: { 'finance-os/ui-copy-punctuation': 'error' },
    })
  )
  await writeFile(join(dir, 'view.tsx'), source)
  const result = spawnSync(OXLINT, ['-c', config, '-f', 'unix', join(dir, 'view.tsx')], {
    encoding: 'utf8',
  })
  return result.stdout.split('\n').filter(line => line.includes('ui-copy-punctuation'))
}

test('entities are not semicolons; the three DESIGN.md characters are', () => {
  assert.deepEqual(forbiddenIn('Total&nbsp;12 &#8217;'), [])
  assert.deepEqual(forbiddenIn('A · B — C; D'), ['middle dot', 'em dash', 'semicolon'])
})

test('rendered copy with forbidden punctuation is reported', async t => {
  const findings = await lint(
    t,
    [
      'export const A = () => <p>Solde · 30 jours</p>',
      'export const B = (p: { n: string }) => <span title={`${p.n} — detail`} />',
      "export const C = () => <div>{'Sync; retry'}</div>",
      'export const D = () => <img alt="Logo; brand" />',
    ].join('\n')
  )
  assert.equal(findings.length, 4)
})

test('code, comments, entities and non-UI attributes are ignored', async t => {
  const findings = await lint(
    t,
    [
      '// separator · in a comment; fine',
      "const key = 'a·b'",
      'export const A = () => <p className="x;y" data-k="a—b">Total&nbsp;12</p>',
      'export const B = () => <p>{key}</p>',
    ].join('\n')
  )
  assert.deepEqual(findings, [])
})
