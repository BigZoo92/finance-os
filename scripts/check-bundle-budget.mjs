#!/usr/bin/env node
/**
 * Client bundle budget, scoped by route domain (BigZoo-OS Q-05).
 *
 * The built web client is split with the TanStack Start manifest (the same chunk graph as
 * check-client-bundle.mjs): the shell (entry and its static imports), then for each domain
 * the chunks its routes can load beyond the shell, statically or lazily. Budgets in
 * apps/web/bundle-budget.json apply per scope:
 *
 * - `shell`: the entry and everything it imports statically (every page pays it).
 * - `finance`, `maison`, `rift`, `chess`: everything the domain's routes can load beyond the
 *   shell, statically or lazily, shared chunks included. Page routes outside Maison, RIFT//OS
 *   and CHESS LAB (hub, login, Finance pages) count as Finance.
 * - `core`: every client chunk except those reachable only from RIFT//OS or CHESS LAB routes,
 *   unattributed chunks included. It replaces the old all-chunk total; on a build without Rift
 *   and Chess it equals that total.
 *
 * Each scope may set `jsGzipBytes`, `jsRawBytes` and `largestJsChunkGzipBytes`; CSS keeps one
 * global `cssGzipBytes`. Budgets are measured baselines with headroom, not aspirations: raise
 * them deliberately, in the change that explains the growth.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import {
  loadClientGraph,
  pageRouteIds,
  routeClosureOf,
  shellChunksOf,
} from './check-client-bundle.mjs'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const DEFAULT_CLIENT_DIR = join(REPO_ROOT, 'apps', 'web', '.output', 'public')
export const DEFAULT_BUDGET_FILE = join(REPO_ROOT, 'apps', 'web', 'bundle-budget.json')

/** Route id prefixes of the non-Finance domains; every other page route belongs to Finance. */
export const DOMAIN_ROUTE_PREFIXES = {
  maison: ['/_app/maison'],
  rift: ['/_app/rift'],
  chess: ['/_app/chess'],
}

/** Domains whose exclusive chunks are budgeted separately from `core`. */
export const SEPARATELY_BUDGETED_DOMAINS = ['rift', 'chess']

/** Every scope must carry a budget: a renamed or forgotten scope cannot pass silently. */
export const BUDGETED_SCOPES = ['core', 'shell', 'finance', 'maison', 'rift', 'chess']

export const domainOfRoute = routeId =>
  Object.entries(DOMAIN_ROUTE_PREFIXES).find(([, prefixes]) =>
    prefixes.some(prefix => routeId.startsWith(prefix))
  )?.[0] ?? 'finance'

const sizeOf = content => {
  const raw = Buffer.from(content)
  return { raw: raw.byteLength, gzip: gzipSync(raw, { level: 9 }).byteLength }
}

/** Sums a set of chunk paths; `sizes` maps a path to `{ raw, gzip }`. */
export const summarize = (paths, sizes) => {
  let jsRawBytes = 0
  let jsGzipBytes = 0
  let largest = { name: '', raw: 0, gzip: 0 }
  for (const path of paths) {
    const size = sizes.get(path)
    if (!size) continue
    jsRawBytes += size.raw
    jsGzipBytes += size.gzip
    if (size.gzip > largest.gzip) largest = { name: path, ...size }
  }
  return { jsFiles: paths.size, jsRawBytes, jsGzipBytes, largestJsChunk: largest }
}

/** Pure: scope chunk sets from the manifest `routes` and the `chunks` sources. */
export const scopeChunks = ({ routes, chunks }) => {
  const shell = shellChunksOf({ routes, chunks })
  const domains = { finance: new Set(), maison: new Set(), rift: new Set(), chess: new Set() }
  for (const routeId of pageRouteIds(routes)) {
    const target = domains[domainOfRoute(routeId)]
    for (const path of routeClosureOf({ routes, chunks, routeId, shell })) target.add(path)
  }
  const sharedWithCore = path => domains.finance.has(path) || domains.maison.has(path)
  const separate = new Set(
    SEPARATELY_BUDGETED_DOMAINS.flatMap(domain => [...domains[domain]]).filter(
      path => !sharedWithCore(path)
    )
  )
  const core = new Set([...chunks.keys()].filter(path => !separate.has(path)))
  return { shell, core, ...domains }
}

export const measureScopes = ({ routes, chunks }) => {
  const sizes = new Map([...chunks].map(([path, content]) => [path, sizeOf(content)]))
  const scopes = scopeChunks({ routes, chunks })
  return {
    total: summarize(new Set(chunks.keys()), sizes),
    scopes: Object.fromEntries(
      Object.entries(scopes).map(([name, paths]) => [name, summarize(paths, sizes)])
    ),
  }
}

export const measureCss = assetsDir =>
  readdirSync(assetsDir)
    .filter(name => name.endsWith('.css'))
    .reduce((total, name) => total + sizeOf(readFileSync(join(assetsDir, name))).gzip, 0)

const SCOPE_METRICS = [
  { metric: 'jsGzipBytes', read: scope => scope.jsGzipBytes },
  { metric: 'jsRawBytes', read: scope => scope.jsRawBytes },
  { metric: 'largestJsChunkGzipBytes', read: scope => scope.largestJsChunk.gzip },
]

/**
 * Lists exceeded budgets. A budgeted scope must exist in the measurement and every scope in
 * `requiredScopes` must carry a budget, so a renamed or forgotten scope cannot pass silently.
 */
export const evaluateBudget = (measurement, budget, requiredScopes = BUDGETED_SCOPES) => {
  const violations = []
  const scopeBudgets = budget.scopes ?? {}
  for (const name of requiredScopes) {
    if (!scopeBudgets[name]) violations.push({ metric: `${name}.budget`, actual: 0, limit: 0 })
  }
  for (const [name, limits] of Object.entries(scopeBudgets)) {
    const scope = measurement.scopes[name]
    if (!scope) {
      violations.push({ metric: `${name}.scope`, actual: 0, limit: 0 })
      continue
    }
    for (const { metric, read } of SCOPE_METRICS) {
      const limit = limits[metric]
      if (typeof limit === 'number' && read(scope) > limit) {
        violations.push({ metric: `${name}.${metric}`, actual: read(scope), limit })
      }
    }
  }
  if (typeof budget.cssGzipBytes === 'number' && measurement.cssGzipBytes > budget.cssGzipBytes) {
    violations.push({
      metric: 'cssGzipBytes',
      actual: measurement.cssGzipBytes,
      limit: budget.cssGzipBytes,
    })
  }
  return violations
}

export const checkBundleBudget = async ({
  clientDir = DEFAULT_CLIENT_DIR,
  budgetFile = DEFAULT_BUDGET_FILE,
} = {}) => {
  const assetsDir = join(clientDir, 'assets')
  if (!statSync(assetsDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Client assets not found at ${assetsDir}; build the web app first.`)
  }
  const budget = JSON.parse(readFileSync(budgetFile, 'utf8'))
  const measurement = {
    ...measureScopes(await loadClientGraph(clientDir)),
    cssGzipBytes: measureCss(assetsDir),
  }
  return { measurement, budget, violations: evaluateBudget(measurement, budget) }
}

const formatKb = bytes => `${(bytes / 1024).toFixed(1)} kB`

export const formatScope = (name, scope) =>
  `${name}: ${scope.jsFiles} JS chunks, ${formatKb(scope.jsGzipBytes)} gzip ` +
  `(${formatKb(scope.jsRawBytes)} raw), largest ${scope.largestJsChunk.name || '-'} ` +
  `${formatKb(scope.largestJsChunk.gzip)} gzip`

const isDirectRun = () => {
  const entry = process.argv[1]
  return typeof entry === 'string' && resolve(entry) === fileURLToPath(import.meta.url)
}

if (isDirectRun()) {
  const dirArg = process.argv.find(arg => arg.startsWith('--dir='))
  const clientDir = dirArg ? resolve(dirArg.slice('--dir='.length)) : DEFAULT_CLIENT_DIR
  checkBundleBudget({ clientDir })
    .then(({ measurement, violations }) => {
      const lines = [
        formatScope('total', measurement.total),
        ...Object.entries(measurement.scopes).map(([name, scope]) => formatScope(name, scope)),
        `css: ${formatKb(measurement.cssGzipBytes)} gzip`,
      ]
      if (violations.length > 0) {
        console.error(`Client bundle budget exceeded:\n${lines.join('\n')}`)
        for (const violation of violations) {
          console.error(`- ${violation.metric}: ${violation.actual} > ${violation.limit}`)
        }
        process.exitCode = 1
        return
      }
      console.log(`Client bundle budget passed:\n${lines.join('\n')}`)
    })
    .catch(error => {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    })
}
