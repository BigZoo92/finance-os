/**
 * Paper execution journal and authorization store against a real PostgreSQL,
 * in a database created for this run. Skipped without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import { createPaperExecutionRepository, type PaperExecutionRepository } from './paper-repository'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_paper_${run}`
const AT = new Date('2026-10-21T09:00:00.000Z')
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000)

const intent = (id: string, canonicalHash: string) => ({
  id,
  environment: 'paper' as const,
  venueId: 'ibkr',
  accountId: 'DU0000001',
  instrumentId: '756733',
  side: 'BUY' as const,
  quantity: '2',
  limitPrice: '100.5',
  currency: 'EUR',
  notionalEur: '201',
  timeInForce: 'DAY' as const,
  canonicalHash,
  clientOrderId: `fos-${canonicalHash.slice(0, 24)}`,
  episodeId: null,
  material: { id, canonicalHash, environment: 'paper' },
  at: AT,
})

/** postgres.js queries are lazy: await them in try/catch (bun's `rejects` does not drive them). */
const failure = async (query: () => Promise<unknown>) => {
  try {
    await query()
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe.skipIf(!baseUrl)('paper execution repository against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let paper: PaperExecutionRepository

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    paper = createPaperExecutionRepository(client.db)
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('creates an intent once, keeps its material, and finds it again by id or hash', async () => {
    expect(await paper.createIntent(intent('i-1', 'a'.repeat(64)))).toEqual({
      created: true,
      id: 'i-1',
    })
    expect(await paper.createIntent(intent('i-1', 'b'.repeat(64)))).toEqual({
      created: false,
      existingId: 'i-1',
    })
    expect(await paper.createIntent(intent('i-2', 'a'.repeat(64)))).toEqual({
      created: false,
      existingId: 'i-1',
    })
    const record = await paper.getRecord('i-1')
    expect(record?.intent).toMatchObject({ environment: 'paper', state: 'PROPOSED' })
    expect(record?.material).toEqual({
      id: 'i-1',
      canonicalHash: 'a'.repeat(64),
      environment: 'paper',
    })
    expect(record?.events).toEqual([
      { fromState: null, toState: 'PROPOSED', detail: expect.any(Object), at: AT },
    ])
    expect((await paper.listRecords({ environment: 'paper' })).map(row => row.intent.id)).toEqual([
      'i-1',
    ])
  })

  it('moves state by compare-and-set only, with the executor clock on each event', async () => {
    const move = (from: string, to: string, minutes: number) =>
      paper.transition({
        intentId: 'i-1',
        from: from as never,
        to: to as never,
        at: later(minutes),
        detail: { step: to },
      })
    expect(await move('PROPOSED', 'AWAITING_APPROVAL', 1)).toBe(true)
    // A stale caller that still believes the intent is PROPOSED loses.
    expect(await move('PROPOSED', 'RISK_REJECTED', 2)).toBe(false)
    const [first, second] = await Promise.all([
      move('AWAITING_APPROVAL', 'APPROVED', 3),
      move('AWAITING_APPROVAL', 'EXPIRED', 3),
    ])
    expect([first, second].filter(Boolean)).toHaveLength(1)
    const record = await paper.getRecord('i-1')
    const winner = first ? 'APPROVED' : 'EXPIRED'
    expect(record?.intent.state).toBe(winner)
    expect(record?.events.map(event => [event.toState, event.at.toISOString()])).toEqual([
      ['PROPOSED', AT.toISOString()],
      ['AWAITING_APPROVAL', later(1).toISOString()],
      [winner, later(3).toISOString()],
    ])
    expect(record?.intent.updatedAt.toISOString()).toBe(later(3).toISOString())
  })

  it('records one approval, one broker order id and each execution once', async () => {
    const approval = {
      intentId: 'i-1',
      challengeHash: 'a'.repeat(64),
      method: 'admin_session' as const,
      approvedAt: later(3),
      expiresAt: later(18),
    }
    expect(await paper.recordApproval(approval)).toBe(true)
    expect(await paper.recordApproval({ ...approval, challengeHash: 'c'.repeat(64) })).toBe(false)

    expect(
      await paper.recordBrokerOrder({ intentId: 'i-1', brokerOrderId: '42', at: later(4) })
    ).toBe(true)
    expect(
      await paper.recordBrokerOrder({ intentId: 'i-1', brokerOrderId: '42', at: later(5) })
    ).toBe(true)
    expect(
      await paper.recordBrokerOrder({ intentId: 'i-1', brokerOrderId: '43', at: later(5) })
    ).toBe(false)

    // The order stays immutable: the broker id is set once, the material never changes.
    expect(
      await failure(
        () => client.sql`update exec_intent set broker_order_id = '44' where id = 'i-1'`
      )
    ).toContain('recorded once')
    expect(
      await failure(() => client.sql`update exec_intent set quantity = 3 where id = 'i-1'`)
    ).toContain('only state and updated_at')
    expect(await failure(() => client.sql`delete from exec_intent where id = 'i-1'`)).toContain(
      'never deleted'
    )

    const fill = {
      intentId: 'i-1',
      executionId: 'exec-1',
      quantity: '1.5',
      price: '100.4',
      executedAt: later(6),
      at: later(6),
    }
    expect(await paper.recordFill(fill)).toBe(true)
    expect(await paper.recordFill(fill)).toBe(false)
    expect(await paper.recordFill({ ...fill, intentId: 'missing', executionId: 'exec-9' })).toBe(
      false
    )
    const record = await paper.getRecord('i-1')
    expect(record?.intent.brokerOrderId).toBe('42')
    expect(record?.approval?.challengeHash).toBe('a'.repeat(64))
    expect(
      record?.fills.map(row => [row.executionId, Number(row.quantity), Number(row.price)])
    ).toEqual([['exec-1', 1.5, 100.4]])
    // Executions are append-only facts.
    expect(
      await failure(
        () => client.sql`update exec_paper_fill set quantity = 3 where execution_id = 'exec-1'`
      )
    ).toContain('append-only')
  })

  it('binds a nonce to one document, revokes by event and consumes it once per intent hash', async () => {
    const document = { nonce: 'nonce-aaaaaaaaaaaaaaaaaaaaaa', accountId: 'DU0000001' }
    const authorization = {
      document,
      signature: 's'.repeat(86),
      digest: 'd'.repeat(64),
      nonce: document.nonce,
      accountId: 'DU0000001',
      validFrom: AT,
      validTo: later(60 * 24 * 30),
    }
    expect(await paper.storeAuthorization(authorization)).toBe('stored')
    expect(await paper.storeAuthorization(authorization)).toBe('duplicate')
    expect(await paper.storeAuthorization({ ...authorization, digest: 'e'.repeat(64) })).toBe(
      'nonce_conflict'
    )
    expect(
      (await paper.currentAuthorization({ accountId: 'DU0000001', now: later(1) }))?.nonce
    ).toBe(document.nonce)

    expect(await paper.consumeAuthorization({ nonce: document.nonce, intentHash: 'h1' })).toBe(true)
    expect(await paper.consumeAuthorization({ nonce: document.nonce, intentHash: 'h1' })).toBe(
      false
    )
    expect(await paper.consumeAuthorization({ nonce: document.nonce, intentHash: 'h2' })).toBe(true)

    expect(await paper.isRevoked(document.nonce)).toBe(false)
    expect(await paper.revokeAuthorization({ nonce: document.nonce, reason: 'owner' })).toBe(
      'revoked'
    )
    expect(await paper.revokeAuthorization({ nonce: document.nonce, reason: 'owner' })).toBe(
      'already_revoked'
    )
    expect(await paper.revokeAuthorization({ nonce: 'unknown-nonce', reason: 'owner' })).toBe(
      'not_found'
    )
    expect(await paper.isRevoked(document.nonce)).toBe(true)
    expect(await paper.currentAuthorization({ accountId: 'DU0000001', now: later(1) })).toBeNull()
    // The document and its revocation are never edited or deleted.
    expect(await failure(() => client.sql`delete from exec_paper_authorization_event`)).toContain(
      'append-only'
    )
    expect(
      await failure(() => client.sql`update exec_paper_authorization set account_id = 'DU9'`)
    ).toContain('append-only')
  })
})
