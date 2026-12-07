#!/usr/bin/env node
// Measures the static context Claude Code loads at session start in this repository:
// the root CLAUDE.md with its @imports, and the skill listing (name + description for
// model-invocable skills, honoring `disable-model-invocation` and `skillOverrides`).
// Tokens are estimated as chars / 4; use `/context` in a session for exact numbers.
//
//   node scripts/agent-context-budget.mjs [--overrides=path.json] [--json]
//
// --overrides simulates a `skillOverrides` object (same shape as settings.json) on top
// of the project settings, so a change can be measured before it is applied.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const estimateTokens = chars => Math.round(chars / 4)

const readJson = path => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'EACCES' || error?.code === 'EPERM') return {}
    throw error
  }
}

export const parseFrontmatter = source => {
  const match = source.match(/^---\n([\s\S]*?)\n---/)
  if (!match) return {}
  const fields = {}
  let key = null
  for (const line of match[1].split('\n')) {
    const field = line.match(/^([a-z][a-z0-9_-]*):\s*(.*)$/)
    if (field) {
      key = field[1]
      fields[key] = field[2].trim()
    } else if (key && /^\s+\S/.test(line)) {
      fields[key] = `${fields[key]} ${line.trim()}`.trim()
    }
  }
  return fields
}

// Inlines `@path` imports (one level deep is what this repository uses; recursion is
// bounded to avoid cycles).
export const expandImports = (path, depth = 0, seen = new Set()) => {
  if (depth > 4 || seen.has(path) || !existsSync(path)) return ''
  seen.add(path)
  const source = readFileSync(path, 'utf8')
  return source.replace(/^@(\S+)\s*$/gm, (_, target) =>
    expandImports(resolve(dirname(path), target), depth + 1, seen)
  )
}

export const listingEntry = ({ name, fields, override }) => {
  if (override === 'off' || override === 'user-invocable-only') return 0
  if (fields['disable-model-invocation'] === 'true') return 0
  if (override === 'name-only') return name.length + 4
  const description = [fields.description, fields.when_to_use].filter(Boolean).join(' ')
  return name.length + 4 + Math.min(description.length, 1536)
}

export const measure = ({ repoRoot = REPO_ROOT, extraOverrides = {} } = {}) => {
  const overrides = {
    ...readJson(join(repoRoot, '.claude', 'settings.json')).skillOverrides,
    ...readJson(join(repoRoot, '.claude', 'settings.local.json')).skillOverrides,
    ...extraOverrides,
  }
  const instructions = expandImports(join(repoRoot, 'CLAUDE.md'))
  const skillsRoot = join(repoRoot, '.claude', 'skills')
  const skills = readdirSync(skillsRoot)
    .filter(name => existsSync(join(skillsRoot, name, 'SKILL.md')))
    .map(name => {
      const fields = parseFrontmatter(readFileSync(join(skillsRoot, name, 'SKILL.md'), 'utf8'))
      return { name, chars: listingEntry({ name, fields, override: overrides[name] }) }
    })
    .sort((a, b) => b.chars - a.chars)
  const listingChars = skills.reduce((sum, skill) => sum + skill.chars, 0)
  return {
    instructionChars: instructions.length,
    listingChars,
    totalChars: instructions.length + listingChars,
    totalTokens: estimateTokens(instructions.length + listingChars),
    skills,
  }
}

const main = () => {
  const args = process.argv.slice(2)
  const overridesArg = args.find(arg => arg.startsWith('--overrides='))
  const extraOverrides = overridesArg
    ? (readJson(resolve(overridesArg.slice('--overrides='.length))).skillOverrides ?? {})
    : {}
  const result = measure({ extraOverrides })
  if (args.includes('--json')) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  console.log(
    `instructions ${result.instructionChars} chars | skill listing ${result.listingChars} chars | ` +
      `total ~${result.totalTokens} tokens`
  )
  for (const skill of result.skills.slice(0, 10)) console.log(`  ${skill.chars}\t${skill.name}`)
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main()
