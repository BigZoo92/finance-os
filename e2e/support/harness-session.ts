import { createHmac } from 'node:crypto'

/**
 * Throwaway session secret of the e2e harness API (playwright.config.ts). It only exists in
 * this fake stack (database and Redis unreachable), never in a real environment.
 */
export const E2E_SESSION_SECRET = 'test-session-secret-12345678901234567890'

/**
 * The harness is ours when Playwright starts the servers (no E2E_BASE_URL), or when an
 * already running copy of the harness env is declared with E2E_HARNESS_STACK=1.
 */
export const isHarnessStack = () =>
  !process.env.E2E_BASE_URL?.trim() || process.env.E2E_HARNESS_STACK === '1'

const sign = (payload: string, secret: string) =>
  createHmac('sha256', secret).update(payload).digest('base64url')

/**
 * Mints an owner session cookie value with the same format as `apps/api/src/auth/session.ts`
 * (base64url JSON payload, HMAC-SHA256 signature). Lets owner specs run without a real
 * password hash or database. `secret` and `issuedAtSeconds` let negative tests forge cookies.
 */
export const mintSessionToken = ({
  secret = E2E_SESSION_SECRET,
  issuedAtSeconds = Math.floor(Date.now() / 1000),
  payload = { admin: true, iat: issuedAtSeconds },
}: {
  secret?: string
  issuedAtSeconds?: number
  payload?: Record<string, unknown>
} = {}) => {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${encoded}.${sign(encoded, secret)}`
}

export const SESSION_COOKIE_NAME = 'finance_os_session'
