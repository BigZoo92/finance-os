/**
 * Sanitized evidence bundle (pure).
 *
 * Everything that comes from a provider or an exception (messages, stacks,
 * response bodies) is untrusted third-party text. It is:
 * - reduced: response samples keep their structure only (every leaf becomes a
 *   type placeholder), so no consumption figure, financial record, PRM or
 *   token survives, whatever the key names are;
 * - cleaned: control and bidi characters removed, secrets and long numbers
 *   redacted, size capped;
 * - fenced: rendered inside a fence longer than any backtick or tilde run of
 *   the content, every line prefixed with `| `, so it can neither close the
 *   fence nor start a heading, list or instruction line.
 * The task instructions, allowed paths and commands never derive from this
 * text (see `repair/task.ts`).
 */
import type { IncidentCategory } from '@finance-os/provider-runtime/run-report'

export const UNTRUSTED_TEXT_LIMIT = 4_000

// oxlint-disable-next-line no-control-regex -- stripping control characters is the purpose
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g
// oxlint-disable-next-line no-control-regex -- stripping ANSI escapes is the purpose
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/https?:\/\/\S+/gi, '[url]'],
  [/\b(?:bearer|basic)\s+[\w.~+/=-]+/gi, '[auth]'],
  [
    /\b(?:api[_-]?key|token|secret|password|passwd|signature|session|cookie)\s*[:=]\s*\S+/gi,
    '[secret]',
  ],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[jwt]'],
  [/\b[A-Za-z0-9_-]{32,}\b/g, '[token]'],
  [/\b\d{6,}\b/g, '[n]'],
]

/** Cleans untrusted text: control chars, ANSI, secrets, size. Never throws. */
export const sanitizeUntrustedText = (value: unknown, limit = UNTRUSTED_TEXT_LIMIT): string => {
  let text: string
  try {
    text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))
  } catch {
    text = '[unserializable]'
  }
  text = text.replace(ANSI, '').replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '')
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    text = text.replace(pattern, replacement)
  }
  return text.length > limit
    ? `${text.slice(0, limit)}\n[tronqué: ${text.length - limit} caractères]`
    : text
}

/** Renders untrusted text as an inert quoted block that cannot break out of its fence. */
export const fenceUntrusted = (label: string, text: string): string => {
  const longestRun = Math.max(2, ...[...text.matchAll(/[`~]+/g)].map(match => match[0].length))
  const fence = '~'.repeat(longestRun + 1)
  const quoted = text
    .split('\n')
    .map(line => `| ${line}`)
    .join('\n')
  return `${fence}text untrusted:${label.replace(/[^a-z0-9_-]/gi, '')}\n${quoted}\n${fence}`
}

// --- Structure-only samples and schema diff --------------------------------

export type ShapeType = 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array'

const typeOf = (value: unknown): ShapeType =>
  value === null
    ? 'null'
    : Array.isArray(value)
      ? 'array'
      : typeof value === 'object'
        ? 'object'
        : typeof value === 'number' || typeof value === 'bigint'
          ? 'number'
          : typeof value === 'boolean'
            ? 'boolean'
            : 'string'

const MAX_SHAPE_DEPTH = 8
const MAX_SHAPE_KEYS = 200
const safeKey = (key: string) => sanitizeUntrustedText(key, 64).replace(/[\n|]/g, ' ')

/** Flattens a JSON value into `path -> type` (arrays use their first element as `[]`). */
export const shapeOf = (value: unknown): ReadonlyMap<string, ShapeType> => {
  const out = new Map<string, ShapeType>()
  const walk = (node: unknown, path: string, depth: number) => {
    if (out.size >= MAX_SHAPE_KEYS) return
    out.set(path || '$', typeOf(node))
    if (depth >= MAX_SHAPE_DEPTH || node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      if (node.length > 0) walk(node[0], `${path}[]`, depth + 1)
      return
    }
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      walk(child, `${path}.${safeKey(key)}`, depth + 1)
    }
  }
  walk(value, '', 0)
  return out
}

/** Replaces every leaf by its type, keeping the structure (no value survives). */
export const skeletonOf = (value: unknown, depth = 0): unknown => {
  if (depth >= MAX_SHAPE_DEPTH) return '<…>'
  if (value === null || typeof value !== 'object') return `<${typeOf(value)}>`
  if (Array.isArray(value)) {
    return value.length === 0 ? [] : [skeletonOf(value[0], depth + 1), `<${value.length} éléments>`]
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .slice(0, 50)
      .map(([key, child]) => [safeKey(key), skeletonOf(child, depth + 1)])
  )
}

export interface SchemaDiffEntry {
  readonly path: string
  readonly change: 'missing' | 'unexpected' | 'type_changed'
  readonly expected: ShapeType | null
  readonly actual: ShapeType | null
}

export const diffShapes = (expected: unknown, actual: unknown): ReadonlyArray<SchemaDiffEntry> => {
  const want = shapeOf(expected)
  const got = shapeOf(actual)
  const diff: SchemaDiffEntry[] = []
  for (const [path, type] of want) {
    const other = got.get(path)
    if (other === undefined) diff.push({ path, change: 'missing', expected: type, actual: null })
    else if (other !== type)
      diff.push({ path, change: 'type_changed', expected: type, actual: other })
  }
  for (const [path, type] of got) {
    if (!want.has(path)) diff.push({ path, change: 'unexpected', expected: null, actual: type })
  }
  return diff.slice(0, 100)
}

// --- Bundle ------------------------------------------------------------------

export interface EvidenceInput {
  readonly incidentId: number
  readonly provider: string
  readonly category: IncidentCategory
  readonly connectorVersion: string
  readonly fingerprint: string
  readonly error?: { readonly name?: string; readonly message?: string; readonly stack?: string }
  /** A known-good sample (or contract fixture) of the expected response. */
  readonly expectedSample?: unknown
  /** The response that failed; only its structure is kept. */
  readonly actualSample?: unknown
  readonly sourceLocations: ReadonlyArray<string>
  readonly reproduction: { readonly deterministic: boolean; readonly fixturePath?: string } | null
  readonly testCommands: ReadonlyArray<string>
}

export interface EvidenceBundle {
  readonly incidentId: number
  readonly provider: string
  readonly category: IncidentCategory
  readonly connectorVersion: string
  readonly fingerprint: string
  readonly errorName: string | null
  /** Sanitized message and stack (untrusted, render with `fenceUntrusted`). */
  readonly untrustedMessage: string | null
  readonly untrustedStack: string | null
  readonly schemaDiff: ReadonlyArray<SchemaDiffEntry>
  /** Structure-only skeleton of the failing response (untrusted keys, sanitized). */
  readonly responseSkeleton: string | null
  readonly sourceLocations: ReadonlyArray<string>
  readonly reproduction: { readonly deterministic: boolean; readonly fixturePath: string | null }
  readonly testCommands: ReadonlyArray<string>
}

const SAFE_PATH = /^[\w./-]{1,200}$/
const SAFE_COMMAND = /^[\w ./:=@-]{1,200}$/

const stackFrames = (stack: string) =>
  stack
    .split('\n')
    .filter(line => /^\s*at\s/.test(line))
    .slice(0, 12)
    .map(line => line.replace(/\(?\/[^\s)]*\/(?=(?:apps|packages|crates|infra)\/)/g, '('))
    .join('\n')

export const buildEvidenceBundle = (input: EvidenceInput): EvidenceBundle => ({
  incidentId: input.incidentId,
  provider: input.provider,
  category: input.category,
  connectorVersion: /^[\w.@+-]{1,40}$/.test(input.connectorVersion)
    ? input.connectorVersion
    : 'unknown',
  fingerprint: input.fingerprint,
  errorName: input.error?.name ? sanitizeUntrustedText(input.error.name, 80) : null,
  untrustedMessage: input.error?.message ? sanitizeUntrustedText(input.error.message, 1_000) : null,
  untrustedStack: input.error?.stack
    ? sanitizeUntrustedText(stackFrames(input.error.stack), 2_000)
    : null,
  schemaDiff:
    input.expectedSample !== undefined && input.actualSample !== undefined
      ? diffShapes(input.expectedSample, input.actualSample)
      : [],
  responseSkeleton:
    input.actualSample === undefined
      ? null
      : sanitizeUntrustedText(JSON.stringify(skeletonOf(input.actualSample), null, 2), 3_000),
  // Paths and commands are trusted metadata from the connector, still validated.
  sourceLocations: input.sourceLocations.filter(path => SAFE_PATH.test(path)).slice(0, 20),
  reproduction: {
    deterministic: input.reproduction?.deterministic === true,
    fixturePath:
      input.reproduction?.fixturePath && SAFE_PATH.test(input.reproduction.fixturePath)
        ? input.reproduction.fixturePath
        : null,
  },
  testCommands: input.testCommands.filter(command => SAFE_COMMAND.test(command)).slice(0, 10),
})
