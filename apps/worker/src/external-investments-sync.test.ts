import { describe, expect, it } from 'bun:test'
import { ExternalInvestmentProviderError } from '@finance-os/external-investments'
import {
  buildExternalInvestmentRequestSyncKey,
  claimExternalInvestmentRequestSync,
  providerFailureStatus,
  resolveExternalInvestmentLockTtlSeconds,
  resolveExternalInvestmentWorkerServerConfig,
  toIbkrAllQueriesFailedError,
} from './external-investments-sync'

const createRedisStub = () => {
  const keys = new Set<string>()
  return {
    async set(key: string) {
      if (keys.has(key)) {
        return null
      }
      keys.add(key)
      return 'OK'
    },
    keys,
  }
}

describe('external investment request sync idempotence', () => {
  it('uses request id and provider connection id in the duplicate key', () => {
    expect(
      buildExternalInvestmentRequestSyncKey({
        requestId: 'req-1',
        providerConnectionId: 'ibkr:flex',
      })
    ).toBe('external-sync:req-1:ibkr:flex')
  })

  it('allows only one sync claim for the same request and provider connection', async () => {
    const redis = createRedisStub()

    await expect(
      claimExternalInvestmentRequestSync({
        redisClient: redis,
        requestId: 'req-1',
        providerConnectionId: 'ibkr:flex',
      })
    ).resolves.toBe(true)
    await expect(
      claimExternalInvestmentRequestSync({
        redisClient: redis,
        requestId: 'req-1',
        providerConnectionId: 'ibkr:flex',
      })
    ).resolves.toBe(false)
  })

  it('allows different providers or request ids to sync independently', async () => {
    const redis = createRedisStub()

    await expect(
      claimExternalInvestmentRequestSync({
        redisClient: redis,
        requestId: 'req-1',
        providerConnectionId: 'ibkr:flex',
      })
    ).resolves.toBe(true)
    await expect(
      claimExternalInvestmentRequestSync({
        redisClient: redis,
        requestId: 'req-1',
        providerConnectionId: 'binance:spot',
      })
    ).resolves.toBe(true)
    await expect(
      claimExternalInvestmentRequestSync({
        redisClient: redis,
        requestId: 'req-2',
        providerConnectionId: 'ibkr:flex',
      })
    ).resolves.toBe(true)
  })
})

describe('external investment worker environment configuration', () => {
  const baseEnv = {
    IBKR_FLEX_QUERY_IDS: [] as string[],
    IBKR_FLEX_BASE_URL: 'https://ndcdyn.interactivebrokers.com',
    IBKR_FLEX_USER_AGENT: 'Finance-OS External Investments/1.0',
    BINANCE_SPOT_BASE_URL: 'https://api.binance.com',
  }

  it('uses IBKR Flex environment credentials without requiring Binance', () => {
    const config = resolveExternalInvestmentWorkerServerConfig({
      ...baseEnv,
      IBKR_FLEX_TOKEN: 'flex-token',
      IBKR_FLEX_QUERY_IDS: ['daily-query'],
    })

    expect(config.configured).toEqual({ ibkr: true, binance: false })
    expect(config.credentials.ibkr).toMatchObject({
      flexToken: 'flex-token',
      queryIds: ['daily-query'],
    })
  })

  it('uses Binance environment credentials without requiring IBKR', () => {
    const config = resolveExternalInvestmentWorkerServerConfig({
      ...baseEnv,
      BINANCE_SPOT_API_KEY: 'api-key',
      BINANCE_SPOT_API_SECRET: 'api-secret',
    })

    expect(config.configured).toEqual({ ibkr: false, binance: true })
    expect(config.credentials.binance).toMatchObject({
      apiKey: 'api-key',
      apiSecret: 'api-secret',
    })
  })
})

describe('IBKR statement wait in the worker', () => {
  const ibkrPayload = (queryIds: string[]) => ({
    provider: 'ibkr' as const,
    kind: 'ibkr_flex' as const,
    flexToken: 'flex-token',
    queryIds,
  })
  const waitEnv = { IBKR_FLEX_STATEMENT_WAIT_MS: 150_000, IBKR_FLEX_TIMEOUT_MS: 30_000 }

  it('keeps the connection lease longer than the statement wait of every query', () => {
    expect(
      resolveExternalInvestmentLockTtlSeconds({ payload: ibkrPayload(['q1']), env: waitEnv })
    ).toBe(15 * 60)

    const three = resolveExternalInvestmentLockTtlSeconds({
      payload: ibkrPayload(['q1', 'q2', 'q3']),
      env: waitEnv,
    })
    // 3 x (150 s wait + 4 x 30 s requests) + 5 min margin.
    expect(three).toBe(3 * 270 + 300)

    const longWait = resolveExternalInvestmentLockTtlSeconds({
      payload: ibkrPayload(['q1']),
      env: { IBKR_FLEX_STATEMENT_WAIT_MS: 900_000, IBKR_FLEX_TIMEOUT_MS: 30_000 },
    })
    expect(longWait * 1000).toBeGreaterThan(900_000)
  })

  it('keeps the fixed lease for Binance', () => {
    expect(
      resolveExternalInvestmentLockTtlSeconds({
        payload: {
          provider: 'binance',
          kind: 'binance_spot',
          apiKey: 'api-key',
          apiSecret: 'api-secret',
        },
        env: waitEnv,
      })
    ).toBe(15 * 60)
  })

  it('records a statement that is not ready as a clear retryable reason, not a normalization failure', () => {
    const notReady = new ExternalInvestmentProviderError({
      provider: 'ibkr',
      code: 'PROVIDER_STATEMENT_NOT_READY',
      message:
        'Relevé IBKR pas encore prêt : génération toujours en cours après 150 s d’attente. Relancez la synchronisation plus tard.',
      retryable: true,
    })

    const failure = providerFailureStatus(toIbkrAllQueriesFailedError(notReady))

    expect(failure.errorCode).toBe('PROVIDER_STATEMENT_NOT_READY')
    expect(failure.errorMessage).toContain('Relevé IBKR pas encore prêt')
  })

  it('falls back to a schema error when no query ran', () => {
    expect(providerFailureStatus(toIbkrAllQueriesFailedError(null)).errorCode).toBe(
      'PROVIDER_SCHEMA_CHANGED'
    )
  })
})
