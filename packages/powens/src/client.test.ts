import { afterEach, describe, expect, it } from 'bun:test'
import { createPowensClient } from './client'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('createPowensClient', () => {
  it('turns request aborts into explicit Powens timeout errors', async () => {
    globalThis.fetch = ((_: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            const error = new Error('This operation was aborted')
            error.name = 'AbortError'
            reject(error)
          },
          { once: true }
        )
      })
    }) as typeof fetch

    const client = createPowensClient({
      baseUrl: 'https://tenant.biapi.pro',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      userAgent: 'finance-os-test/1.0',
      timeoutMs: 10,
      maxRetries: 0,
    })

    await expect(client.listConnectionAccounts('conn-1', 'token-1')).rejects.toMatchObject({
      name: 'PowensApiError',
      statusCode: null,
      message: 'Powens request timed out after 10ms',
    })
  })
})

describe('listAccountInvestments', () => {
  const client = () =>
    createPowensClient({
      baseUrl: 'https://tenant.biapi.pro',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      userAgent: 'finance-os-test/1.0',
      timeoutMs: 50,
      maxRetries: 0,
    })
  const respond = (status: number, body: unknown) => {
    const calls: string[] = []
    globalThis.fetch = ((input: string | URL | Request) => {
      calls.push(String(input))
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        })
      )
    }) as typeof fetch
    return calls
  }

  it('returns the live lines of the account', async () => {
    const calls = respond(200, {
      investments: [
        { id: 1, code: 'LU1681043599', code_type: 'ISIN', quantity: 3, valuation: 1500 },
        { id: 2, label: 'Sold line', deleted: '2026-01-01 00:00:00' },
        'not an object',
      ],
    })
    const result = await client().listAccountInvestments('42', 'token-1')
    expect(result).toEqual({
      ok: true,
      investments: [
        { id: 1, code: 'LU1681043599', code_type: 'ISIN', quantity: 3, valuation: 1500 },
      ],
    })
    expect(calls).toEqual(['https://tenant.biapi.pro/users/me/accounts/42/investments'])
  })

  it('returns an HTTP failure instead of throwing', async () => {
    respond(404, { code: 'notFound' })
    expect(await client().listAccountInvestments('42', 'token-1')).toEqual({
      ok: false,
      reason: 'http_error',
      statusCode: 404,
    })
  })

  it('rejects a payload without an investments array', async () => {
    respond(200, { accounts: [] })
    expect(await client().listAccountInvestments('42', 'token-1')).toEqual({
      ok: false,
      reason: 'invalid_payload',
      statusCode: null,
    })
  })

  it('returns a network failure instead of throwing', async () => {
    globalThis.fetch = (() =>
      Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch
    expect(await client().listAccountInvestments('42', 'token-1')).toEqual({
      ok: false,
      reason: 'network_error',
      statusCode: null,
    })
  })
})
