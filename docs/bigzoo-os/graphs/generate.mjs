#!/usr/bin/env node
// Regenerates docs/bigzoo-os/graphs/generated.md (P-11) from the real repository:
// - project graph and task options: `moon project-graph --json` (Moon 2.x);
// - declared workspace dependencies: every workspace package.json (`workspace:` ranges);
// - source imports: `@finance-os/<name>` specifiers under each project's src/;
// - CI jobs: `jobs.<id>.needs` in .github/workflows/ci.yml.
// It fails (exit 1) on a dependency cycle or a domain-boundary violation, and with
// `--check` when generated.md is out of date. Run from the repository root:
//   node docs/bigzoo-os/graphs/generate.mjs [--check] [--input <project-graph.json>]
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = process.cwd()
const outFile = join(root, 'docs/bigzoo-os/graphs/generated.md')
const args = process.argv.slice(2)
const check = args.includes('--check')
const inputIndex = args.indexOf('--input')
const localMoon = join(root, 'node_modules/.bin/moon')

const DOMAIN_PACKAGES = new Set(['home', 'rift', 'chess'])
const byText = (a, b) => a.localeCompare(b)

const raw =
  inputIndex >= 0
    ? readFileSync(args[inputIndex + 1], 'utf8')
    : execFileSync(existsSync(localMoon) ? localMoon : 'moon', ['project-graph', '--json'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      })
const graph = JSON.parse(raw)
const projects = Object.values(graph.data)
  .filter(project => project.id !== 'root')
  .sort((a, b) => a.id.localeCompare(b.id))
const byId = new Map(projects.map(project => [project.id, project]))
const byAlias = new Map()
for (const project of projects) {
  for (const alias of project.aliases ?? []) byAlias.set(alias.alias, project.id)
}

const moonEdges = new Set()
for (const [from, to] of graph.graph.edges) {
  const a = graph.data[from]?.id
  const b = graph.data[to]?.id
  if (a && b && a !== 'root' && b !== 'root') moonEdges.add(`${a}>${b}`)
}

// Declared workspace dependencies (dependencies, devDependencies, peerDependencies).
const declaredEdges = new Set()
for (const project of projects) {
  const manifest = join(root, project.source, 'package.json')
  if (!existsSync(manifest)) continue
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const [name, range] of Object.entries(pkg[field] ?? {})) {
      const target = byAlias.get(name)
      if (target && String(range).startsWith('workspace:'))
        declaredEdges.add(`${project.id}>${target}`)
    }
  }
}

// Source imports of workspace packages.
const SKIP = new Set([
  'node_modules',
  'dist',
  'build',
  'generated',
  '.output',
  '.tanstack',
  'target',
])
const importEdges = new Set()
const walk = (dir, visit) => {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) walk(path, visit)
    else if (/\.(m?[jt]sx?)$/.test(entry)) visit(path)
  }
}
const specifier = /(?:from\s+|import\s*\(\s*|import\s+)['"](@finance-os\/[a-z0-9-]+)/g
for (const project of projects) {
  const src = join(root, project.source, 'src')
  if (!existsSync(src) || project.language !== 'typescript') continue
  walk(src, file => {
    for (const match of readFileSync(file, 'utf8').matchAll(specifier)) {
      const target = byAlias.get(match[1])
      if (target && target !== project.id) importEdges.add(`${project.id}>${target}`)
    }
  })
}

// Strongly connected components (Tarjan) over a set of `a>b` edges.
const cycles = edges => {
  const adjacency = new Map()
  for (const edge of edges) {
    const [a, b] = edge.split('>')
    if (!adjacency.has(a)) adjacency.set(a, [])
    adjacency.get(a).push(b)
  }
  let index = 0
  const indices = new Map()
  const low = new Map()
  const stack = []
  const onStack = new Set()
  const found = []
  const strongConnect = node => {
    indices.set(node, index)
    low.set(node, index)
    index += 1
    stack.push(node)
    onStack.add(node)
    for (const next of adjacency.get(node) ?? []) {
      if (!indices.has(next)) {
        strongConnect(next)
        low.set(node, Math.min(low.get(node), low.get(next)))
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node), indices.get(next)))
      }
    }
    if (low.get(node) === indices.get(node)) {
      const component = []
      let member
      do {
        member = stack.pop()
        onStack.delete(member)
        component.push(member)
      } while (member !== node)
      if (component.length > 1) found.push(component.sort(byText))
    }
  }
  for (const node of adjacency.keys()) if (!indices.has(node)) strongConnect(node)
  return found
}

// Contract §5: a package never imports another domain package; platform packages never
// import a domain package. Applications may import domain packages.
const boundaryViolations = edges =>
  [...edges].filter(edge => {
    const [a, b] = edge.split('>')
    return byId.get(a)?.layer !== 'application' && DOMAIN_PACKAGES.has(b)
  })

const undeclaredImports = [...importEdges].filter(edge => !declaredEdges.has(edge)).sort(byText)
const results = {
  moon: { cycles: cycles(moonEdges), violations: boundaryViolations(moonEdges) },
  declared: { cycles: cycles(declaredEdges), violations: boundaryViolations(declaredEdges) },
  imports: { cycles: cycles(importEdges), violations: boundaryViolations(importEdges) },
}

const groupOf = project => {
  if (project.language === 'go' || project.language === 'rust' || project.language === 'python')
    return 'polyglot'
  if (project.layer === 'application') return 'apps'
  if (DOMAIN_PACKAGES.has(project.id)) return 'domains'
  if ((project.config.tags ?? []).includes('frontend')) return 'frontend'
  return 'platform'
}
const GROUPS = [
  ['apps', 'TypeScript applications'],
  ['domains', 'Domain packages'],
  ['platform', 'Platform libraries'],
  ['frontend', 'Frontend libraries'],
  ['polyglot', 'Go, Rust and Python projects (no import edge: database, subprocess or HTTP)'],
]
const nodeId = id => id.replaceAll('-', '_')
const label = project =>
  `${nodeId(project.id)}["${project.id}<br/><small>${project.source} · ${project.language}${
    project.config.tags?.length ? ` · ${project.config.tags.join(',')}` : ''
  }</small>"]`

const packageMermaid = [
  'flowchart LR',
  ...GROUPS.flatMap(([group, title]) => {
    const members = projects.filter(project => groupOf(project) === group)
    if (members.length === 0) return []
    return [
      `  subgraph ${group}["${title}"]`,
      ...members.map(project => `    ${label(project)}`),
      '  end',
    ]
  }),
  ...[...moonEdges].sort(byText).map(edge => {
    const [a, b] = edge.split('>')
    return `  ${nodeId(a)} -->|imports| ${nodeId(b)}`
  }),
].join('\n')

// Moon tasks.
const taskRows = []
const taskEdges = new Set()
for (const project of projects) {
  for (const [task, config] of Object.entries(project.config.tasks ?? {}).sort((a, b) =>
    byText(a[0], b[0])
  )) {
    const options = config.options ?? {}
    const runInCi = options.runInCi ?? options.runInCI ?? true
    const deps = config.deps ?? []
    taskRows.push(
      `| \`${project.id}:${task}\` | \`${String(config.command ?? '').replaceAll('|', '\\|')}\` | ${
        deps.length ? deps.map(dep => `\`${dep}\``).join(', ') : ''
      } | ${runInCi === false ? 'no' : 'yes'} |`
    )
    for (const dep of deps) {
      if (dep.startsWith('^:') || dep.startsWith('~:')) continue
      taskEdges.add(`${project.id}:${task}>${dep}`)
    }
  }
}
const taskMermaid = [
  'flowchart LR',
  '  upstream["^:typecheck of every upstream project<br/><small>(edges of the package graph)</small>"]',
  ...projects
    .filter(project => (project.config.tasks?.typecheck?.deps ?? []).includes('^:typecheck'))
    .map(
      project =>
        `  ${nodeId(project.id)}_typecheck["${project.id}:typecheck"] -->|task dep| upstream`
    ),
  ...[...taskEdges].sort(byText).map(edge => {
    const [from, to] = edge.split('>')
    return `  ${nodeId(from).replace(':', '_')}["${from}"] -->|task dep| ${nodeId(to).replace(':', '_')}["${to}"]`
  }),
].join('\n')

// CI jobs (needs).
const ciText = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
const jobsBlock = ciText.slice(ciText.indexOf('\njobs:\n'))
const jobs = []
let current
for (const line of jobsBlock.split('\n')) {
  const job = /^ {2}([a-z0-9_-]+):\s*$/.exec(line)
  if (job) {
    current = { id: job[1], name: '', needs: [] }
    jobs.push(current)
    continue
  }
  if (!current) continue
  const name = /^ {4}name:\s*(.+)$/.exec(line)
  if (name) current.name = name[1].replaceAll("'", '').replaceAll('"', '')
  const needs =
    /^ {4}needs:\s*\[(.*)\]\s*$/.exec(line) ?? /^ {4}needs:\s*([a-z0-9_-]+)\s*$/.exec(line)
  if (needs)
    current.needs = needs[1]
      .split(',')
      .map(value => value.trim())
      .filter(Boolean)
}
const ciMermaid = [
  'flowchart LR',
  ...jobs.map(job => `  ${nodeId(job.id)}["${job.id}<br/><small>${job.name}</small>"]`),
  ...jobs.flatMap(job => job.needs.map(need => `  ${nodeId(need)} -->|needs| ${nodeId(job.id)}`)),
].join('\n')
const ciCycles = cycles(
  new Set(jobs.flatMap(job => job.needs.map(need => `${job.id}>${String(need)}`)))
)

const verdict = (name, result) =>
  `| ${name} | ${result.cycles.length === 0 ? 'none' : result.cycles.map(c => c.join(' ↔ ')).join('; ')} | ${
    result.violations.length === 0 ? 'none' : result.violations.join(', ')
  } |`

const markdown = `# Generated graphs (P-11)

Generated by \`node docs/bigzoo-os/graphs/generate.mjs\` from \`moon project-graph --json\`, the workspace
\`package.json\` files, \`@finance-os/*\` imports under each project's \`src/\` and \`.github/workflows/ci.yml\`.
Do not edit by hand; \`--check\` fails when this file is stale. Semantics and the runtime graph: [README](README.md).

## Checks

| Edge source | Cycles | Domain-boundary violations |
|---|---|---|
${verdict(`Moon project graph (${moonEdges.size} edges)`, results.moon)}
${verdict(`Declared workspace dependencies (${declaredEdges.size} edges)`, results.declared)}
${verdict(`Source imports (${importEdges.size} edges)`, results.imports)}

CI job cycles: ${ciCycles.length === 0 ? 'none' : ciCycles.map(c => c.join(' ↔ ')).join('; ')}.
Imports not declared in package.json: ${
  undeclaredImports.length === 0 ? 'none' : undeclaredImports.map(edge => `\`${edge}\``).join(', ')
}.

A domain-boundary violation is an edge from a non-application project to \`home\`, \`rift\` or \`chess\` (contract §5).

## Package graph (imports)

Edge \`a --> b\`: project \`a\` depends on workspace package \`b\` (Moon production dependency, inferred from
\`package.json\`). ${projects.length} projects.

\`\`\`mermaid
${packageMermaid}
\`\`\`

## Moon task graph (task dependencies)

Edge \`a --> b\`: task \`a\` runs after task \`b\`. \`^:typecheck\` expands along the package graph.
Tasks with \`runInCI: no\` are left out of \`moon ci\` and run in their own CI job.

\`\`\`mermaid
${taskMermaid}
\`\`\`

| Task | Command | Depends on | moon ci |
|---|---|---|---|
${taskRows.join('\n')}

## CI job graph (needs)

Edge \`a --> b\`: job \`b\` needs job \`a\`. Branch protection requires \`ci-gate\` only.

\`\`\`mermaid
${ciMermaid}
\`\`\`
`

const failures = [
  ...Object.entries(results).flatMap(([name, result]) => [
    ...result.cycles.map(cycle => `${name}: cycle ${cycle.join(', ')}`),
    ...result.violations.map(edge => `${name}: domain boundary ${edge}`),
  ]),
  ...ciCycles.map(cycle => `ci: cycle ${cycle.join(', ')}`),
]

if (check) {
  const current = existsSync(outFile) ? readFileSync(outFile, 'utf8') : ''
  if (current !== markdown)
    failures.push(`${relative(root, outFile)} is stale: rerun the generator`)
} else {
  writeFileSync(outFile, markdown)
  console.log(`wrote ${relative(root, outFile)}`)
}
console.log(
  `projects=${projects.length} moonEdges=${moonEdges.size} declaredEdges=${declaredEdges.size} importEdges=${importEdges.size} ciJobs=${jobs.length}`
)
if (failures.length > 0) {
  for (const failure of failures) console.error(failure)
  process.exit(1)
}
console.log('no cycle, no domain-boundary violation')
