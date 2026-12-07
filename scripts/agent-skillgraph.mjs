#!/usr/bin/env node
// SkillGraph: a projection of the routing registry, never a second source of truth.
// Sources: the docs/agentic.md routing table (task -> entry skills -> specialists),
// the "## Specialists" sections of canonical skills, skills-lock.json (community
// origin) and SKILL.md frontmatter (user-only skills).
//
//   node scripts/agent-skillgraph.mjs            Mermaid flowchart on stdout
//   node scripts/agent-skillgraph.mjs --json     nodes and typed edges

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SKILL_REF = /`\/?([a-z0-9]+(?:-[a-z0-9]+)*)`/g
const refs = text => [...text.matchAll(SKILL_REF)].map(match => match[1])

const section = (markdown, heading) => {
  const start = markdown.indexOf(`## ${heading}`)
  if (start === -1) return ''
  const next = markdown.indexOf('\n## ', start + 3)
  return markdown.slice(start, next === -1 ? undefined : next)
}

export const buildSkillGraph = (repoRoot = REPO_ROOT) => {
  const canonicalRoot = join(repoRoot, '.agentic', 'source', 'skills')
  const canonical = readdirSync(canonicalRoot)
  const lock = JSON.parse(readFileSync(join(repoRoot, 'skills-lock.json'), 'utf8')).skills
  const known = new Set([...canonical, ...Object.keys(lock)])
  const edges = []
  const tasks = []

  const routing = section(readFileSync(join(repoRoot, 'docs', 'agentic.md'), 'utf8'), 'Routing')
  for (const row of routing.split('\n').filter(line => /^\| (?!Task|---)/.test(line))) {
    const [task, entries, specialists] = row
      .split('|')
      .slice(1, 4)
      .map(cell => cell.trim())
    const taskId = `task:${tasks.length}`
    tasks.push({ id: taskId, label: task.replace(/`/g, '') })
    for (const entry of refs(entries)) {
      edges.push({ from: taskId, to: entry, type: 'routes-to' })
      for (const specialist of refs(specialists ?? '')) {
        edges.push({ from: entry, to: specialist, type: 'complements' })
      }
    }
  }
  for (const name of canonical) {
    const body = readFileSync(join(canonicalRoot, name, 'SKILL.md'), 'utf8')
    for (const specialist of refs(section(body, 'Specialists'))) {
      if (known.has(specialist)) edges.push({ from: name, to: specialist, type: 'complements' })
    }
  }

  const unique = [
    ...new Map(edges.map(edge => [`${edge.from}>${edge.to}>${edge.type}`, edge])).values(),
  ]
  const skills = [...known].map(name => {
    const path = existsSync(join(canonicalRoot, name, 'SKILL.md'))
      ? join(canonicalRoot, name, 'SKILL.md')
      : join(repoRoot, '.claude', 'skills', name, 'SKILL.md')
    const manual =
      existsSync(path) && /disable-model-invocation:\s*true/.test(readFileSync(path, 'utf8'))
    return { id: name, origin: lock[name]?.source ?? 'finance-os', manual }
  })
  return { tasks, skills, edges: unique }
}

// Complement edges between skills must not form a cycle (no router recursion).
export const findCycle = edges => {
  const next = new Map()
  for (const edge of edges.filter(e => e.type === 'complements')) {
    next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to])
  }
  const state = new Map()
  const stack = []
  const visit = node => {
    state.set(node, 'open')
    stack.push(node)
    for (const target of next.get(node) ?? []) {
      if (state.get(target) === 'open') return [...stack.slice(stack.indexOf(target)), target]
      if (!state.has(target)) {
        const cycle = visit(target)
        if (cycle) return cycle
      }
    }
    stack.pop()
    state.set(node, 'done')
    return null
  }
  for (const node of next.keys()) {
    if (!state.has(node)) {
      const cycle = visit(node)
      if (cycle) return cycle
    }
  }
  return null
}

export const toMermaid = ({ tasks, skills, edges }) => {
  const id = name => name.replace(/[^a-z0-9]/gi, '_')
  const used = new Set(edges.flatMap(edge => [edge.from, edge.to]))
  const lines = ['flowchart LR']
  for (const task of tasks) lines.push(`  ${id(task.id)}(["${task.label}"])`)
  for (const skill of skills.filter(s => used.has(s.id))) {
    const shape = skill.origin === 'finance-os' ? `["${skill.id}"]` : `("${skill.id}")`
    lines.push(`  ${id(skill.id)}${shape}`)
  }
  for (const edge of edges) {
    lines.push(`  ${id(edge.from)} ${edge.type === 'routes-to' ? '-->' : '-.->'} ${id(edge.to)}`)
  }
  lines.push('  classDef manual stroke-dasharray: 4 2')
  const manual = skills.filter(s => s.manual && used.has(s.id)).map(s => id(s.id))
  if (manual.length) lines.push(`  class ${manual.join(',')} manual`)
  return lines.join('\n')
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const graph = buildSkillGraph()
  console.log(process.argv.includes('--json') ? JSON.stringify(graph, null, 2) : toMermaid(graph))
}
