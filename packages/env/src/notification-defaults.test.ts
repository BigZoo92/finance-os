import { afterEach, describe, expect, it } from 'bun:test'
import { getApiEnv, getWorkerEnv } from './index'

/*
 * Nothing may leave Finance-OS by default. The decision cycle writes Flash and monthly
 * messages to the outbox, the relay would post them to Discord, and web push needs keys and a
 * delivery provider: all of them stay off or absent unless the owner sets them. Every case
 * replaces the process environment with a synthetic one; the root .env is never loaded.
 */

const savedEnv = process.env

afterEach(() => {
  process.env = savedEnv
})

const withEnv = <T>(env: Record<string, string>, read: () => T): T => {
  process.env = { ...env, FINANCE_OS_SKIP_ROOT_ENV: '1' }
  return read()
}

// Synthetic values required by the parsers; none is a real credential.
const required = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://user:pass@127.0.0.1:1/db',
  REDIS_URL: 'redis://127.0.0.1:1',
  APP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef',
  POWENS_CLIENT_ID: 'test-client',
  POWENS_CLIENT_SECRET: 'test-secret',
  POWENS_BASE_URL: 'https://powens.example.test',
  POWENS_DOMAIN: 'demo.powens.test',
  POWENS_REDIRECT_URI_DEV: 'http://127.0.0.1:3000/integrations/powens/callback',
}

const worker = { ...required, API_INTERNAL_URL: 'http://127.0.0.1:3001' }

const api = {
  ...required,
  APP_URL: 'http://127.0.0.1:3000/',
  AUTH_ADMIN_EMAIL: 'admin@example.test',
  AUTH_ADMIN_PASSWORD_HASH: 'pbkdf2$sha256$100000$c2FsdA$aGFzaA',
  AUTH_SESSION_SECRET: 'test-session-secret-123456789012345678',
}

describe('notification defaults: nothing leaves by default', () => {
  it('keeps the decision cycle, the Discord relay and every webhook off', () => {
    const env = withEnv(worker, getWorkerEnv)
    expect(env.DECISION_CYCLE_ENABLED).toBe(false)
    expect(env.NOTIFICATION_RELAY_ENABLED).toBe(false)
    expect(env.DISCORD_WEBHOOK_FLASH_URL).toBeUndefined()
    expect(env.DISCORD_WEBHOOK_MONTHLY_URL).toBeUndefined()
    expect(env.DISCORD_WEBHOOK_SYSTEM_URL).toBeUndefined()
    expect(env.PUSH_DELIVERY_PROVIDER_URL).toBeUndefined()
    expect(env.PUSH_VAPID_PRIVATE_KEY).toBeUndefined()
  })

  it('turns the relay on only when the owner says so', () => {
    expect(withEnv({ ...worker, NOTIFICATION_RELAY_ENABLED: 'true' }, getWorkerEnv)).toMatchObject({
      NOTIFICATION_RELAY_ENABLED: true,
    })
    expect(withEnv({ ...worker, NOTIFICATION_RELAY_ENABLED: 'false' }, getWorkerEnv)).toMatchObject(
      { NOTIFICATION_RELAY_ENABLED: false }
    )
  })

  it('gives the API no web push delivery path by default', () => {
    const env = withEnv(api, getApiEnv)
    expect(env.PUSH_DELIVERY_PROVIDER_URL).toBeUndefined()
    expect(env.PUSH_VAPID_PRIVATE_KEY).toBeUndefined()
  })
})
