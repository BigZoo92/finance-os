/**
 * Register refresh against a real PostgreSQL (TEST_DATABASE_URL); skipped
 * otherwise. The registers are served from the recorded fixtures of
 * packages/finance-engine/src/regulatory/fixtures. Append-only tables keep
 * every run's rows, so the test's own venue and account are unique per run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDbClient } from '@finance-os/db'
import { createDecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository } from '@finance-os/db/ledger'
// Not exported by @finance-os/db: the migration runner and the seed are reached by path.
import { runMigrations } from '@finance-os/db/migrate'
import {
  INTELLIGENCE_RULES,
  INTELLIGENCE_VENUES,
  seedIntelligence,
} from '../../../../packages/db/src/seeds/intelligence-seeds'
import { createFileRawArtifactStore } from './raw-store'
import { REGISTER_SOURCES, runRegisterRefresh } from './run-registers'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
// Anchored to the real clock: other suites sharing the database (the decision repository's
// register test) may already hold register snapshots, and the latest one answers.
const NOW = new Date(Date.now() - 1_000)
const FAST_POLICY = {
  timeoutMs: 5_000,
  retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1, jitter: false },
} as const

const FIXTURES: Record<string, string> = {
  esma_casps: 'esma-casps.excerpt.csv',
  esma_emt: 'esma-emtwp.excerpt.csv',
  amf_crypto: 'amf-psan-casp.excerpt.csv',
}

const fixtureBytes = async (sourceId: string) =>
  new Uint8Array(
    await readFile(
      new URL(
        `../../../../packages/finance-engine/src/regulatory/fixtures/${FIXTURES[sourceId]}`,
        import.meta.url
      )
    )
  )

/** Serves each official URL from its fixture; `failing` sources answer 503. */
const fixtureFetch = (failing: ReadonlySet<string> = new Set()) => {
  const urls = new Map(REGISTER_SOURCES.map(source => [source.url, source.id]))
  return async (input: string | URL | Request) => {
    const sourceId = urls.get(String(input))
    if (!sourceId) return new Response('not found', { status: 404 })
    if (failing.has(sourceId)) return new Response('unavailable', { status: 503 })
    return new Response(await fixtureBytes(sourceId), { headers: { 'content-type': 'text/csv' } })
  }
}

describe.skipIf(!databaseUrl)('regulatory registers against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>

  beforeAll(async () => {
    if (!databaseUrl) return
    await runMigrations({ databaseUrl })
    client = createDbClient(databaseUrl)
  })

  afterAll(async () => {
    await client?.close()
  })

  it('seeds the venues and the non-tax rules idempotently', async () => {
    await seedIntelligence(client.db)
    const second = await seedIntelligence(client.db)
    expect(second.rulesCreated).toEqual([])
    expect(second.rulesUnchanged).toHaveLength(INTELLIGENCE_RULES.length)

    const decision = createDecisionRepository(client.db)
    const venueIds = (await decision.listVenues()).map(venue => venue.id)
    for (const venue of INTELLIGENCE_VENUES) expect(venueIds).toContain(venue.id)

    const rules = await decision.rulesInForce({ date: '2026-10-10', knownAt: new Date() })
    const value = (key: string) => rules.find(rule => rule.ruleKey === key)?.value
    expect(value('fr.savings.livret_a.rate')).toEqual({ rate: 0.017 })
    expect(value('fr.savings.lep.cap')).toEqual({ amount: 10000 })
    expect(value('fr.pea.cap')).toEqual({ amount: 150000 })
    expect(value('eu.esma.stablecoin_transition')).toEqual({ date: '2027-01-08' })
    expect(rules.some(rule => rule.ruleKey.startsWith('fr.tax.'))).toBe(false)
  })

  it('records the registers once, detects each change once and stays idempotent', async () => {
    const decision = createDecisionRepository(client.db)
    const ledger = createLedgerRepository(client.db)
    const venueId = `binance_it_${run}`
    const accountId = `acc-binance-${run}`
    await decision.upsertVenue({
      id: venueId,
      name: 'Binance (integration test)',
      kind: 'crypto_platform',
      registerMatchers: [
        { register: 'amf_psan_struck_off', nationalId: 'E2022-037' },
        { register: 'amf_casp_whitelist', nameIncludes: 'Binance' },
        { register: 'esma_casp_interim', nameIncludes: 'Binance' },
      ],
      requiresCryptoAuthorization: true,
    })
    await ledger.upsertAccount({
      id: accountId,
      wrapper: 'CRYPTO',
      displayName: 'Binance (integration test)',
      currency: 'EUR',
      source: 'manual',
      venueId,
    })
    const stablecoin = (symbol: string) =>
      ledger.ensureInstrument({
        kind: 'stablecoin',
        name: symbol,
        source: 'manual',
        aliases: [{ scheme: 'BINANCE_ASSET', value: symbol }],
      })
    const [usdt, usdc] = await Promise.all([stablecoin('USDT'), stablecoin('USDC')])
    await ledger.recordHoldingSnapshot({
      accountId,
      observedAt: new Date('2026-10-09T00:00:00Z'),
      availableAt: new Date('2026-10-09T00:00:00Z'),
      source: 'manual',
      isComplete: true,
      lines: [
        { instrumentId: usdt, quantity: '120.5' },
        { instrumentId: usdc, quantity: '80' },
      ],
    })

    const root = await mkdtemp(join(tmpdir(), 'finance-os-registers-'))
    const refresh = (requestId: string, failing?: ReadonlySet<string>) =>
      runRegisterRefresh({
        db: client.db,
        rawStore: createFileRawArtifactStore({ root }),
        log: () => {},
        requestId,
        fetchImpl: fixtureFetch(failing),
        now: () => NOW,
        policy: FAST_POLICY,
      })

    const first = await refresh(`it-1-${run}`)
    expect(first.sources.map(source => [source.source, source.status])).toEqual([
      ['esma_casps', 'recorded'],
      ['esma_emt', 'recorded'],
      ['amf_crypto', 'recorded'],
    ])

    // Raw bytes kept under their SHA-256 and referenced by the ledger.
    const sha256 = createHash('sha256')
      .update(await fixtureBytes('esma_casps'))
      .digest('hex')
    const artifacts = await client.sql<{ kind: string; size_bytes: number }[]>`
      select kind, size_bytes from raw_artifact where sha256 = ${sha256}
    `
    expect(artifacts[0]?.kind).toBe('register.esma_casps')

    const casps = await decision.registerAsOf({
      register: 'esma_casp_interim',
      knownAt: new Date(),
    })
    expect(casps?.lastCheckedAt.toISOString()).toBe(NOW.toISOString())
    expect(casps?.entries.map(entry => entry.lei)).toContain('5299009IFX1XTKDY4568')
    const struckOff = await decision.registerAsOf({
      register: 'amf_psan_struck_off',
      knownAt: new Date(),
    })
    expect(struckOff?.entries.map(entry => entry.nationalId)).toContain('E2022-037')

    const [venueChange] = await client.sql<
      {
        before: unknown
        after: { authorization: string; evidence: string }
        affected: unknown
        detector: string
      }[]
    >`select before, after, affected, detector from state_change_event where subject_id = ${venueId}`
    expect(venueChange?.before).toBeNull()
    expect(venueChange?.after.authorization).toBe('struck_off')
    expect(venueChange?.after.evidence).toBe('radiée du registre AMF le 2026-07-02')
    expect(venueChange?.detector).toBe('sql')
    expect(venueChange?.affected).toEqual({
      accountIds: [accountId],
      instrumentIds: ['crypto:USDC', 'crypto:USDT'],
    })

    const latestTokenStatus = async (symbol: string) => {
      const [row] = await client.sql<{ status: string }[]>`
        select after->>'status' as status
        from state_change_event
        where kind = 'STABLECOIN_STATUS_CHANGED' and subject_id = ${symbol}
        order by detected_at desc, id desc
        limit 1
      `
      return row?.status
    }
    expect(await latestTokenStatus('USDT')).toBe('not_authorized')
    expect(await latestTokenStatus('USDC')).toBe('authorized_emt')

    // Same registers again: nothing new, neither snapshot nor change.
    const second = await refresh(`it-2-${run}`)
    expect(second.changes.recorded).toBe(0)
    expect(
      second.sources.flatMap(source =>
        source.status === 'recorded' ? source.snapshots.map(snapshot => snapshot.created) : []
      )
    ).toEqual([false, false, false, false])
    const venueEvents = await client.sql<{ count: string }[]>`
      select count(*)::text as count from state_change_event where subject_id = ${venueId}
    `
    expect(venueEvents[0]?.count).toBe('1')
  })

  it('records a failed check and keeps the last snapshot when a download fails', async () => {
    const failed = await runRegisterRefresh({
      db: client.db,
      rawStore: null,
      log: () => {},
      requestId: `it-3-${run}`,
      fetchImpl: fixtureFetch(new Set(['esma_emt'])),
      now: () => NOW,
      policy: FAST_POLICY,
    })
    expect(failed.sources.find(source => source.source === 'esma_emt')).toEqual({
      source: 'esma_emt',
      status: 'failed',
      errorCode: 'http_503',
    })
    expect(failed.changes.recorded).toBe(0)
    const checks = await client.sql<{ status: string; error_code: string | null }[]>`
      select status, error_code from reg_register_check
      where register = 'esma_emt' and checked_at = ${NOW.toISOString()}::timestamptz
      order by id desc limit 1
    `
    expect(checks[0]).toEqual({ status: 'failed', error_code: 'http_503' })
    const emt = await createDecisionRepository(client.db).registerAsOf({
      register: 'esma_emt',
      knownAt: new Date(),
    })
    expect(emt?.entries.length).toBeGreaterThan(0)
  })
})
