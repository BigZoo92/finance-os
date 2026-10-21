import type { webcrypto } from 'node:crypto'
import { canonicalJson, sha256Hex } from './intent'
import { PAPER_ACCOUNT_PATTERN } from './paper-guard'
import type { ExecutionIntent } from './types'

/**
 * Written paper-trading authorization (AF-08, 07 §9 level L4): a JSON
 * document the owner signs with an Ed25519 key kept off the server. The
 * server only holds the public key (`PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY`)
 * and refuses any submission whose authorization is missing, malformed,
 * badly signed, out of scope, for another account, outside its validity
 * window, over a cap, outside the instrument allowlist, revoked or replayed.
 */

/** A WebCrypto Ed25519 key (public for verification; private only in owner tooling and tests). */
export type AuthorizationKey = webcrypto.CryptoKey

/** Domain separation: a signature over this context cannot be reused elsewhere. */
export const PAPER_AUTHORIZATION_CONTEXT = 'finance-os/paper-trading-authorization/v1'

/** An authorization cannot outlive a quarter; the owner signs a new one. */
export const MAX_AUTHORIZATION_VALIDITY_DAYS = 92

export type AuthorizedInstrument = Readonly<{ conid: string; isin: string | null }>

export type PaperTradingAuthorization = Readonly<{
  version: 1
  scope: 'paper'
  accountId: string
  maxOrderEur: number
  maxDailyEur: number
  instruments: readonly AuthorizedInstrument[]
  validFrom: string
  validTo: string
  /** Random, at least 128 bits; identifies this document for revocation and replay checks. */
  nonce: string
  issuedAt: string
}>

export type SignedPaperAuthorization = Readonly<{
  authorization: PaperTradingAuthorization
  /** Ed25519 signature, base64url, over `authorizationSigningBytes(authorization)`. */
  signature: string
}>

export type AuthorizationRefusal =
  | 'missing'
  | 'malformed'
  | 'bad_signature'
  | 'wrong_scope'
  | 'wrong_account'
  | 'not_yet_valid'
  | 'expired'
  | 'validity_too_long'
  | 'nonce_revoked'
  | 'nonce_conflict'
  | 'nonce_replayed'
  | 'instrument_not_allowed'
  | 'order_cap_exceeded'
  | 'daily_cap_exceeded'

/**
 * Replay protection, injected (a table in production). A nonce is bound to
 * the first document seen with it; another document reusing it is refused.
 * Each (nonce, order hash) pair can authorize one submission only.
 */
export interface AuthorizationNonceStore {
  bind(nonce: string, documentDigest: string): Promise<'bound' | 'same' | 'conflict'>
  isRevoked(nonce: string): Promise<boolean>
  /** Records the use for one order; false when this order already used it. */
  consume(nonce: string, intentHash: string): Promise<boolean>
}

export const createInMemoryNonceStore = () => {
  const bound = new Map<string, string>()
  const revoked = new Set<string>()
  const used = new Set<string>()
  const store: AuthorizationNonceStore & { revoke(nonce: string): void } = {
    bind: async (nonce, digest) => {
      const existing = bound.get(nonce)
      if (existing === undefined) {
        bound.set(nonce, digest)
        return 'bound'
      }
      return existing === digest ? 'same' : 'conflict'
    },
    isRevoked: async nonce => revoked.has(nonce),
    consume: async (nonce, intentHash) => {
      const key = `${nonce}\u0000${intentHash}`
      if (used.has(key)) return false
      used.add(key)
      return true
    },
    revoke: nonce => {
      revoked.add(nonce)
    },
  }
  return store
}

const encoder = new TextEncoder()

export const authorizationSigningBytes = (authorization: PaperTradingAuthorization) =>
  encoder.encode(`${PAPER_AUTHORIZATION_CONTEXT}\n${canonicalJson(authorization)}`)

const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/

const decodeBase64 = (text: string): Uint8Array<ArrayBuffer> | null => {
  const compact = text.replace(/\s+/g, '')
  if (!BASE64.test(compact)) return null
  return Uint8Array.from(Buffer.from(compact, 'base64'))
}

const encodeBase64Url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')

const ED25519 = { name: 'Ed25519' } as const

/**
 * Imports the configured Ed25519 public key: PEM (SPKI), or base64/base64url
 * of the raw 32-byte key or of the SPKI DER. A private key is refused
 * outright: it must never be on the server.
 */
export const importAuthorizationPublicKey = async (encoded: string): Promise<AuthorizationKey> => {
  if (/PRIVATE KEY/i.test(encoded)) {
    throw new Error('a private key was configured; only the Ed25519 public key belongs here')
  }
  const body = encoded.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '')
  const bytes = decodeBase64(body)
  if (bytes?.length === 32) return crypto.subtle.importKey('raw', bytes, ED25519, false, ['verify'])
  if (bytes?.length === 44)
    return crypto.subtle.importKey('spki', bytes, ED25519, false, ['verify'])
  throw new Error('the paper authorization public key is not an Ed25519 public key')
}

/** Owner tooling and tests: signs an authorization with a key the server never holds. */
export const signPaperAuthorization = async (
  authorization: PaperTradingAuthorization,
  privateKey: AuthorizationKey
): Promise<SignedPaperAuthorization> => ({
  authorization,
  signature: encodeBase64Url(
    new Uint8Array(
      await crypto.subtle.sign(ED25519, privateKey, authorizationSigningBytes(authorization))
    )
  ),
})

const AUTHORIZATION_KEYS = [
  'accountId',
  'instruments',
  'issuedAt',
  'maxDailyEur',
  'maxOrderEur',
  'nonce',
  'scope',
  'validFrom',
  'validTo',
  'version',
].join(',')
const NONCE = /^[A-Za-z0-9_-]{22,128}$/
const CONID = /^\d{1,12}$/
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const exactKeys = (value: Record<string, unknown>, keys: string) =>
  Object.keys(value).sort().join(',') === keys
const isInstant = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value) &&
  !Number.isNaN(Date.parse(value))
const isCap = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

const isInstrument = (value: unknown): value is AuthorizedInstrument =>
  isRecord(value) &&
  exactKeys(value, 'conid,isin') &&
  typeof value.conid === 'string' &&
  CONID.test(value.conid) &&
  (value.isin === null || (typeof value.isin === 'string' && ISIN.test(value.isin)))

/**
 * Strict shape check, before the signature: unknown keys are refused so the
 * verified bytes are exactly the document that is then trusted. `scope` is
 * any string here so a signed non-paper scope is reported as such.
 */
const parseSigned = (
  value: unknown
): {
  authorization: Omit<PaperTradingAuthorization, 'scope'> & { scope: string }
  signature: Uint8Array<ArrayBuffer>
} | null => {
  if (!isRecord(value) || !exactKeys(value, 'authorization,signature')) return null
  const { authorization, signature } = value
  if (typeof signature !== 'string' || !isRecord(authorization)) return null
  if (!exactKeys(authorization, AUTHORIZATION_KEYS)) return null
  const a = authorization
  if (a.version !== 1 || typeof a.scope !== 'string' || typeof a.accountId !== 'string') return null
  if (!isCap(a.maxOrderEur) || !isCap(a.maxDailyEur) || a.maxOrderEur > a.maxDailyEur) return null
  if (!Array.isArray(a.instruments) || a.instruments.length === 0) return null
  if (!a.instruments.every(isInstrument)) return null
  if (!isInstant(a.validFrom) || !isInstant(a.validTo) || !isInstant(a.issuedAt)) return null
  if (Date.parse(a.validFrom) >= Date.parse(a.validTo)) return null
  if (typeof a.nonce !== 'string' || !NONCE.test(a.nonce)) return null
  const bytes = decodeBase64(signature)
  if (bytes?.length !== 64) return null
  return {
    authorization: {
      version: 1,
      scope: a.scope,
      accountId: a.accountId,
      maxOrderEur: a.maxOrderEur,
      maxDailyEur: a.maxDailyEur,
      instruments: a.instruments,
      validFrom: a.validFrom,
      validTo: a.validTo,
      nonce: a.nonce,
      issuedAt: a.issuedAt,
    },
    signature: bytes,
  }
}

export type VerifiedPaperAuthorization = Readonly<{
  authorization: PaperTradingAuthorization
  /** SHA-256 of the signed bytes: what the nonce is bound to. */
  digest: string
}>

export type AuthorizationVerdict<T> =
  | { ok: true; value: T }
  | { ok: false; reason: AuthorizationRefusal }

const DAY_MS = 86_400_000

/**
 * Verifies the document itself: shape, Ed25519 signature, scope, account and
 * validity window at `now`. Pure apart from the WebCrypto call.
 */
export const verifyPaperAuthorization = async (input: {
  document: unknown
  publicKey: AuthorizationKey
  accountId: string
  now: Date
}): Promise<AuthorizationVerdict<VerifiedPaperAuthorization>> => {
  if (input.document === null || input.document === undefined) {
    return { ok: false, reason: 'missing' }
  }
  const parsed = parseSigned(input.document)
  if (!parsed) return { ok: false, reason: 'malformed' }
  const bytes = encoder.encode(
    `${PAPER_AUTHORIZATION_CONTEXT}\n${canonicalJson(parsed.authorization)}`
  )
  let valid = false
  try {
    valid = await crypto.subtle.verify(ED25519, input.publicKey, parsed.signature, bytes)
  } catch {
    valid = false
  }
  if (!valid) return { ok: false, reason: 'bad_signature' }
  const { authorization } = parsed
  if (authorization.scope !== 'paper') return { ok: false, reason: 'wrong_scope' }
  if (
    !PAPER_ACCOUNT_PATTERN.test(authorization.accountId) ||
    authorization.accountId !== input.accountId
  ) {
    return { ok: false, reason: 'wrong_account' }
  }
  const now = input.now.getTime()
  const from = Date.parse(authorization.validFrom)
  const to = Date.parse(authorization.validTo)
  if (to - from > MAX_AUTHORIZATION_VALIDITY_DAYS * DAY_MS) {
    return { ok: false, reason: 'validity_too_long' }
  }
  if (now < from) return { ok: false, reason: 'not_yet_valid' }
  if (now >= to) return { ok: false, reason: 'expired' }
  return {
    ok: true,
    value: {
      authorization: { ...authorization, scope: 'paper' },
      digest: sha256Hex(bytes),
    },
  }
}

/** Does this authorization cover this order today? Pure. */
export const authorizationCoversOrder = (input: {
  authorization: PaperTradingAuthorization
  intent: Pick<ExecutionIntent, 'environment' | 'accountId' | 'instrument' | 'notionalEur'>
  /** EUR already committed today under this account, excluding this order. */
  todayCommittedEur: number
}): AuthorizationVerdict<null> => {
  const { authorization, intent } = input
  if ((intent.environment as string) !== 'paper' || intent.accountId !== authorization.accountId) {
    return { ok: false, reason: 'wrong_account' }
  }
  const allowed = authorization.instruments.find(entry => entry.conid === intent.instrument.conid)
  if (
    !allowed ||
    (allowed.isin !== null &&
      intent.instrument.isin !== null &&
      allowed.isin !== intent.instrument.isin)
  ) {
    return { ok: false, reason: 'instrument_not_allowed' }
  }
  if (!(intent.notionalEur <= authorization.maxOrderEur)) {
    return { ok: false, reason: 'order_cap_exceeded' }
  }
  if (!(input.todayCommittedEur + intent.notionalEur <= authorization.maxDailyEur)) {
    return { ok: false, reason: 'daily_cap_exceeded' }
  }
  return { ok: true, value: null }
}

/**
 * Full check before a paper submission, except consuming the use: the
 * executor consumes `(nonce, intent hash)` at the last moment, right before
 * the order leaves, so a transient gateway failure does not burn it.
 */
export const evaluatePaperAuthorization = async (input: {
  document: unknown
  publicKey: AuthorizationKey
  nonces: AuthorizationNonceStore
  accountId: string
  intent: Pick<ExecutionIntent, 'environment' | 'accountId' | 'instrument' | 'notionalEur'>
  todayCommittedEur: number
  now: Date
}): Promise<AuthorizationVerdict<VerifiedPaperAuthorization>> => {
  const verified = await verifyPaperAuthorization(input)
  if (!verified.ok) return verified
  const { authorization, digest } = verified.value
  if (await input.nonces.isRevoked(authorization.nonce))
    return { ok: false, reason: 'nonce_revoked' }
  if ((await input.nonces.bind(authorization.nonce, digest)) === 'conflict') {
    return { ok: false, reason: 'nonce_conflict' }
  }
  const covered = authorizationCoversOrder({
    authorization,
    intent: input.intent,
    todayCommittedEur: input.todayCommittedEur,
  })
  if (!covered.ok) return covered
  return verified
}
