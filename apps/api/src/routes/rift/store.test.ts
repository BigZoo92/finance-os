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

describe('owner champion names (Data Dragon)', () => {
  const dbWith = (ddragon: () => Promise<unknown[]>) =>
    ({
      execute: async (statement: Parameters<PgDialect['sqlToQuery']>[0]) => {
        const text = dialect.sqlToQuery(statement).sql
        if (text.includes('rift_ddragon_champion')) return ddragon()
        if (text.includes('from rift_account'))
          return [{ puuid: 'p', game_name: 'Owner', tag_line: 'EUW' }]
        return []
      },
    }) as unknown as ApiDb

  it('keeps only the latest version, compared numerically', async () => {
    const store = makeRiftStore(
      dbWith(async () => [
        { version: '16.9.1', champion_id: 1, name: 'Ancien' },
        { version: '16.10.1', champion_id: 1, name: 'Recent' },
        { version: '16.10.1', champion_id: 9999, name: 'Nouvelle' },
      ])
    )
    const records = await Effect.runPromise(store.loadOwnerRecords)
    expect(records?.championNames?.get(1)).toBe('Recent')
    expect(records?.championNames?.get(9999)).toBe('Nouvelle')
  })

  it('still loads the owner records when the table is missing or empty', async () => {
    const missing = makeRiftStore(
      dbWith(() => Promise.reject(new Error('relation does not exist')))
    )
    expect((await Effect.runPromise(missing.loadOwnerRecords))?.championNames).toBeUndefined()
    const empty = makeRiftStore(dbWith(async () => []))
    expect((await Effect.runPromise(empty.loadOwnerRecords))?.championNames).toBeUndefined()
  })
})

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
