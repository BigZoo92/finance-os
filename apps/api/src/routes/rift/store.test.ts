import { describe, expect, it } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import type { ApiDb } from '../dashboard/types'
import { makeRiftStore } from './store'

const dialect = new PgDialect()

const recordingStore = () => {
  const statements: string[] = []
  const db = {
    execute: async (statement: Parameters<PgDialect['sqlToQuery']>[0]) => {
      statements.push(dialect.sqlToQuery(statement).sql)
      return []
    },
  } as unknown as ApiDb
  return { store: makeRiftStore(db), statements }
}

describe('publication production-key cutoff', () => {
  it('clears production_key_since when publication is disabled', async () => {
    const { store, statements } = recordingStore()
    await Effect.runPromise(store.setPublication({ enabled: false }))
    expect(statements[0]).toMatch(/production_key_since\s*=\s*null/)
  })

  it('takes the cutoff of the current production run on every enable', async () => {
    const { store, statements } = recordingStore()
    await Effect.runPromise(
      store.setPublication({ enabled: true, productionKeySince: '2026-12-01T00:00:00.000Z' })
    )
    expect(statements[0]).toMatch(/production_key_since\s*=\s*excluded\.production_key_since/)
    expect(statements[0]).not.toContain('coalesce(rift_owner_settings.production_key_since')
  })
})
