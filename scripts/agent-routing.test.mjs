import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { listingEntry, parseFrontmatter } from './agent-context-budget.mjs'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const CANONICAL = join(REPO_ROOT, '.agentic', 'source', 'skills')
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
// Personal or plugin skills that live outside this repository but may be named in routing.
const GLOBAL_SKILLS = new Set(['hallmark'])

const knownSkills = () => {
  const lock = JSON.parse(readFileSync(join(REPO_ROOT, 'skills-lock.json'), 'utf8')).skills
  return new Set([...readdirSync(CANONICAL), ...Object.keys(lock), ...GLOBAL_SKILLS])
}

// Backticked skill references: `name` or `/name`, ignoring paths, files, and commands.
export const skillReferences = text =>
  [...text.matchAll(/`\/?([a-z0-9-]+)`/g)]
    .map(match => match[1])
    .filter(name => SKILL_NAME.test(name))

const section = (markdown, heading) => {
  const start = markdown.indexOf(`## ${heading}`)
  if (start === -1) return ''
  const next = markdown.indexOf('\n## ', start + 3)
  return markdown.slice(start, next === -1 ? undefined : next)
}

test('every skill named in the docs/agentic.md routing registry exists', () => {
  const routing = section(readFileSync(join(REPO_ROOT, 'docs', 'agentic.md'), 'utf8'), 'Routing')
  assert.ok(routing.includes('| Task or paths |'), 'routing table is missing')
  const known = knownSkills()
  const tableRows = routing
    .split('\n')
    .filter(line => line.startsWith('| ') && !line.startsWith('| Task'))
  const userOnly = routing.split('\n').find(line => line.startsWith('User-only skills')) ?? ''
  const names = [
    ...tableRows.flatMap(row => skillReferences(row.split('|').slice(2).join('|'))),
    ...skillReferences(userOnly),
  ]
  assert.ok(names.length > 20)
  assert.deepEqual(
    names.filter(name => !known.has(name)),
    []
  )
})

test('every Specialists section in a canonical skill names existing skills', () => {
  const known = knownSkills()
  for (const name of readdirSync(CANONICAL)) {
    const body = readFileSync(join(CANONICAL, name, 'SKILL.md'), 'utf8')
    const specialists = section(body, 'Specialists')
    const missing = skillReferences(specialists).filter(ref => !known.has(ref))
    assert.deepEqual(missing, [], `${name} routes to unknown skills`)
  }
})

test('skillOverrides in the project settings only name existing skills', () => {
  const settingsPath = join(REPO_ROOT, '.claude', 'settings.json')
  if (!existsSync(settingsPath)) return
  const overrides = JSON.parse(readFileSync(settingsPath, 'utf8')).skillOverrides ?? {}
  const known = knownSkills()
  const allowed = new Set(['on', 'name-only', 'user-invocable-only', 'off'])
  for (const [name, value] of Object.entries(overrides)) {
    assert.ok(known.has(name), `unknown skill override: ${name}`)
    assert.ok(allowed.has(value), `invalid override value for ${name}: ${value}`)
  }
})

test('listing estimate honors manual skills, overrides, and the description cap', () => {
  const fields = parseFrontmatter('---\nname: demo\ndescription: Short text.\n  continued\n---\n')
  assert.equal(fields.description, 'Short text. continued')
  assert.equal(listingEntry({ name: 'demo', fields, override: undefined }), 4 + 4 + 21)
  assert.equal(listingEntry({ name: 'demo', fields, override: 'name-only' }), 8)
  assert.equal(listingEntry({ name: 'demo', fields, override: 'user-invocable-only' }), 0)
  assert.equal(
    listingEntry({ name: 'demo', fields: { ...fields, 'disable-model-invocation': 'true' } }),
    0
  )
  assert.equal(listingEntry({ name: 'demo', fields: { description: 'x'.repeat(4000) } }), 8 + 1536)
})

test('the skill graph has no complement cycle (no router recursion)', async () => {
  const { buildSkillGraph, findCycle } = await import('./agent-skillgraph.mjs')
  const graph = buildSkillGraph()
  assert.ok(graph.edges.length > 30)
  assert.equal(findCycle(graph.edges), null)
  assert.deepEqual(
    findCycle([
      { from: 'a', to: 'b', type: 'complements' },
      { from: 'b', to: 'a', type: 'complements' },
    ]),
    ['a', 'b', 'a']
  )
})
