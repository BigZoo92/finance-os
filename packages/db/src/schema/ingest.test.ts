import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { ingestCursor, ingestRawDocument, ingestTarget } from './ingest'

// Shared cross-language contracts (docs/bigzoo-os/contract.md §7), also validated
// by the Go collector (apps/collector/internal/ingest/contract_test.go).
const contracts = join(dirname(fileURLToPath(import.meta.url)), '../../../../contracts')

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Schema = { [keyword: string]: Json }

const readJson = (path: string): Json => JSON.parse(readFileSync(path, 'utf8')) as Json

const isObject = (value: Json): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const typeOf = (value: Json): string[] => {
  if (value === null) return ['null']
  if (Array.isArray(value)) return ['array']
  if (typeof value === 'number') return Number.isInteger(value) ? ['integer', 'number'] : ['number']
  return [typeof value === 'object' ? 'object' : typeof value]
}

/**
 * The JSON Schema 2020-12 keywords the contracts use. An unsupported keyword is
 * an error, so this subset can never accept a document silently.
 */
const validate = (schema: Schema, value: Json, at = '$'): string[] => {
  const errors: string[] = []
  const fail = (message: string) => errors.push(`${at}: ${message}`)
  for (const [keyword, arg] of Object.entries(schema)) {
    switch (keyword) {
      case '$schema':
      case '$id':
      case 'title':
      case 'description':
        break
      case 'type': {
        const allowed = Array.isArray(arg) ? arg : [arg]
        if (!typeOf(value).some(t => allowed.includes(t))) fail(`type ${JSON.stringify(arg)}`)
        break
      }
      case 'enum':
        if (!(arg as Json[]).some(option => JSON.stringify(option) === JSON.stringify(value)))
          fail('not in enum')
        break
      case 'const':
        if (JSON.stringify(arg) !== JSON.stringify(value)) fail(`not const ${JSON.stringify(arg)}`)
        break
      case 'pattern':
        if (typeof value === 'string' && !new RegExp(arg as string, 'u').test(value))
          fail(`pattern ${JSON.stringify(arg)}`)
        break
      case 'format':
        if (arg !== 'date-time') fail(`unsupported format ${JSON.stringify(arg)}`)
        else if (
          typeof value === 'string' &&
          (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value) ||
            Number.isNaN(Date.parse(value)))
        )
          fail('not a date-time')
        break
      case 'minLength':
      case 'maxLength':
        if (typeof value === 'string') {
          const length = Array.from(value).length // JSON Schema counts code points
          if (keyword === 'minLength' ? length < (arg as number) : length > (arg as number))
            fail(`${keyword} ${JSON.stringify(arg)}`)
        }
        break
      case 'minimum':
      case 'maximum':
        if (
          typeof value === 'number' &&
          (keyword === 'minimum' ? value < (arg as number) : value > (arg as number))
        )
          fail(`${keyword} ${JSON.stringify(arg)}`)
        break
      case 'required':
        if (isObject(value))
          for (const key of arg as string[]) if (!(key in value)) fail(`missing ${key}`)
        break
      case 'dependentRequired':
        if (isObject(value))
          for (const [key, deps] of Object.entries(arg as Record<string, string[]>))
            if (key in value)
              for (const dep of deps) if (!(dep in value)) fail(`${key} requires ${dep}`)
        break
      case 'properties':
        if (isObject(value))
          for (const [key, sub] of Object.entries(arg as Record<string, Schema>))
            if (key in value) errors.push(...validate(sub, value[key] as Json, `${at}.${key}`))
        break
      case 'additionalProperties': {
        if (arg !== false) fail('only additionalProperties: false is supported')
        const declared = Object.keys((schema.properties ?? {}) as object)
        if (isObject(value))
          for (const key of Object.keys(value))
            if (!declared.includes(key)) fail(`unexpected property ${key}`)
        break
      }
      case 'items':
        if (Array.isArray(value))
          value.forEach((item, i) => errors.push(...validate(arg as Schema, item, `${at}[${i}]`)))
        break
      case 'maxItems':
        if (Array.isArray(value) && value.length > (arg as number))
          fail(`maxItems ${JSON.stringify(arg)}`)
        break
      case 'oneOf': {
        const matches = (arg as Schema[]).filter(
          sub => validate(sub, value, at).length === 0
        ).length
        if (matches !== 1) fail(`oneOf matched ${matches} branches`)
        break
      }
      default:
        fail(`unsupported keyword ${keyword}`)
    }
  }
  return errors
}

const contract = (name: string) => {
  const schema = readJson(join(contracts, `${name}.schema.json`)) as Schema
  const dir = join(contracts, 'fixtures', name)
  const valid = readdirSync(dir)
    .filter(file => file.endsWith('.json'))
    .map(file => ({ file, value: readJson(join(dir, file)) }))
  const invalid = readJson(join(dir, 'invalid', 'cases.json')) as Array<{
    case: string
    value: Json
  }>
  return { schema, valid, invalid }
}

const columnNames = (table: Parameters<typeof getTableConfig>[0]) =>
  getTableConfig(table)
    .columns.map(column => column.name)
    .sort()

describe('ingest contracts', () => {
  for (const name of ['ingest-raw-document', 'ingest-target']) {
    const { schema, valid, invalid } = contract(name)

    it(`${name}: shared fixtures are valid`, () => {
      expect(valid.length).toBeGreaterThan(0)
      for (const { file, value } of valid)
        expect({ file, errors: validate(schema, value) }).toEqual({ file, errors: [] })
    })

    it(`${name}: invalid cases are rejected`, () => {
      expect(invalid.length).toBeGreaterThan(0)
      for (const { case: label, value } of invalid)
        expect({ label, rejected: validate(schema, value).length > 0 }).toEqual({
          label,
          rejected: true,
        })
    })
  }

  it('raw document ids beyond 2^53 stay exact because they travel as strings', () => {
    const match = readJson(
      join(contracts, 'fixtures/ingest-raw-document/riot-match.json')
    ) as Record<string, Json>
    expect(match.id).toBe('9007199254740993')
    expect(BigInt(match.id as string) > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true)
  })
})

describe('ingest Drizzle schema matches the contract (§6)', () => {
  it('ingest_raw_document has exactly the contract columns and idempotency key', () => {
    const { schema } = contract('ingest-raw-document')
    expect(columnNames(ingestRawDocument)).toEqual(Object.keys(schema.properties as object).sort())
    const config = getTableConfig(ingestRawDocument)
    const unique = config.uniqueConstraints.map(u => u.columns.map(column => column.name))
    expect(unique).toEqual([['provider', 'resource_key', 'content_sha256']])
    const nullable = config.columns
      .filter(column => !column.notNull)
      .map(column => column.name)
      .sort()
    expect(nullable).toEqual(['etag', 'last_modified', 'processed_at'])
  })

  it('ingest_target has exactly the contract columns and is disabled by default', () => {
    const { schema } = contract('ingest-target')
    expect(columnNames(ingestTarget)).toEqual(Object.keys(schema.properties as object).sort())
    const enabled = getTableConfig(ingestTarget).columns.find(column => column.name === 'enabled')
    expect(enabled?.default).toBe(false)
  })

  it('ingest_cursor is keyed by provider and scope', () => {
    expect(columnNames(ingestCursor)).toEqual(['cursor', 'provider', 'scope_key', 'updated_at'])
    const [pk] = getTableConfig(ingestCursor).primaryKeys
    expect(pk?.columns.map(column => column.name)).toEqual(['provider', 'scope_key'])
  })
})
