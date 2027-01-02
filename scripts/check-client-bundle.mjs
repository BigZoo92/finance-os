#!/usr/bin/env node
// Client bundle denylist: the browser build of apps/web must never contain
// server-only modules, environment names, or secret-bearing identifiers.
// Runs after `pnpm web:build` and fails on the first forbidden token.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DEFAULT_CLIENT_DIR = join(REPO_ROOT, 'apps', 'web', '.output', 'public')

/**
 * Tokens that identify server-only code or secrets. Each entry is a literal
 * substring searched in every client JavaScript file.
 */
export const FORBIDDEN_CLIENT_TOKENS = [
  // Server-only workspace packages.
  '@finance-os/db',
  '@finance-os/env',
  '@finance-os/powens',
  '@finance-os/external-investments',
  '@finance-os/provider-runtime',
  '@finance-os/redis',
  '@finance-os/broker',
  '@finance-os/market-data',
  // Server-only libraries.
  'drizzle-orm',
  'postgres-js',
  'node:crypto',
  'node:fs',
  // Server environment names and secret identifiers.
  'DATABASE_URL',
  'REDIS_URL',
  'PRIVATE_ACCESS_TOKEN',
  'API_INTERNAL_TOKEN',
  'INTERNAL_SERVICE_TOKEN',
  'AUTH_SESSION_SECRET',
  'AUTH_ADMIN_PASSWORD_HASH',
  'AUTH_PASSWORD_HASH',
  'APP_ENCRYPTION_KEY',
  'POWENS_CLIENT_SECRET',
  'BINANCE_SPOT_API_SECRET',
  'BINANCE_SPOT_API_KEY',
  'IBKR_FLEX_TOKEN',
  'IBKR_FLEX_QUERY_IDS',
  'AI_OPENAI_API_KEY',
  'AI_ANTHROPIC_API_KEY',
  'NEWS_PROVIDER_X_TWITTER_BEARER_TOKEN',
  'DISCORD_WEBHOOK_',
  'IBKR_PAPER_',
  'PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY',
  'NEO4J_PASSWORD',
  // BigZoo-OS domains: provider credentials stay server-side.
  'HOME_CONSO_API_TOKEN',
  'HOME_CONSO_API_PRM',
  'RIOT_API_KEY',
  'REPAIR_MODE_C_API_KEY',
]

const listJavaScriptFiles = directory => {
  const files = []
  const walk = current => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) {
        walk(fullPath)
      } else if (/\.(m?js)$/.test(entry.name)) {
        files.push(fullPath)
      }
    }
  }
  walk(directory)
  return files.sort()
}

/**
 * Returns every forbidden token found in the given client source texts.
 * Exported so the scanner is unit-testable without a build.
 */
export const findForbiddenClientTokens = (sources, tokens = FORBIDDEN_CLIENT_TOKENS) => {
  const findings = []
  for (const { path, content } of sources) {
    for (const token of tokens) {
      const index = content.indexOf(token)
      if (index !== -1) {
        findings.push({ path, token, offset: index })
      }
    }
  }
  return findings
}

export const checkClientBundle = (clientDir = DEFAULT_CLIENT_DIR) => {
  let stats
  try {
    stats = statSync(clientDir)
  } catch {
    throw new Error(`Client build output not found: ${clientDir} (run pnpm web:build first)`)
  }
  if (!stats.isDirectory()) {
    throw new Error(`Client build output is not a directory: ${clientDir}`)
  }

  const files = listJavaScriptFiles(clientDir)
  if (files.length === 0) {
    throw new Error(`No client JavaScript found under ${clientDir}`)
  }

  const sources = files.map(path => ({
    path: relative(REPO_ROOT, path),
    content: readFileSync(path, 'utf8'),
  }))
  return { fileCount: files.length, findings: findForbiddenClientTokens(sources) }
}

/**
 * BigZoo-OS bundle isolation (contract v1 §4, P-09). Heavy scene and chess libraries may only
 * load from the RIFT//OS and CHESS LAB routes: never in the shell (entry and its static
 * imports), the hub, login, Finance or Maison chunks. Markers are property names and strings
 * that survive minification.
 */
export const HEAVY_DEPENDENCIES = [
  { id: 'three', markers: ['isWebGLRenderer', 'isBufferGeometry'] },
  { id: '@react-three', markers: ['__r3f'] },
  {
    id: 'chess-ui',
    markers: ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', 'cg-wrap', 'cg-board'],
  },
]

/** TanStack route ids whose chunks may carry heavy dependencies. */
export const HEAVY_ALLOWED_ROUTE_PREFIXES = ['/_app/rift', '/_app/chess']

/**
 * Pre-existing exception: the Finance Mémoire graph lazily imports `three` core (through
 * 3d-force-graph) behind a dynamic import, after the page renders. Only `three` and only
 * through a dynamic import: a static preload or any other heavy dependency still fails.
 */
export const LEGACY_LAZY_THREE_ROUTES = ['/_app/ia/memoire/']

const STATIC_IMPORT = /(?:\bfrom|\bimport)\s*["'`](\.\.?\/[^"'`]+\.m?js)["'`]/g
const DYNAMIC_IMPORT = /\bimport\(\s*["'`](\.\.?\/[^"'`]+\.m?js)["'`]\s*\)/g

const resolveChunk = (from, specifier) => posix.join(posix.dirname(from), specifier)

const importsOf = (chunks, path, pattern) => {
  const content = chunks.get(path) ?? ''
  return [...content.matchAll(pattern)].map(match => resolveChunk(path, match[1]))
}

const heavyIn = (chunks, path) => {
  const content = chunks.get(path) ?? ''
  return HEAVY_DEPENDENCIES.filter(dependency =>
    dependency.markers.some(marker => content.includes(marker))
  ).map(dependency => dependency.id)
}

/** Breadth-first walk; `follow(path)` returns the next chunks, `stop` chunks are not expanded. */
const walk = (roots, follow, stop = new Set()) => {
  const seen = new Set()
  const queue = [...roots]
  while (queue.length > 0) {
    const path = queue.shift()
    if (seen.has(path)) continue
    seen.add(path)
    if (stop.has(path)) continue
    queue.push(...follow(path))
  }
  return seen
}

const staticOnly = chunks => path => importsOf(chunks, path, STATIC_IMPORT)
const staticAndDynamic = chunks => path => [
  ...importsOf(chunks, path, STATIC_IMPORT),
  ...importsOf(chunks, path, DYNAMIC_IMPORT),
]

/** Manifest route ids that are routes (not the root nor the `/_app` layout). */
export const pageRouteIds = routes =>
  Object.keys(routes).filter(routeId => routeId !== '__root__' && routeId !== '/_app')

/**
 * The shell: the client entry, the root and `/_app` preloads and everything they import
 * statically. `routes` is the TanStack Start manifest (route id to `{ preloads, scripts? }`,
 * paths like `/assets/x.js`); `chunks` maps those paths to their source.
 */
export const shellChunksOf = ({ routes, chunks }) => {
  const root = routes.__root__ ?? { preloads: [] }
  const entryScripts = (root.scripts ?? []).map(script => script.attrs?.src).filter(Boolean)
  const shellRoots = [
    ...entryScripts,
    ...(root.preloads ?? []),
    ...(routes['/_app']?.preloads ?? []),
  ]
  return walk(shellRoots, staticOnly(chunks))
}

/**
 * Chunks a route can load beyond the shell: its preloads and everything they import,
 * statically or lazily. Shell chunks dynamically import every route, so they are never
 * expanded here (and never returned).
 */
export const routeClosureOf = ({ routes, chunks, routeId, shell }) => {
  const reachable = walk(routes[routeId]?.preloads ?? [], staticAndDynamic(chunks), shell)
  return new Set([...reachable].filter(path => !shell.has(path)))
}

/**
 * Pure isolation check over the manifest `routes` and the `chunks` sources.
 * Returns one finding per (scope, chunk, dependency).
 */
export const findHeavyDependencyLeaks = ({ routes, chunks }) => {
  const findings = []
  const shell = shellChunksOf({ routes, chunks })

  for (const path of shell) {
    for (const dependency of heavyIn(chunks, path)) {
      findings.push({ scope: 'shell', path, dependency })
    }
  }

  for (const routeId of pageRouteIds(routes)) {
    if (HEAVY_ALLOWED_ROUTE_PREFIXES.some(prefix => routeId.startsWith(prefix))) continue
    const statics = walk(routes[routeId].preloads ?? [], staticOnly(chunks), shell)
    const legacyLazyThree = LEGACY_LAZY_THREE_ROUTES.includes(routeId)
    for (const path of routeClosureOf({ routes, chunks, routeId, shell })) {
      for (const dependency of heavyIn(chunks, path)) {
        if (legacyLazyThree && dependency === 'three' && !statics.has(path)) continue
        findings.push({ scope: routeId, path, dependency })
      }
    }
  }
  return findings
}

const findStartManifest = outputDir => {
  const serverDir = join(outputDir, 'server')
  const stack = [serverDir]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) stack.push(fullPath)
      else if (/^_tanstack-start-manifest.*\.mjs$/.test(entry.name)) return fullPath
    }
  }
  throw new Error(`TanStack Start manifest not found under ${serverDir} (run pnpm web:build first)`)
}

/** Loads the TanStack Start manifest routes and every client JavaScript chunk by URL path. */
export const loadClientGraph = async (clientDir = DEFAULT_CLIENT_DIR) => {
  const manifestModule = await import(
    pathToFileURL(findStartManifest(resolve(clientDir, '..'))).href
  )
  const { routes } = manifestModule.tsrStartManifest()
  const chunks = new Map(
    listJavaScriptFiles(clientDir).map(path => [
      `/${relative(clientDir, path).split(sep).join('/')}`,
      readFileSync(path, 'utf8'),
    ])
  )
  return { routes, chunks }
}

export const checkHeavyDependencyIsolation = async (clientDir = DEFAULT_CLIENT_DIR) => {
  const { routes, chunks } = await loadClientGraph(clientDir)
  return {
    routeCount: Object.keys(routes).length,
    findings: findHeavyDependencyLeaks({ routes, chunks }),
  }
}

const main = async () => {
  const dirArg = process.argv.find(arg => arg.startsWith('--dir='))
  const clientDir = dirArg ? resolve(REPO_ROOT, dirArg.slice('--dir='.length)) : DEFAULT_CLIENT_DIR
  const { fileCount, findings } = checkClientBundle(clientDir)

  if (findings.length > 0) {
    console.error(
      `Client bundle denylist failed (${findings.length} finding(s) in ${fileCount} files):`
    )
    for (const finding of findings) {
      console.error(`- ${finding.path}: contains "${finding.token}" at offset ${finding.offset}`)
    }
    process.exitCode = 1
    return
  }

  console.log(`Client bundle denylist passed: ${fileCount} client files, 0 forbidden tokens.`)

  const isolation = await checkHeavyDependencyIsolation(clientDir)
  if (isolation.findings.length > 0) {
    console.error(`Bundle isolation failed (${isolation.findings.length} finding(s)):`)
    for (const finding of isolation.findings) {
      console.error(`- ${finding.scope}: ${finding.path} carries ${finding.dependency}`)
    }
    process.exitCode = 1
    return
  }
  console.log(
    `Bundle isolation passed: ${isolation.routeCount} routes, heavy dependencies only under ${HEAVY_ALLOWED_ROUTE_PREFIXES.join(', ')}.`
  )
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
