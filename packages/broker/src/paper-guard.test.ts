import { describe, expect, it } from 'bun:test'
import { resolveBrokerConfig } from './config'
import { FAKE_GATEWAY_BASE_URL, FAKE_PAPER_ACCOUNT } from './fake-gateway'
import { createIbkrPaperAdapter } from './ibkr-paper-adapter'
import { createPaperGuard, PaperGuardError, type PaperGuard } from './paper-guard'
import type { BrokerEnvironment } from './types'

const valid = {
  environment: 'paper' as BrokerEnvironment,
  accountId: FAKE_PAPER_ACCOUNT,
  gatewayBaseUrl: FAKE_GATEWAY_BASE_URL,
  allowedGatewayHosts: ['paper-gateway.test'],
}

const refusal = (overrides: Partial<typeof valid>) => {
  try {
    createPaperGuard({ ...valid, ...overrides })
    return 'constructed'
  } catch (error) {
    return error instanceof PaperGuardError ? error.reason : 'other error'
  }
}

describe('paper guard construction', () => {
  it('builds for a paper account behind an allowlisted https gateway', () => {
    const guard = createPaperGuard(valid)
    expect(guard.environment).toBe('paper')
    expect(guard.gatewayBaseUrl).toBe(FAKE_GATEWAY_BASE_URL)
    expect(Object.isFrozen(guard)).toBe(true)
  })

  it('refuses every non-paper configuration', () => {
    expect(refusal({ environment: 'simulation' })).toBe('not_paper_environment')
    expect(refusal({ environment: 'live' as unknown as BrokerEnvironment })).toBe(
      'not_paper_environment'
    )
    expect(refusal({ accountId: 'U0000001' })).toBe('account_not_paper')
    expect(refusal({ accountId: 'DF0000001' })).toBe('account_not_paper')
    expect(refusal({ accountId: 'du0000001' })).toBe('account_not_paper')
    expect(refusal({ allowedGatewayHosts: [] })).toBe('allowlist_empty')
    expect(refusal({ allowedGatewayHosts: ['*'] })).toBe('allowlist_empty')
    expect(refusal({ gatewayBaseUrl: 'not a url' })).toBe('gateway_url_invalid')
    expect(refusal({ gatewayBaseUrl: 'http://paper-gateway.test:5000/v1/api' })).toBe(
      'gateway_url_not_https'
    )
    expect(refusal({ gatewayBaseUrl: 'https://user:pw@paper-gateway.test/v1/api' })).toBe(
      'gateway_url_has_credentials'
    )
    expect(refusal({ gatewayBaseUrl: 'https://other-gateway.test:5000/v1/api' })).toBe(
      'gateway_host_not_allowlisted'
    )
    expect(
      refusal({
        gatewayBaseUrl: 'https://api.ibkr.com/v1/api',
        allowedGatewayHosts: ['api.ibkr.com'],
      })
    ).toBe('gateway_host_public_ibkr')
  })

  it('refuses a public IBKR host written as a fully qualified name (trailing dot)', () => {
    for (const gatewayBaseUrl of [
      'https://api.ibkr.com./v1/api',
      'https://API.IBKR.COM../v1/api',
      'https://localhost.interactivebrokers.com.:5000/v1/api',
    ]) {
      expect(
        refusal({
          gatewayBaseUrl,
          allowedGatewayHosts: [
            'api.ibkr.com.',
            'api.ibkr.com',
            'localhost.interactivebrokers.com.:5000',
          ],
        })
      ).toBe('gateway_host_public_ibkr')
    }
  })

  it('treats a trailing dot as the same allowlisted private host, never as another one', () => {
    expect(refusal({ gatewayBaseUrl: 'https://paper-gateway.test./v1/api' })).toBe('constructed')
    expect(
      refusal({
        gatewayBaseUrl: FAKE_GATEWAY_BASE_URL,
        allowedGatewayHosts: ['paper-gateway.test.'],
      })
    ).toBe('constructed')
    expect(refusal({ gatewayBaseUrl: 'https://paper-gateway.test.evil./v1/api' })).toBe(
      'gateway_host_not_allowlisted'
    )
  })

  it('refuses a gateway that reports any non-paper account', () => {
    const guard = createPaperGuard(valid)
    expect(
      guard.verifyGatewayAccounts({
        accounts: [FAKE_PAPER_ACCOUNT],
        selectedAccount: FAKE_PAPER_ACCOUNT,
      })
    ).toEqual({
      ok: true,
    })
    expect(
      guard.verifyGatewayAccounts({ accounts: ['U0000001'], selectedAccount: 'U0000001' })
    ).toEqual({
      ok: false,
      reason: 'live_account_detected',
    })
    expect(
      guard.verifyGatewayAccounts({
        accounts: [FAKE_PAPER_ACCOUNT, 'U0000001'],
        selectedAccount: FAKE_PAPER_ACCOUNT,
      })
    ).toEqual({ ok: false, reason: 'live_account_detected' })
    expect(guard.verifyGatewayAccounts({ accounts: ['DU0000002'], selectedAccount: null })).toEqual(
      {
        ok: false,
        reason: 'account_not_listed',
      }
    )
    expect(guard.verifyGatewayAccounts({ accounts: [], selectedAccount: null })).toEqual({
      ok: false,
      reason: 'no_accounts',
    })
  })

  it('cannot be impersonated by a structurally identical object', () => {
    const lookalike: PaperGuard = { ...createPaperGuard(valid) }
    expect(() =>
      createIbkrPaperAdapter({ guard: lookalike, fetch: async () => new Response('{}') })
    ).toThrow('createPaperGuard')
  })
})

describe('broker configuration', () => {
  const paperEnv = {
    BROKER_ENVIRONMENT: 'paper',
    IBKR_PAPER_GATEWAY_URL: FAKE_GATEWAY_BASE_URL,
    IBKR_PAPER_ACCOUNT_ID: FAKE_PAPER_ACCOUNT,
    IBKR_PAPER_GATEWAY_ALLOWED_HOSTS: 'paper-gateway.test, localhost',
    PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY: 'fake-public-key-for-tests',
  }

  it('defaults to simulation', () => {
    expect(resolveBrokerConfig({})).toEqual({
      environment: 'simulation',
      paper: null,
      problems: [],
    })
  })

  it('never resolves to live: an unknown value falls back to simulation', () => {
    const config = resolveBrokerConfig({ BROKER_ENVIRONMENT: 'live' })
    expect(config.environment).toBe('simulation')
    expect(config.problems).toEqual(["BROKER_ENVIRONMENT must be 'simulation' or 'paper'"])
  })

  it('needs every paper variable and ignores the IBKR Flex ones', () => {
    const flexOnly = resolveBrokerConfig({
      BROKER_ENVIRONMENT: 'paper',
      IBKR_FLEX_TOKEN: 'fake-flex-token',
      IBKR_FLEX_QUERY_IDS: '1',
      IBKR_FLEX_BASE_URL: 'https://flex.example.test',
    })
    expect(flexOnly.environment).toBe('simulation')
    expect(flexOnly.problems).toHaveLength(4)
  })

  it('resolves a complete paper configuration', () => {
    const config = resolveBrokerConfig(paperEnv)
    expect(config.environment).toBe('paper')
    expect(config.paper?.allowedGatewayHosts).toEqual(['paper-gateway.test', 'localhost'])
    expect(config.paper?.timeoutMs).toBe(10_000)
    expect(resolveBrokerConfig({ ...paperEnv, IBKR_PAPER_TIMEOUT_MS: '5' }).environment).toBe(
      'simulation'
    )
  })
})
