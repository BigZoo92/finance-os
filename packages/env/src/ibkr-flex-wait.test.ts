import { afterEach, describe, expect, it } from 'bun:test'
import { getWorkerEnv } from './index'

// Synthetic environment only; the root .env is never loaded.
const savedEnv = process.env

afterEach(() => {
  process.env = savedEnv
})

const worker = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://user:pass@127.0.0.1:1/db',
  REDIS_URL: 'redis://127.0.0.1:1',
  APP_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef',
  POWENS_CLIENT_ID: 'test-client',
  POWENS_CLIENT_SECRET: 'test-secret',
  POWENS_BASE_URL: 'https://powens.example.test',
  POWENS_DOMAIN: 'demo.powens.test',
  POWENS_REDIRECT_URI_DEV: 'http://127.0.0.1:3000/integrations/powens/callback',
  API_INTERNAL_URL: 'http://127.0.0.1:3001',
}

const readWorkerEnv = (overrides: Record<string, string> = {}) => {
  process.env = { ...worker, ...overrides, FINANCE_OS_SKIP_ROOT_ENV: '1' }
  return getWorkerEnv()
}

describe('IBKR Flex statement wait configuration', () => {
  it('waits about 2.5 minutes for a statement by default, first polling after 5 s', () => {
    const env = readWorkerEnv()
    expect(env.IBKR_FLEX_STATEMENT_WAIT_MS).toBe(150_000)
    expect(env.IBKR_FLEX_STATEMENT_POLL_INTERVAL_MS).toBe(5000)
  })

  it('accepts an operator override', () => {
    const env = readWorkerEnv({
      IBKR_FLEX_STATEMENT_WAIT_MS: '180000',
      IBKR_FLEX_STATEMENT_POLL_INTERVAL_MS: '10000',
    })
    expect(env.IBKR_FLEX_STATEMENT_WAIT_MS).toBe(180_000)
    expect(env.IBKR_FLEX_STATEMENT_POLL_INTERVAL_MS).toBe(10_000)
  })

  it('refuses a poll interval that would break IBKR pacing or an unbounded wait', () => {
    expect(() => readWorkerEnv({ IBKR_FLEX_STATEMENT_POLL_INTERVAL_MS: '200' })).toThrow()
    expect(() => readWorkerEnv({ IBKR_FLEX_STATEMENT_WAIT_MS: '3600000' })).toThrow()
  })
})
