import { describe, expect, it } from 'bun:test'
import {
  signPaperAuthorization,
  type AuthorizationKey,
  type PaperTradingAuthorization,
} from '@finance-os/broker'
import type { StoredPaperAuthorization } from '@finance-os/db/execution'
import { createPaperBoundaryUseCases, type PaperBoundaryDeps } from './paper-boundary'

const NOW = new Date('2026-10-21T09:00:00.000Z')
const ACCOUNT = 'DU0000001'
const hours = (count: number) => new Date(NOW.getTime() + count * 3_600_000).toISOString()

/** Throwaway Ed25519 pair standing in for the owner's offline key (generated per run). */
const ownerKeys = async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as unknown as { publicKey: AuthorizationKey; privateKey: AuthorizationKey }
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return { ...pair, publicBase64: Buffer.from(raw).toString('base64') }
}

const authorization = (
  overrides: Partial<PaperTradingAuthorization> = {}
): PaperTradingAuthorization => ({
  version: 1,
  scope: 'paper',
  accountId: ACCOUNT,
  maxOrderEur: 250,
  maxDailyEur: 500,
  instruments: [{ conid: '756733', isin: 'IE00B4L5Y983' }],
  validFrom: hours(-24),
  validTo: hours(24 * 30),
  nonce: 'test-nonce-not-random-0001',
  issuedAt: hours(-24),
  ...overrides,
})

const paperEnv = (publicKey: string) => ({
  BROKER_ENVIRONMENT: 'paper',
  IBKR_PAPER_GATEWAY_URL: 'https://paper-gateway.test:5000/v1/api',
  IBKR_PAPER_GATEWAY_ALLOWED_HOSTS: 'paper-gateway.test',
  IBKR_PAPER_ACCOUNT_ID: ACCOUNT,
  PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY: publicKey,
})

/** The authorization side of the repository, in memory (the journal side is not used here). */
const createHarness = (env: Record<string, string | undefined>) => {
  const rows: StoredPaperAuthorization[] = []
  const revoked = new Set<string>()
  const trips: string[] = []
  const writes: string[] = []
  const unused = async () => {
    throw new Error('the journal is not used by these use cases')
  }
  const paper: PaperBoundaryDeps['paper'] = {
    currentAuthorization: async ({ accountId }) =>
      rows.filter(row => row.accountId === accountId && !revoked.has(row.nonce)).at(-1) ?? null,
    storeAuthorization: async input => {
      writes.push('store')
      const existing = rows.find(row => row.nonce === input.nonce || row.digest === input.digest)
      if (existing) return existing.digest === input.digest ? 'duplicate' : 'nonce_conflict'
      rows.push({ id: rows.length + 1, recordedAt: NOW, ...input })
      return 'stored'
    },
    revokeAuthorization: async ({ nonce }) => {
      writes.push('revoke')
      if (!rows.some(row => row.nonce === nonce)) return 'not_found'
      if (revoked.has(nonce)) return 'already_revoked'
      revoked.add(nonce)
      return 'revoked'
    },
    authorizationByNonce: async nonce => rows.find(row => row.nonce === nonce) ?? null,
    isRevoked: async nonce => revoked.has(nonce),
    consumeAuthorization: unused,
    getRecord: unused,
    listRecords: unused,
    createIntent: unused,
    transition: unused,
    recordApproval: unused,
    recordBrokerOrder: unused,
    recordFill: unused,
  }
  const useCases = createPaperBoundaryUseCases({
    env,
    paper,
    killSwitch: {
      state: async () => (trips.length > 0 ? 'TRIPPED' : 'ARMED'),
      trip: async reason => {
        trips.push(reason)
      },
    },
    now: () => NOW,
  })
  return { useCases, rows, trips, writes }
}

describe('paper boundary without a paper configuration', () => {
  it('reports simulation, live does_not_exist, and answers paper_not_configured everywhere', async () => {
    const { useCases, writes, trips } = createHarness({})
    expect(await useCases.status()).toEqual({
      mode: 'admin',
      environment: 'simulation',
      paper: { configured: false, problems: ['BROKER_ENVIRONMENT'], account: null },
      killSwitch: 'ARMED',
      authorization: null,
      submission: 'not_wired',
      live: 'does_not_exist',
    })
    const keys = await ownerKeys()
    const signed = await signPaperAuthorization(authorization(), keys.privateKey)
    expect(await useCases.storeAuthorization(signed)).toMatchObject({
      ok: false,
      code: 'paper_not_configured',
    })
    expect(
      await useCases.createPaperExecutor({
        fetch: async () => {
          throw new Error('no request may leave')
        },
        venueAuthorization: async () => 'authorized',
      })
    ).toMatchObject({ ok: false, code: 'paper_not_configured' })
    expect(writes).toEqual([])
    expect(trips).toEqual([])
  })

  it('names the missing variables, never their values, for an incomplete paper config', async () => {
    const { useCases } = createHarness({
      BROKER_ENVIRONMENT: 'paper',
      IBKR_PAPER_ACCOUNT_ID: ACCOUNT,
    })
    const status = await useCases.status()
    expect(status.environment).toBe('simulation')
    expect(status.paper.problems.join(' ')).toContain('IBKR_PAPER_GATEWAY_URL')
    expect(JSON.stringify(status)).not.toContain(ACCOUNT)
  })

  it('refuses a private key or a live-looking account as paper configuration', async () => {
    const keys = await ownerKeys()
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', keys.privateKey)).toString(
      'base64'
    )
    const privateKey = createHarness(
      paperEnv(`-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----`)
    )
    expect((await privateKey.useCases.status()).paper).toEqual({
      configured: false,
      problems: ['PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY'],
      account: null,
    })
    const live = createHarness({
      ...paperEnv(keys.publicBase64),
      IBKR_PAPER_ACCOUNT_ID: 'U1234567',
    })
    expect((await live.useCases.status()).paper.configured).toBe(false)
    const publicHost = createHarness({
      ...paperEnv(keys.publicBase64),
      IBKR_PAPER_GATEWAY_URL: 'https://api.ibkr.com/v1/api',
      IBKR_PAPER_GATEWAY_ALLOWED_HOSTS: 'api.ibkr.com',
    })
    expect((await publicHost.useCases.status()).paper.problems).toEqual([
      'gateway_host_public_ibkr',
    ])
  })
})

describe('paper boundary with a paper configuration (still no submission route)', () => {
  it('stores a correctly signed authorization once and reports it valid', async () => {
    const keys = await ownerKeys()
    const { useCases, rows } = createHarness(paperEnv(keys.publicBase64))
    const signed = await signPaperAuthorization(authorization(), keys.privateKey)
    expect(await useCases.storeAuthorization(signed)).toEqual({
      ok: true,
      status: 'stored',
      validFrom: hours(-24),
      validTo: hours(24 * 30),
    })
    expect(await useCases.storeAuthorization(signed)).toMatchObject({
      ok: true,
      status: 'duplicate',
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]?.signature).toBe(signed.signature)
    const status = await useCases.status()
    expect(status).toMatchObject({
      environment: 'paper',
      paper: { configured: true, problems: [], account: 'DU***01' },
      authorization: { status: 'valid', maxOrderEur: 250, maxDailyEur: 500, instrumentCount: 1 },
      submission: 'not_wired',
      live: 'does_not_exist',
    })
  })

  it('stores a window that starts later, and refuses expired or foreign documents', async () => {
    const keys = await ownerKeys()
    const { useCases, rows, trips } = createHarness(paperEnv(keys.publicBase64))
    const future = await signPaperAuthorization(
      authorization({
        validFrom: hours(24),
        validTo: hours(48),
        nonce: 'test-nonce-future-000001',
      }),
      keys.privateKey
    )
    expect(await useCases.storeAuthorization(future)).toMatchObject({ ok: true, status: 'stored' })
    for (const [overrides, reason] of [
      [{ validFrom: hours(-48), validTo: hours(-1) }, 'expired'],
      [{ accountId: 'DU0000002' }, 'wrong_account'],
      [{ validTo: hours(24 * 120) }, 'validity_too_long'],
    ] as const) {
      const signed = await signPaperAuthorization(
        authorization({ ...overrides, nonce: `test-nonce-${reason}-padded-xx` }),
        keys.privateKey
      )
      expect(await useCases.storeAuthorization(signed)).toEqual({
        ok: false,
        code: 'authorization_refused',
        reason,
      })
    }
    expect(rows).toHaveLength(1)
    expect(trips).toEqual([])
  })

  it('refuses a forged signature or a reused nonce and trips the kill switch', async () => {
    const keys = await ownerKeys()
    const stranger = await ownerKeys()
    const { useCases, rows, trips } = createHarness(paperEnv(keys.publicBase64))
    const forged = await signPaperAuthorization(authorization(), stranger.privateKey)
    expect(await useCases.storeAuthorization(forged)).toEqual({
      ok: false,
      code: 'authorization_refused',
      reason: 'bad_signature',
    })
    const tampered = {
      ...(await signPaperAuthorization(authorization(), keys.privateKey)),
    }
    expect(
      await useCases.storeAuthorization({
        ...tampered,
        authorization: { ...tampered.authorization, maxOrderEur: 250_000, maxDailyEur: 500_000 },
      })
    ).toMatchObject({ reason: 'bad_signature' })
    expect(await useCases.storeAuthorization(tampered)).toMatchObject({ status: 'stored' })
    const reused = await signPaperAuthorization(
      authorization({ maxOrderEur: 100 }),
      keys.privateKey
    )
    expect(await useCases.storeAuthorization(reused)).toEqual({
      ok: false,
      code: 'authorization_refused',
      reason: 'nonce_conflict',
    })
    expect(rows).toHaveLength(1)
    expect(trips).toEqual([
      'paper authorization refused at storage: bad_signature',
      'paper authorization refused at storage: bad_signature',
      'paper authorization refused at storage: nonce_conflict',
    ])
  })

  it('revokes by event, after which no authorization governs the account', async () => {
    const keys = await ownerKeys()
    const { useCases } = createHarness(paperEnv(keys.publicBase64))
    const signed = await signPaperAuthorization(authorization(), keys.privateKey)
    await useCases.storeAuthorization(signed)
    expect(
      await useCases.revokeAuthorization({ nonce: signed.authorization.nonce, reason: 'owner' })
    ).toBe('revoked')
    expect((await useCases.status()).authorization).toBeNull()
  })
})
