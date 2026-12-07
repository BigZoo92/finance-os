import { maskAccountId } from './intent'
import type { BrokerAccounts, BrokerEnvironment, ExecutionIntent } from './types'

/**
 * Paper guard: the only way to obtain the object the IBKR paper adapter
 * needs. Construction refuses anything that is not unambiguously paper, and
 * `verifyGatewayAccounts` is re-run before every submission, because the
 * same Client Portal Gateway software logs into live and paper users alike:
 * the host proves nothing about the account behind it.
 */

/** IBKR paper (simulated) individual accounts. Anything else is refused. */
export const PAPER_ACCOUNT_PATTERN = /^DU\d+$/

/**
 * Public IBKR hosts are never a paper gateway for this adapter: it only
 * talks to a self-hosted Client Portal Gateway that the owner logged into
 * with a paper user.
 */
const PUBLIC_IBKR_HOST = /(^|\.)(ibkr\.com|interactivebrokers\.[a-z.]+|ibllc\.com)$/i

/** A DNS name with its root dot(s) removed: `host.` and `host` are the same host. */
const withoutTrailingDots = (host: string) => host.replace(/\.+(?=$|:\d+$)/, '')

export type PaperGuardRefusal =
  | 'not_paper_environment'
  | 'account_not_paper'
  | 'gateway_url_invalid'
  | 'gateway_url_not_https'
  | 'gateway_url_has_credentials'
  | 'gateway_host_not_allowlisted'
  | 'gateway_host_public_ibkr'
  | 'allowlist_empty'

export class PaperGuardError extends Error {
  readonly reason: PaperGuardRefusal
  constructor(reason: PaperGuardRefusal, message: string) {
    super(message)
    this.name = 'PaperGuardError'
    this.reason = reason
  }
}

export type GatewayAccountVerdict =
  | { ok: true }
  | { ok: false; reason: 'no_accounts' | 'live_account_detected' | 'account_not_listed' }

export type PaperGuard = Readonly<{
  environment: 'paper'
  accountId: string
  /** Normalised base URL without a trailing slash. */
  gatewayBaseUrl: string
  /** Every account the gateway reports must be paper, and ours must be among them. */
  verifyGatewayAccounts: (accounts: BrokerAccounts) => GatewayAccountVerdict
  /** The intent must be a paper intent for exactly this account. */
  coversIntent: (intent: Pick<ExecutionIntent, 'environment' | 'accountId'>) => boolean
}>

const issued = new WeakSet<PaperGuard>()

/** True only for guards built by `createPaperGuard` (structural look-alikes are refused). */
export const isIssuedPaperGuard = (value: unknown): value is PaperGuard =>
  typeof value === 'object' && value !== null && issued.has(value as PaperGuard)

export const createPaperGuard = (input: {
  environment: BrokerEnvironment
  accountId: string
  gatewayBaseUrl: string
  allowedGatewayHosts: readonly string[]
}): PaperGuard => {
  // Checked at runtime too: a cast or a parsed string must not slip through.
  if ((input.environment as string) !== 'paper') {
    throw new PaperGuardError('not_paper_environment', 'the paper guard requires environment paper')
  }
  if (!PAPER_ACCOUNT_PATTERN.test(input.accountId)) {
    throw new PaperGuardError(
      'account_not_paper',
      `account ${maskAccountId(input.accountId)} is not a paper account (DU prefix required)`
    )
  }
  const allowlist = input.allowedGatewayHosts
    .map(host => withoutTrailingDots(host.trim().toLowerCase()))
    .filter(host => host.length > 0 && !host.includes('*'))
  if (allowlist.length === 0) {
    throw new PaperGuardError('allowlist_empty', 'no paper gateway host is allowlisted')
  }
  let url: URL
  try {
    url = new URL(input.gatewayBaseUrl)
  } catch {
    throw new PaperGuardError('gateway_url_invalid', 'the paper gateway URL is not a valid URL')
  }
  if (url.protocol !== 'https:') {
    throw new PaperGuardError('gateway_url_not_https', 'the paper gateway URL must use https')
  }
  if (url.username || url.password) {
    throw new PaperGuardError(
      'gateway_url_has_credentials',
      'the paper gateway URL must not embed credentials'
    )
  }
  if (url.search || url.hash) {
    throw new PaperGuardError('gateway_url_invalid', 'the paper gateway URL must not carry a query')
  }
  // `api.ibkr.com.` (fully qualified, trailing dot) is the same public host.
  const hostname = withoutTrailingDots(url.hostname.toLowerCase())
  if (PUBLIC_IBKR_HOST.test(hostname)) {
    throw new PaperGuardError(
      'gateway_host_public_ibkr',
      'public IBKR hosts are refused: use a self-hosted paper Client Portal Gateway'
    )
  }
  const host = url.port ? `${hostname}:${url.port}` : hostname
  if (!allowlist.includes(host) && !allowlist.includes(hostname)) {
    throw new PaperGuardError(
      'gateway_host_not_allowlisted',
      'the paper gateway host is not in the paper gateway allowlist'
    )
  }

  const accountId = input.accountId
  const guard: PaperGuard = Object.freeze({
    environment: 'paper' as const,
    accountId,
    gatewayBaseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
    verifyGatewayAccounts: (accounts: BrokerAccounts): GatewayAccountVerdict => {
      const listed = [
        ...accounts.accounts,
        ...(accounts.selectedAccount ? [accounts.selectedAccount] : []),
      ]
      if (accounts.accounts.length === 0) return { ok: false, reason: 'no_accounts' }
      if (listed.some(account => !PAPER_ACCOUNT_PATTERN.test(account))) {
        return { ok: false, reason: 'live_account_detected' }
      }
      if (!accounts.accounts.includes(accountId)) return { ok: false, reason: 'account_not_listed' }
      return { ok: true }
    },
    coversIntent: intent =>
      (intent.environment as string) === 'paper' && intent.accountId === accountId,
  })
  issued.add(guard)
  return guard
}
