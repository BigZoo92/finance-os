/**
 * Decision layer against a real PostgreSQL (TEST_DATABASE_URL); skipped
 * otherwise. Append-only tables keep every run's rows, so identifiers are
 * unique per run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import * as schema from '../schema'
import {
  createDecisionRepository,
  verifyEpisodeRows,
  type DecisionEpisodeInput,
  type DecisionRepository,
} from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const baseRule = {
  jurisdiction: 'FR',
  domain: 'rate' as const,
  validFrom: '2026-08-01',
  validTo: '2027-01-31',
  timeAxis: 'effective_date',
  status: 'active' as const,
  sourceUrl: 'https://www.service-public.fr/particuliers/vosdroits/F2365',
  retrievedAt: new Date('2026-10-10T08:00:00Z'),
  verifiedAt: new Date('2026-10-10T08:00:00Z'),
  ttlDays: 30,
  approvedBy: 'seed' as const,
}

const episode = (id: string, amountEur: string): DecisionEpisodeInput => ({
  id,
  kind: 'cycle',
  trigger: { kind: 'monthly', run },
  decidedAt: new Date('2026-11-02T07:30:00Z'),
  knowledgeWatermark: new Date('2026-11-02T07:00:00Z'),
  engineVersion: 'core-1',
  rules: [{ ruleKey: `fr.livret_a.rate.${run}`, version: 1 }],
  inputs: { wealth: { total: '120000.50' }, flags: [true, false], ratio: 0.25 },
  candidates: [{ action: 'HOLD', deltaCeNet: 0 }],
  decision: { headline: 'Versez 800 € dans le PEA.' },
  riskGate: { passed: true },
  dataQuality: { score: 0.92 },
  recommendations: [
    {
      id: `${id}:r1`,
      book: 'core',
      action: 'BUY',
      wrapper: 'PEA',
      amountEur,
      priority: 1,
      payload: { why: 'policy drift' },
      reviewAt: '2026-12-01',
      expiresAt: new Date('2026-11-08T00:00:00Z'),
    },
  ],
})

describe.skipIf(!databaseUrl)('decision repository against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>
  let repository: DecisionRepository

  beforeAll(async () => {
    if (!databaseUrl) return
    await runMigrations({ databaseUrl })
    client = createDbClient(databaseUrl)
    repository = createDecisionRepository(client.db)
  })

  afterAll(async () => {
    await client?.close()
  })

  it('refreshes the verification of an unchanged rule without a new version', async () => {
    const ruleKey = `fr.ldds.cap.${run}`
    const rule = { ...baseRule, ruleKey, value: { amount: 12_000 }, ttlDays: 7 }
    await repository.recordRule(rule)
    const staleOn = '2026-10-20'
    const before = await repository.rulesInForce({
      date: staleOn,
      knownAt: new Date(),
      keys: [ruleKey],
    })
    expect(before.map(row => row.stale)).toEqual([true])

    const checkedAgain = new Date('2026-10-18T08:00:00Z')
    expect(await repository.recordRule({ ...rule, verifiedAt: checkedAgain })).toEqual({
      version: 1,
      created: false,
      reverified: true,
    })
    // A check older than the last one adds nothing.
    const older = await repository.recordRule({
      ...rule,
      verifiedAt: new Date('2026-10-12T08:00:00Z'),
    })
    expect(older.reverified).toBe(false)
    const after = await repository.rulesInForce({
      date: staleOn,
      knownAt: new Date(),
      keys: [ruleKey],
    })
    expect(after.map(row => [row.version, row.stale, row.verifiedAt.toISOString()])).toEqual([
      [1, false, checkedAgain.toISOString()],
    ])
  })

  it('versions rules and answers what was in force at a date as known at a watermark', async () => {
    const ruleKey = `fr.livret_a.rate.${run}`
    expect(await repository.recordRule({ ...baseRule, ruleKey, value: { rate: 0.017 } })).toEqual({
      version: 1,
      created: true,
      reverified: false,
    })
    expect(await repository.recordRule({ ...baseRule, ruleKey, value: { rate: 0.017 } })).toEqual({
      version: 1,
      created: false,
      reverified: false,
    })
    const beforeRevision = new Date()
    await pause(25)
    // A corrected value for the same validity period becomes version 2.
    await repository.recordRule({ ...baseRule, ruleKey, value: { rate: 0.0175 } })

    const known = async (knownAt: Date, date = '2026-10-15') =>
      (await repository.rulesInForce({ date, knownAt, keys: [ruleKey] })).map(rule => ({
        version: rule.version,
        value: rule.value,
      }))
    expect(await known(beforeRevision)).toEqual([{ version: 1, value: { rate: 0.017 } }])
    expect(await known(new Date())).toEqual([{ version: 2, value: { rate: 0.0175 } }])
    expect(await known(new Date(), '2027-03-01')).toEqual([])

    const proposedKey = `fr.pfu.${run}`
    await repository.recordRule({
      ...baseRule,
      ruleKey: proposedKey,
      domain: 'tax',
      value: { rate: 0.344 },
      validFrom: '2027-01-01',
      validTo: null,
      status: 'proposed',
      stage: 'committee',
      probability: 0.35,
      approvedBy: 'owner',
    })
    expect(
      await repository.rulesInForce({
        date: '2027-02-01',
        knownAt: new Date(),
        keys: [proposedKey],
      })
    ).toEqual([])
    const proposed = await repository.rulesInForce({
      date: '2027-02-01',
      knownAt: new Date(),
      keys: [proposedKey],
      includeProposed: true,
    })
    expect(proposed[0]?.probability).toBe(0.35)
    expect(proposed[0]?.stale).toBe(true)
  })

  it('stores register content once, tracks every check and answers as of a watermark', async () => {
    // Anchored to the real clock: other suites sharing the database (the worker's register
    // snapshots) may already hold a snapshot of this register, and the latest one answers.
    const firstCheck = new Date(Date.now() - 2_000)
    const secondCheck = new Date(Date.now() - 1_000)
    const entries = [
      {
        entityName: `Trade Republic Bank GmbH ${run}`,
        lei: null,
        country: 'DE',
        raw: { n: 1, run },
      },
      { entityName: `Interactive Brokers Ireland ${run}`, country: 'IE', raw: { n: 2, run } },
    ]
    const first = await repository.recordRegisterSnapshot({
      register: 'esma_casp_interim',
      sourceUrl: 'https://www.esma.europa.eu/',
      retrievedAt: firstCheck,
      availableAt: firstCheck,
      entries,
    })
    expect(first.created).toBe(true)
    const again = await repository.recordRegisterSnapshot({
      register: 'esma_casp_interim',
      sourceUrl: 'https://www.esma.europa.eu/',
      retrievedAt: secondCheck,
      availableAt: secondCheck,
      entries: [...entries].reverse(),
    })
    expect(again).toEqual({ ...first, created: false })

    const current = await repository.registerAsOf({
      register: 'esma_casp_interim',
      knownAt: new Date(),
    })
    expect(current?.snapshotId).toBe(first.snapshotId)
    expect(current?.lastCheckedAt.toISOString()).toBe(secondCheck.toISOString())
    expect(
      current?.entries.some(
        entry => entry.entityNameNormalized === `interactive brokers ireland ${run}`
      )
    ).toBe(true)
  })

  it('chains decision episodes by hash and detects tampering', async () => {
    await repository.appendEpisode(episode(`${run}-e1`, '800.00'))
    const second = await repository.appendEpisode(episode(`${run}-e2`, '1200'))
    expect(second.prevHash).not.toBeNull()

    const verification = await repository.verifyEpisodeChain()
    expect(verification.problems).toEqual([])
    expect(verification.head).toBe(second.hash)

    const stored = await repository.getEpisode(`${run}-e1`)
    expect(stored?.recommendations[0]?.amountEur).toBe('800.0000000000')

    // A row altered behind the guard no longer matches its hash.
    const episodes = await client.db
      .select()
      .from(schema.decisionEpisode)
      .orderBy(schema.decisionEpisode.recordedAt, schema.decisionEpisode.id)
    const recommendations = await client.db.select().from(schema.decisionRecommendation)
    const tampered = episodes.map(row =>
      row.id === `${run}-e1` ? { ...row, decision: { headline: 'forged' } } : row
    )
    expect(verifyEpisodeRows(tampered, recommendations).problems).toContainEqual({
      episodeId: `${run}-e1`,
      problem: 'hash_mismatch',
    })
    const forgedAmount = recommendations.map(row =>
      row.id === `${run}-e2:r1` ? { ...row, amountEur: '99999' } : row
    )
    expect(verifyEpisodeRows(episodes, forgedAmount).problems).toContainEqual({
      episodeId: `${run}-e2`,
      problem: 'hash_mismatch',
    })
    expect((await repository.verifyEpisodeChain()).problems).toEqual([])
  })

  it('keeps one unforked chain when episodes are appended concurrently', async () => {
    await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        repository.appendEpisode(episode(`${run}-c${index}`, String(100 + index)))
      )
    )
    expect((await repository.verifyEpisodeChain()).problems).toEqual([])
    // A second episode claiming the same predecessor is refused by the database.
    const [latest] = await client.sql<{ hash: string }[]>`
      select hash from decision_episode order by recorded_at desc limit 1
    `
    let code = 'succeeded'
    try {
      await client.sql`
        insert into decision_episode (id, kind, trigger, decided_at, knowledge_watermark, engine_version,
          rules, inputs, candidates, decision, risk_gate, data_quality, prev_hash, hash)
        values (${`${run}-fork-a`}, 'cycle', '{}', now(), now(), 't', '[]', '{}', '[]', '{}', '{}', '{}', ${latest?.hash ?? ''}, ${`${run}-fork-a`}),
               (${`${run}-fork-b`}, 'cycle', '{}', now(), now(), 't', '[]', '{}', '[]', '{}', '{}', '{}', ${latest?.hash ?? ''}, ${`${run}-fork-b`})
      `
    } catch (error) {
      code = (error as { code?: string }).code ?? 'unknown'
    }
    expect(code).toBe('23505')
  })

  it('records owner responses and Flash transitions', async () => {
    await repository.appendEpisode(episode(`${run}-e3`, '500'))
    expect(
      await repository.recordOwnerResponse({
        recommendationId: `${run}-e3:r1`,
        response: 'executed',
        executedAt: new Date('2026-11-03T09:00:00Z'),
        quantity: '7',
        unitPrice: '71.2',
        amountEur: '498.40',
        source: 'owner',
      })
    ).toBeNumber()
    const withResponse = await repository.getEpisode(`${run}-e3`)
    expect(withResponse?.responses.map(row => [row.recommendationId, row.response])).toEqual([
      [`${run}-e3:r1`, 'executed'],
    ])
    expect(withResponse?.responses[0]?.recordedAt).toBeInstanceOf(Date)
    expect((await repository.getRecommendation(`${run}-e3:r1`))?.episodeId).toBe(`${run}-e3`)
    expect(await repository.getRecommendation(`${run}-missing`)).toBeNull()

    await repository.recordFlash({
      id: `${run}-f1`,
      episodeId: `${run}-e3`,
      flashClass: 'REGULATORY',
      dedupeKey: `venue:binance:${run}`,
      severity: 'critical',
      state: 'emitted',
      payload: { action: 'MOVE' },
    })
    await repository.transitionFlash({ id: `${run}-f1`, toState: 'acknowledged' })
    const transitions = await client.sql<{ from_state: string | null; to_state: string }[]>`
      select from_state, to_state from flash_event_transition where flash_id = ${`${run}-f1`} order by id
    `
    expect(transitions.map(row => [row.from_state, row.to_state])).toEqual([
      [null, 'emitted'],
      ['emitted', 'acknowledged'],
    ])
  })

  it('delivers outbox notifications at least once without double claims', async () => {
    const key = `flash:${run}:discord`
    const enqueued = await repository.enqueueNotification({
      channel: 'discord_flash',
      privacyLevel: 'P1',
      idempotencyKey: key,
      payload: { text: 'test' },
    })
    expect(enqueued.created).toBe(true)
    expect(
      (
        await repository.enqueueNotification({
          channel: 'discord_flash',
          privacyLevel: 'P1',
          idempotencyKey: key,
          payload: { text: 'test' },
        })
      ).created
    ).toBe(false)
    // Quiet hours: a delayed notification is not claimable before its time.
    const delayedKey = `flash:${run}:delayed`
    await repository.enqueueNotification({
      channel: 'discord_flash',
      privacyLevel: 'P1',
      idempotencyKey: delayedKey,
      payload: { text: 'later' },
      notBefore: new Date(Date.now() + 3_600_000),
    })

    const now = new Date(Date.now() + 1_000)
    // A relay only claims the channels it can deliver.
    const otherChannel = await repository.claimDueNotifications({
      limit: 50,
      now,
      channels: ['discord_monthly'],
    })
    expect(otherChannel.some(row => row.idempotencyKey === key)).toBe(false)
    expect(await repository.claimDueNotifications({ limit: 50, now, channels: [] })).toEqual([])
    const claimed = await repository.claimDueNotifications({ limit: 50, now })
    const mine = claimed.find(row => row.idempotencyKey === key)
    expect(mine?.status).toBe('sending')
    expect(mine?.attempts).toBe(1)
    expect(claimed.some(row => row.idempotencyKey === delayedKey)).toBe(false)
    expect(
      (await repository.claimDueNotifications({ limit: 50, now })).some(
        row => row.idempotencyKey === key
      )
    ).toBe(false)

    await repository.markNotificationFailed({
      id: mine!.id,
      errorCode: 'HTTP_429',
      now,
      retryAfterSeconds: 60,
    })
    expect(
      (await repository.claimDueNotifications({ limit: 50, now })).some(
        row => row.idempotencyKey === key
      )
    ).toBe(false)
    const later = new Date(now.getTime() + 61_000)
    const retried = (await repository.claimDueNotifications({ limit: 50, now: later })).find(
      row => row.idempotencyKey === key
    )
    expect(retried?.attempts).toBe(2)
    await repository.markNotificationSent({
      id: retried!.id,
      providerMessageId: 'msg-1',
      now: later,
    })
  })

  it('recovers a job whose worker died and refuses completion by a stale owner', async () => {
    const queue = `test-${run}`
    expect(
      (await repository.enqueueJob({ queue, payload: { n: 1 }, idempotencyKey: 'k1' })).created
    ).toBe(true)
    expect(
      (await repository.enqueueJob({ queue, payload: { n: 1 }, idempotencyKey: 'k1' })).created
    ).toBe(false)

    const start = new Date(Date.now() + 1_000)
    const claimedByA = await repository.claimJob({
      queue,
      workerId: 'A',
      leaseSeconds: 30,
      now: start,
    })
    expect(claimedByA?.status).toBe('running')
    expect(
      await repository.claimJob({ queue, workerId: 'B', leaseSeconds: 30, now: start })
    ).toBeNull()

    // A crashed: after its lease, B takes the job over.
    const afterLease = new Date(start.getTime() + 31_000)
    const claimedByB = await repository.claimJob({
      queue,
      workerId: 'B',
      leaseSeconds: 30,
      now: afterLease,
    })
    expect(claimedByB?.id).toBe(claimedByA!.id)
    expect(claimedByB?.attempts).toBe(2)
    expect(
      await repository.completeJob({ id: claimedByA!.id, workerId: 'A', now: afterLease })
    ).toBe(false)
    expect(
      await repository.completeJob({ id: claimedByA!.id, workerId: 'B', now: afterLease })
    ).toBe(true)

    // A job failing on every attempt ends as a dead letter.
    const deadQueue = `dead-${run}`
    await repository.enqueueJob({ queue: deadQueue, payload: {}, maxAttempts: 2 })
    let clock = new Date(Date.now() + 1_000)
    for (let attempt = 1; attempt <= 2; attempt++) {
      const job = await repository.claimJob({
        queue: deadQueue,
        workerId: 'W',
        leaseSeconds: 10,
        now: clock,
      })
      expect(job).not.toBeNull()
      const result = await repository.failJob({
        id: job!.id,
        workerId: 'W',
        errorCode: 'BOOM',
        now: clock,
      })
      expect(result.dead).toBe(attempt === 2)
      clock = new Date(clock.getTime() + 3_600_000)
    }
    expect(
      await repository.claimJob({ queue: deadQueue, workerId: 'W', leaseSeconds: 10, now: clock })
    ).toBeNull()
  })

  it('resolves the household profile and policy versions in force', async () => {
    const profileId = await repository.recordHouseholdProfile({
      effectiveFrom: '2026-10-01',
      essentialMonthlySpend: '2400',
      incomeStability: 'stable',
      riskTolerance: 'medium',
      declaredBy: 'owner',
      notes: run,
    })
    const profile = await repository.householdProfileAsOf({
      date: '2026-10-15',
      knownAt: new Date(),
    })
    expect(profile?.id).toBe(profileId)

    const policyId = await repository.recordPolicy({
      effectiveFrom: '2026-10-01',
      definition: {
        coreTargets: { equity: 0.8, bond: 0.2 },
        bands: { equity: 0.05, bond: 0.05 },
        singleLineCap: 0.07,
        singleLineBand: 0.01,
        cryptoCap: 0.07,
        satelliteCap: 0,
        minActionGainEur: 20,
      },
      rationale: `test ${run}`,
      approvedBy: 'owner',
    })
    expect((await repository.policyAsOf({ date: '2026-10-15', knownAt: new Date() }))?.id).toBe(
      policyId
    )
  })
})
