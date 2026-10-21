/**
 * Server-only configuration of the broker boundary. Paper trading reads its
 * own `IBKR_PAPER_*` variables and never the IBKR Flex ones (`IBKR_FLEX_*`),
 * which belong to the read-only external-investments boundary.
 *
 * Fail closed: an unknown environment value, or `paper` with anything
 * missing or invalid, resolves to `simulation` with the problems listed.
 * Configuration alone never submits an order: the executor still requires a
 * signed paper authorization, an approval bound to the order hash and an
 * armed kill switch.
 */
export const BROKER_ENV_KEYS = {
  environment: 'BROKER_ENVIRONMENT',
  gatewayUrl: 'IBKR_PAPER_GATEWAY_URL',
  accountId: 'IBKR_PAPER_ACCOUNT_ID',
  allowedGatewayHosts: 'IBKR_PAPER_GATEWAY_ALLOWED_HOSTS',
  timeoutMs: 'IBKR_PAPER_TIMEOUT_MS',
  authorizationPublicKey: 'PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY',
} as const

export type PaperBrokerConfig = Readonly<{
  environment: 'paper'
  gatewayBaseUrl: string
  accountId: string
  allowedGatewayHosts: readonly string[]
  timeoutMs: number
  /** Ed25519 public key (base64/base64url raw or SPKI, or PEM). Never a private key. */
  authorizationPublicKey: string
}>

export type BrokerConfig =
  | Readonly<{ environment: 'simulation'; paper: null; problems: readonly string[] }>
  | Readonly<{ environment: 'paper'; paper: PaperBrokerConfig; problems: readonly [] }>

const DEFAULT_TIMEOUT_MS = 10_000

const trimmed = (value: string | undefined) => {
  const text = value?.trim()
  return text ? text : null
}

export const resolveBrokerConfig = (
  env: Readonly<Record<string, string | undefined>>
): BrokerConfig => {
  const requested = trimmed(env[BROKER_ENV_KEYS.environment]) ?? 'simulation'
  if (requested === 'simulation') return { environment: 'simulation', paper: null, problems: [] }
  if (requested !== 'paper') {
    // The value is not echoed: only 'simulation' and 'paper' exist.
    return {
      environment: 'simulation',
      paper: null,
      problems: [`${BROKER_ENV_KEYS.environment} must be 'simulation' or 'paper'`],
    }
  }

  const problems: string[] = []
  const gatewayBaseUrl = trimmed(env[BROKER_ENV_KEYS.gatewayUrl])
  const accountId = trimmed(env[BROKER_ENV_KEYS.accountId])
  const publicKey = trimmed(env[BROKER_ENV_KEYS.authorizationPublicKey])
  const hosts = (env[BROKER_ENV_KEYS.allowedGatewayHosts] ?? '')
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(Boolean)
  const timeoutText = trimmed(env[BROKER_ENV_KEYS.timeoutMs])
  const timeoutMs = timeoutText === null ? DEFAULT_TIMEOUT_MS : Number(timeoutText)

  if (!gatewayBaseUrl) problems.push(`${BROKER_ENV_KEYS.gatewayUrl} is required for paper`)
  if (!accountId) problems.push(`${BROKER_ENV_KEYS.accountId} is required for paper`)
  if (hosts.length === 0) {
    problems.push(`${BROKER_ENV_KEYS.allowedGatewayHosts} is required for paper`)
  }
  if (!publicKey) {
    problems.push(`${BROKER_ENV_KEYS.authorizationPublicKey} is required for paper`)
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 60_000) {
    problems.push(`${BROKER_ENV_KEYS.timeoutMs} must be an integer between 1000 and 60000`)
  }
  if (problems.length > 0 || !gatewayBaseUrl || !accountId || !publicKey) {
    return { environment: 'simulation', paper: null, problems }
  }
  return {
    environment: 'paper',
    paper: {
      environment: 'paper',
      gatewayBaseUrl,
      accountId,
      allowedGatewayHosts: hosts,
      timeoutMs,
      authorizationPublicKey: publicKey,
    },
    problems: [],
  }
}
