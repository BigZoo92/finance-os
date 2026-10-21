import { describe, expect, it } from 'bun:test'
import {
  createInMemoryNonceStore,
  evaluatePaperAuthorization,
  importAuthorizationPublicKey,
  signPaperAuthorization,
  verifyPaperAuthorization,
  type PaperTradingAuthorization,
} from './authorization'
import { FAKE_PAPER_ACCOUNT } from './fake-gateway'
import { authorizationFor, generateOwnerKeys, makeIntent, NOW } from './test-support'

const keys = await generateOwnerKeys()
const intent = makeIntent()

const evaluate = async (
  document: unknown,
  overrides: {
    todayCommittedEur?: number
    now?: Date
    nonces?: ReturnType<typeof createInMemoryNonceStore>
  } = {}
) =>
  evaluatePaperAuthorization({
    document,
    publicKey: keys.publicKey,
    nonces: overrides.nonces ?? createInMemoryNonceStore(),
    accountId: FAKE_PAPER_ACCOUNT,
    intent,
    todayCommittedEur: overrides.todayCommittedEur ?? 0,
    now: overrides.now ?? NOW,
  })

const signed = (overrides: Partial<PaperTradingAuthorization> = {}) =>
  signPaperAuthorization(authorizationFor(overrides), keys.privateKey)

const reasonOf = async (promise: ReturnType<typeof evaluate>) => {
  const verdict = await promise
  return verdict.ok ? 'ok' : verdict.reason
}

describe('paper authorization', () => {
  it('accepts a valid owner-signed authorization', async () => {
    const verdict = await evaluate(await signed())
    expect(verdict.ok).toBe(true)
    if (verdict.ok) expect(verdict.value.digest).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses a missing authorization', async () => {
    expect(await reasonOf(evaluate(null))).toBe('missing')
    expect(await reasonOf(evaluate(undefined))).toBe('missing')
  })

  it('refuses a forged signature (another key)', async () => {
    const attacker = await generateOwnerKeys()
    const forged = await signPaperAuthorization(authorizationFor(), attacker.privateKey)
    expect(await reasonOf(evaluate(forged))).toBe('bad_signature')
  })

  it('refuses a document modified after signing', async () => {
    const document = await signed()
    const raised = {
      ...document,
      authorization: { ...document.authorization, maxOrderEur: 50_000, maxDailyEur: 50_000 },
    }
    expect(await reasonOf(evaluate(raised))).toBe('bad_signature')
  })

  it('refuses a document with an extra field, even an unsigned one', async () => {
    const document = await signed()
    expect(await reasonOf(evaluate({ ...document, note: 'x' }))).toBe('malformed')
    expect(
      await reasonOf(
        evaluate({ ...document, authorization: { ...document.authorization, live: true } })
      )
    ).toBe('malformed')
  })

  it('refuses an expired or not yet valid authorization', async () => {
    const expired = await signed({
      validFrom: '2026-09-01T00:00:00.000Z',
      validTo: '2026-10-01T00:00:00.000Z',
    })
    expect(await reasonOf(evaluate(expired))).toBe('expired')
    const future = await signed({
      validFrom: '2026-11-01T00:00:00.000Z',
      validTo: '2026-11-30T00:00:00.000Z',
    })
    expect(await reasonOf(evaluate(future))).toBe('not_yet_valid')
    const forever = await signed({
      validFrom: '2026-10-01T00:00:00.000Z',
      validTo: '2027-10-01T00:00:00.000Z',
    })
    expect(await reasonOf(evaluate(forever))).toBe('validity_too_long')
  })

  it('refuses a correctly signed authorization with the wrong scope', async () => {
    const wrongScope = await signed({ scope: 'live' as unknown as 'paper' })
    expect(await reasonOf(evaluate(wrongScope))).toBe('wrong_scope')
  })

  it('refuses another account, including a live one', async () => {
    expect(await reasonOf(evaluate(await signed({ accountId: 'DU0000002' })))).toBe('wrong_account')
    const live = await signPaperAuthorization(
      authorizationFor({ accountId: 'U0000001' }),
      keys.privateKey
    )
    const verdict = await verifyPaperAuthorization({
      document: live,
      publicKey: keys.publicKey,
      accountId: 'U0000001',
      now: NOW,
    })
    expect(verdict).toEqual({ ok: false, reason: 'wrong_account' })
  })

  it('enforces the instrument allowlist and both caps', async () => {
    const otherInstrument = await signed({ instruments: [{ conid: '1', isin: null }] })
    expect(await reasonOf(evaluate(otherInstrument))).toBe('instrument_not_allowed')
    const isinMismatch = await signed({ instruments: [{ conid: '756733', isin: 'US0378331005' }] })
    expect(await reasonOf(evaluate(isinMismatch))).toBe('instrument_not_allowed')
    expect(await reasonOf(evaluate(await signed({ maxOrderEur: 200 })))).toBe('order_cap_exceeded')
    expect(await reasonOf(evaluate(await signed(), { todayCommittedEur: 800 }))).toBe(
      'daily_cap_exceeded'
    )
    expect(await reasonOf(evaluate(await signed(), { todayCommittedEur: 799 }))).toBe('ok')
  })

  it('binds a nonce to one document and honours revocation', async () => {
    const nonces = createInMemoryNonceStore()
    expect(await reasonOf(evaluate(await signed(), { nonces }))).toBe('ok')
    // Same document again: the standing authorization keeps working.
    expect(await reasonOf(evaluate(await signed(), { nonces }))).toBe('ok')
    // A different document reusing the nonce is a replay or a forgery attempt.
    expect(await reasonOf(evaluate(await signed({ maxOrderEur: 400 }), { nonces }))).toBe(
      'nonce_conflict'
    )
    nonces.revoke('test-nonce-not-random-0001')
    expect(await reasonOf(evaluate(await signed(), { nonces }))).toBe('nonce_revoked')
  })

  it('lets one authorization authorize an order only once', async () => {
    const nonces = createInMemoryNonceStore()
    expect(await nonces.consume('test-nonce-not-random-0001', intent.canonicalHash)).toBe(true)
    expect(await nonces.consume('test-nonce-not-random-0001', intent.canonicalHash)).toBe(false)
  })

  it('imports only an Ed25519 public key', async () => {
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))
    const spki = new Uint8Array(await crypto.subtle.exportKey('spki', keys.publicKey))
    const fromRaw = await importAuthorizationPublicKey(Buffer.from(raw).toString('base64url'))
    const pem = `-----BEGIN PUBLIC KEY-----\n${Buffer.from(spki).toString('base64')}\n-----END PUBLIC KEY-----`
    const fromPem = await importAuthorizationPublicKey(pem)
    const document = await signed()
    for (const publicKey of [fromRaw, fromPem]) {
      const verdict = await verifyPaperAuthorization({
        document,
        publicKey,
        accountId: FAKE_PAPER_ACCOUNT,
        now: NOW,
      })
      expect(verdict.ok).toBe(true)
    }
    // Built at runtime so no private-key marker sits in the fixtures; the body is not a key.
    const privateMarker = ['PRIVATE', 'KEY'].join(' ')
    await expect(
      importAuthorizationPublicKey(
        `-----BEGIN ${privateMarker}-----\nAAAA\n-----END ${privateMarker}-----`
      )
    ).rejects.toThrow('private key')
    await expect(importAuthorizationPublicKey('not a key')).rejects.toThrow()
  })
})
