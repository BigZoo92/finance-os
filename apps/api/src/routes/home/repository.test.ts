import { describe, expect, it } from 'bun:test'
import type { createDbClient } from '@finance-os/db'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createHomeApiRepository } from './repository'

type Db = ReturnType<typeof createDbClient>['db']
const dialect = new PgDialect()

/** Records the order of executed statements and selects; every select resolves to no row. */
const fakeDb = () => {
  const events: string[] = []
  const result = Promise.resolve([] as unknown[])
  const query: unknown = new Proxy(
    {},
    {
      get: (_target, key) => (key === 'then' ? result.then.bind(result) : () => query),
    }
  )
  const tx = {
    execute: async (statement: Parameters<PgDialect['sqlToQuery']>[0]) => {
      events.push(dialect.sqlToQuery(statement).sql)
    },
    select: () => {
      events.push('select')
      return query
    },
  }
  const db = {
    transaction: async (run: (transaction: typeof tx) => Promise<unknown>) => run(tx),
    select: () => {
      events.push('unbounded select')
      return query
    },
  } as unknown as Db
  return { db, events }
}

describe('owner reads stop their PostgreSQL statement', () => {
  it('set a local statement timeout above the router deadline before reading', async () => {
    const { db, events } = fakeDb()
    const repository = createHomeApiRepository(db)
    await repository.readProviderState()
    await repository.readDailyReadings('2026-01-01')
    await repository.readLoadCurve('2026-01-01')
    await repository.listTariffs()
    expect(events).not.toContain('unbounded select')
    expect(events.filter(event => event.includes('statement_timeout'))).toHaveLength(4)
    expect(events[0]).toBe('set local statement_timeout = 1750')
    expect(events[1]).toBe('select')
  })

  it('takes the timeout from the options', async () => {
    const { db, events } = fakeDb()
    await createHomeApiRepository(db, { statementTimeoutMs: 900 }).listTariffs()
    expect(events[0]).toBe('set local statement_timeout = 900')
  })
})
