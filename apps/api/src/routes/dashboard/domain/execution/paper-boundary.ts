import {
  createExecutor,
  createIbkrPaperAdapter,
  createPaperGuard,
  importAuthorizationPublicKey,
  maskAccountId,
  PaperGuardError,
  resolveBrokerConfig,
  verifyPaperAuthorization,
  type AuthorizationKey,
  type AuthorizationRefusal,
  type Executor,
  type FetchLike,
  type KillSwitchPort,
  type KillSwitchState,
  type PaperBrokerConfig,
  type VenueAuthorization,
} from '@finance-os/broker'
import type { PaperExecutionRepository } from '@finance-os/db/execution'
import { createPostgresExecutionJournal, createPostgresNonceStore } from './postgres-journal'

/**
 * The paper execution boundary as the API exposes it (AlphaFabric AF-08). It
 * stays DISABLED: no route submits a paper order. What exists is
 *
 * - the boundary status (environment, kill switch, authorization validity,
 *   live = `does_not_exist`);
 * - storage of an owner-signed paper authorization, verified server-side with
 *   `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY` (Ed25519) before anything is
 *   written, and its revocation as an event;
 * - `createPaperExecutor`, the composition a future submission route would
 *   use: paper config, paper guard, IBKR paper adapter, the PostgreSQL
 *   journal and nonce store, the kill switch and the signed authorization.
 *   The executor itself enforces the approval bound to the intent hash and
 *   the armed kill switch on every submission.
 *
 * Without a complete paper configuration every paper operation answers the
 * typed `paper_not_configured`; nothing falls back to anything else.
 */

export type PaperNotConfigured = Readonly<{
  ok: false
  code: 'paper_not_configured'
  /** Variable names only, never values. */
  problems: readonly string[]
}>

export type PaperAuthorizationStatus =
  | 'valid'
  | Exclude<AuthorizationRefusal, 'nonce_revoked' | 'nonce_conflict' | 'nonce_replayed'>

export type PaperBoundaryStatus = Readonly<{
  mode: 'admin' | 'demo'
  environment: 'simulation' | 'paper'
  paper: Readonly<{
    configured: boolean
    problems: readonly string[]
    account: string | null
  }>
  killSwitch: KillSwitchState | null
  authorization: Readonly<{
    status: PaperAuthorizationStatus
    validFrom: string
    validTo: string
    maxOrderEur: number
    maxDailyEur: number
    instrumentCount: number
  }> | null
  /** No route submits a paper order until the owner's written authorization says otherwise. */
  submission: 'not_wired'
  live: 'does_not_exist'
}>

export type StoreAuthorizationResult =
  | Readonly<{
      ok: true
      status: 'stored' | 'duplicate'
      validFrom: string
      validTo: string
    }>
  | PaperNotConfigured
  | Readonly<{ ok: false; code: 'authorization_refused'; reason: AuthorizationRefusal }>

export type PaperBoundaryDeps = Readonly<{
  /** The `BROKER_ENVIRONMENT`, `IBKR_PAPER_*` and `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY` values. */
  env: Readonly<Record<string, string | undefined>>
  paper: Pick<
    PaperExecutionRepository,
    | 'currentAuthorization'
    | 'storeAuthorization'
    | 'revokeAuthorization'
    | 'getRecord'
    | 'listRecords'
    | 'createIntent'
    | 'transition'
    | 'recordApproval'
    | 'recordBrokerOrder'
    | 'recordFill'
    | 'authorizationByNonce'
    | 'isRevoked'
    | 'consumeAuthorization'
  >
  killSwitch: KillSwitchPort
  now: () => Date
}>

type ReadyPaper = Readonly<{ ok: true; config: PaperBrokerConfig; publicKey: AuthorizationKey }>

/** Refusals that suggest tampering rather than routine expiry: they trip the kill switch. */
const INCIDENTS = new Set<AuthorizationRefusal>(['bad_signature', 'nonce_conflict'])

export const createPaperBoundaryUseCases = (deps: PaperBoundaryDeps) => {
  const resolved = resolveBrokerConfig(deps.env)

  /** Paper config, a paper guard that accepts it, and an importable public key — or why not. */
  let readiness: Promise<ReadyPaper | PaperNotConfigured> | null = null
  const ready = () => {
    readiness ??= (async (): Promise<ReadyPaper | PaperNotConfigured> => {
      if (resolved.environment !== 'paper') {
        return {
          ok: false,
          code: 'paper_not_configured',
          problems: resolved.problems.length > 0 ? resolved.problems : ['BROKER_ENVIRONMENT'],
        }
      }
      const config = resolved.paper
      try {
        createPaperGuard({
          environment: 'paper',
          accountId: config.accountId,
          gatewayBaseUrl: config.gatewayBaseUrl,
          allowedGatewayHosts: config.allowedGatewayHosts,
        })
      } catch (error) {
        const reason = error instanceof PaperGuardError ? error.reason : 'paper_guard'
        return { ok: false, code: 'paper_not_configured', problems: [reason] }
      }
      try {
        return {
          ok: true,
          config,
          publicKey: await importAuthorizationPublicKey(config.authorizationPublicKey),
        }
      } catch {
        return {
          ok: false,
          code: 'paper_not_configured',
          problems: ['PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY'],
        }
      }
    })()
    return readiness
  }

  const signedDocumentOf = (row: { document: Record<string, unknown>; signature: string }) => ({
    authorization: row.document,
    signature: row.signature,
  })

  const status = async (): Promise<PaperBoundaryStatus> => {
    const [paper, killSwitch] = await Promise.all([ready(), deps.killSwitch.state()])
    const base = {
      mode: 'admin' as const,
      environment: resolved.environment,
      killSwitch,
      submission: 'not_wired' as const,
      // A literal, not a flag: there is no live adapter, type or configuration to enable.
      live: 'does_not_exist' as const,
    }
    if (!paper.ok) {
      return {
        ...base,
        paper: { configured: false, problems: paper.problems, account: null },
        authorization: null,
      }
    }
    const now = deps.now()
    const row = await deps.paper.currentAuthorization({ accountId: paper.config.accountId, now })
    let authorization: PaperBoundaryStatus['authorization'] = null
    if (row) {
      const verdict = await verifyPaperAuthorization({
        document: signedDocumentOf(row),
        publicKey: paper.publicKey,
        accountId: paper.config.accountId,
        now,
      })
      const document = row.document as {
        maxOrderEur?: unknown
        maxDailyEur?: unknown
        instruments?: unknown
      }
      authorization = {
        status: verdict.ok ? 'valid' : (verdict.reason as PaperAuthorizationStatus),
        validFrom: row.validFrom.toISOString(),
        validTo: row.validTo.toISOString(),
        maxOrderEur: Number(document.maxOrderEur),
        maxDailyEur: Number(document.maxDailyEur),
        instrumentCount: Array.isArray(document.instruments) ? document.instruments.length : 0,
      }
    }
    return {
      ...base,
      paper: { configured: true, problems: [], account: maskAccountId(paper.config.accountId) },
      authorization,
    }
  }

  /**
   * Verifies an owner-signed authorization against the configured public key
   * and stores it. A document whose window starts later may be stored ahead
   * of time; anything else the verifier refuses is refused, and a bad
   * signature or a reused nonce trips the kill switch.
   */
  const storeAuthorization = async (document: unknown): Promise<StoreAuthorizationResult> => {
    const paper = await ready()
    if (!paper.ok) return paper
    const now = deps.now()
    const verify = (at: Date) =>
      verifyPaperAuthorization({
        document,
        publicKey: paper.publicKey,
        accountId: paper.config.accountId,
        now: at,
      })
    let verdict = await verify(now)
    if (!verdict.ok && verdict.reason === 'not_yet_valid') {
      // Signature, scope, account and window length were checked; re-check at the window start.
      const start = Date.parse(
        (document as { authorization: { validFrom: string } }).authorization.validFrom
      )
      verdict = await verify(new Date(start))
    }
    const refuse = async (reason: AuthorizationRefusal) => {
      if (INCIDENTS.has(reason)) {
        await deps.killSwitch.trip(`paper authorization refused at storage: ${reason}`)
      }
      return { ok: false as const, code: 'authorization_refused' as const, reason }
    }
    if (!verdict.ok) return refuse(verdict.reason)

    const { authorization, digest } = verdict.value
    const stored = await deps.paper.storeAuthorization({
      document: authorization,
      signature: (document as { signature: string }).signature,
      digest,
      nonce: authorization.nonce,
      accountId: authorization.accountId,
      validFrom: new Date(authorization.validFrom),
      validTo: new Date(authorization.validTo),
    })
    if (stored === 'nonce_conflict') return refuse('nonce_conflict')
    return {
      ok: true,
      status: stored,
      validFrom: authorization.validFrom,
      validTo: authorization.validTo,
    }
  }

  /** Revocation is always allowed (stopping never needs configuration) and is an event. */
  const revokeAuthorization = async (input: { nonce: string; reason: string }) =>
    deps.paper.revokeAuthorization(input)

  /**
   * The full paper chain, for a submission route that does not exist yet:
   * paper config + paper guard + IBKR paper adapter + PostgreSQL journal and
   * nonce store + kill switch + the stored signed authorization. Without a
   * complete configuration it returns `paper_not_configured`.
   */
  const createPaperExecutor = async (input: {
    /** A fetch that trusts the self-hosted gateway's certificate (never disable verification). */
    fetch: FetchLike
    venueAuthorization: (venueId: string) => Promise<VenueAuthorization>
  }): Promise<{ ok: true; executor: Executor } | PaperNotConfigured> => {
    const paper = await ready()
    if (!paper.ok) return paper
    const guard = createPaperGuard({
      environment: 'paper',
      accountId: paper.config.accountId,
      gatewayBaseUrl: paper.config.gatewayBaseUrl,
      allowedGatewayHosts: paper.config.allowedGatewayHosts,
    })
    const executor = createExecutor({
      environment: 'paper',
      adapter: createIbkrPaperAdapter({
        guard,
        fetch: input.fetch,
        timeoutMs: paper.config.timeoutMs,
      }),
      journal: createPostgresExecutionJournal(deps.paper, 'paper'),
      killSwitch: deps.killSwitch,
      venueAuthorization: input.venueAuthorization,
      now: deps.now,
      paper: {
        guard,
        authorization: {
          current: async () => {
            const row = await deps.paper.currentAuthorization({
              accountId: guard.accountId,
              now: deps.now(),
            })
            return row ? signedDocumentOf(row) : null
          },
          publicKey: paper.publicKey,
          nonces: createPostgresNonceStore(deps.paper),
        },
      },
    })
    return { ok: true, executor }
  }

  return { status, storeAuthorization, revokeAuthorization, createPaperExecutor }
}

export type PaperBoundaryUseCases = ReturnType<typeof createPaperBoundaryUseCases>

/** What a visitor sees: deterministic, no environment, database or provider read. */
export const DEMO_PAPER_BOUNDARY_STATUS: PaperBoundaryStatus = {
  mode: 'demo',
  environment: 'simulation',
  paper: { configured: false, problems: [], account: null },
  killSwitch: null,
  authorization: null,
  submission: 'not_wired',
  live: 'does_not_exist',
}
