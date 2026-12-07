import { describe, expect, it } from 'vitest'
import {
  buildDownstreamHeaders,
  buildUpstreamHeaders,
  buildUpstreamUrl,
  isPrivateNetworkAddress,
  proxyApiRequest,
  readPeerAddress,
  resolveClientAddress,
  resolveInternalApiBaseUrl,
} from './api-proxy'

describe('resolveInternalApiBaseUrl', () => {
  it('reads API_INTERNAL_URL at call time and strips trailing slashes', () => {
    expect(resolveInternalApiBaseUrl({ API_INTERNAL_URL: 'http://api:3001/' })).toBe(
      'http://api:3001'
    )
    expect(resolveInternalApiBaseUrl({ API_INTERNAL_URL: '  ' })).toBe('http://127.0.0.1:3001')
    expect(resolveInternalApiBaseUrl({})).toBe('http://127.0.0.1:3001')
  })
})

describe('buildUpstreamUrl', () => {
  it('maps the /api splat onto the internal API root and keeps the query string', () => {
    expect(
      buildUpstreamUrl({
        baseUrl: 'http://api:3001',
        splat: 'dashboard/summary',
        search: '?range=30d',
      })
    ).toBe('http://api:3001/dashboard/summary?range=30d')
    expect(buildUpstreamUrl({ baseUrl: 'http://api:3001', splat: undefined, search: '' })).toBe(
      'http://api:3001/'
    )
  })
})

describe('header translation', () => {
  it('drops hop-by-hop headers upstream and keeps cookies and request ids', () => {
    const headers = buildUpstreamHeaders(
      new Headers({
        host: 'finance-os.local',
        connection: 'keep-alive',
        cookie: 'finance_os_session=abc',
        'x-request-id': 'req-1',
        'content-type': 'application/json',
      })
    )
    expect(headers.get('host')).toBeNull()
    expect(headers.get('connection')).toBeNull()
    expect(headers.get('cookie')).toBe('finance_os_session=abc')
    expect(headers.get('x-request-id')).toBe('req-1')
  })

  it('never relays server-to-server credentials sent by a browser', () => {
    const headers = buildUpstreamHeaders(
      new Headers({
        cookie: 'finance_os_session=abc',
        'x-request-id': 'req-forged',
        authorization: 'Bearer forged-token',
        'x-internal-token': 'forged-token',
        'X-Finance-OS-Access-Token': 'forged-token',
        'x-finance-os-debug-token': 'forged-token',
      })
    )
    expect(headers.get('authorization')).toBeNull()
    expect(headers.get('x-internal-token')).toBeNull()
    expect(headers.get('x-finance-os-access-token')).toBeNull()
    expect(headers.get('x-finance-os-debug-token')).toBeNull()
    // The admin session cookie, the only browser credential, still reaches the API.
    expect(headers.get('cookie')).toBe('finance_os_session=abc')
    expect(headers.get('x-request-id')).toBe('req-forged')
  })

  it('forwards every Set-Cookie header and drops encoding headers of the decoded body', () => {
    const upstream = new Headers({
      'content-type': 'application/json',
      'content-encoding': 'br',
      'content-length': '12',
      'cache-control': 'no-store',
    })
    upstream.append('set-cookie', 'a=1; Path=/; HttpOnly')
    upstream.append('set-cookie', 'b=2; Path=/; Secure')

    const headers = buildDownstreamHeaders(upstream, 'req-2')
    expect(headers.getSetCookie()).toEqual(['a=1; Path=/; HttpOnly', 'b=2; Path=/; Secure'])
    expect(headers.get('content-encoding')).toBeNull()
    expect(headers.get('content-length')).toBeNull()
    expect(headers.get('cache-control')).toBe('no-store')
    expect(headers.get('x-request-id')).toBe('req-2')
  })
})

describe('proxyApiRequest', () => {
  it('forwards method, path, query, headers and body to the runtime-resolved API', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const request = new Request('http://web.local/api/dashboard/goals?range=7d', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 's=1', 'x-request-id': 'req-3' },
      body: JSON.stringify({ name: 'Épargne' }),
    })

    const response = await proxyApiRequest({
      request,
      splat: 'dashboard/goals',
      baseUrl: 'http://api:3001',
      fetchImpl: async (url, init) => {
        calls.push({ url, init })
        const body = await new Response(init.body as BodyInit).text()
        return Response.json(
          { ok: true, echo: JSON.parse(body) },
          { status: 201, headers: { 'x-request-id': 'req-3' } }
        )
      },
    })

    expect(calls[0]?.url).toBe('http://api:3001/dashboard/goals?range=7d')
    expect(calls[0]?.init.method).toBe('POST')
    expect(calls[0]?.init.redirect).toBe('manual')
    expect(new Headers(calls[0]?.init.headers).get('cookie')).toBe('s=1')
    expect(new Headers(calls[0]?.init.headers).get('x-request-id')).toBe('req-3')
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ ok: true, echo: { name: 'Épargne' } })
  })

  it('strips forged credential headers from a proxied browser request', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const request = new Request('http://web.local/api/dashboard/advisor/investment-strategy', {
      method: 'GET',
      headers: {
        cookie: 's=1',
        'x-request-id': 'req-forged-2',
        'x-internal-token': 'guess',
        authorization: 'Bearer guess',
      },
    })

    await proxyApiRequest({
      request,
      splat: 'dashboard/advisor/investment-strategy',
      baseUrl: 'http://api:3001',
      fetchImpl: async (url, init) => {
        calls.push({ url, init })
        return Response.json({ mode: 'demo' }, { status: 200 })
      },
    })

    const upstream = new Headers(calls[0]?.init.headers)
    expect(upstream.get('x-internal-token')).toBeNull()
    expect(upstream.get('authorization')).toBeNull()
    expect(upstream.get('cookie')).toBe('s=1')
  })

  it('assigns a request id when the browser did not send one', async () => {
    let forwarded: string | null = null
    const response = await proxyApiRequest({
      request: new Request('http://web.local/api/auth/me'),
      splat: 'auth/me',
      baseUrl: 'http://api:3001',
      fetchImpl: async (_url, init) => {
        forwarded = new Headers(init.headers).get('x-request-id')
        return Response.json({ mode: 'demo' })
      },
    })
    expect(forwarded).toBeTruthy()
    expect(response.headers.get('x-request-id')).toBe(forwarded)
  })

  it('answers 502 with a safe envelope when the API is unreachable', async () => {
    const response = await proxyApiRequest({
      request: new Request('http://web.local/api/health', { headers: { 'x-request-id': 'req-4' } }),
      splat: 'health',
      baseUrl: 'http://api:3001',
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
    })
    expect(response.status).toBe(502)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({
      ok: false,
      code: 'API_UNAVAILABLE',
      message: 'Internal API unavailable',
      requestId: 'req-4',
    })
  })
})

describe('client address forwarded to the API (login rate-limit key)', () => {
  it('classifies the private networks an edge proxy talks from', () => {
    for (const address of [
      '10.0.1.4',
      '172.18.0.3',
      '192.168.1.2',
      '127.0.0.1',
      '::1',
      '::ffff:172.20.0.2',
      'fd00::5',
      'fe80::1',
      '100.64.0.9',
    ]) {
      expect(isPrivateNetworkAddress(address)).toBe(true)
    }
    for (const address of [
      '203.0.113.7',
      '172.32.0.1',
      '8.8.8.8',
      '2001:db8::1',
      '::ffff:198.51.100.2',
    ]) {
      expect(isPrivateNetworkAddress(address)).toBe(false)
    }
  })

  it('ignores a forged x-forwarded-for from a public peer: the peer is the visitor', () => {
    expect(
      resolveClientAddress({ peerAddress: '203.0.113.7', forwardedFor: '1.2.3.4, 5.6.7.8' })
    ).toBe('203.0.113.7')
  })

  it('takes the last x-forwarded-for entry (set by the edge) when the peer is the edge proxy', () => {
    expect(resolveClientAddress({ peerAddress: '172.18.0.3', forwardedFor: '203.0.113.7' })).toBe(
      '203.0.113.7'
    )
    expect(
      resolveClientAddress({ peerAddress: '172.18.0.3', forwardedFor: '6.6.6.6, 203.0.113.7' })
    ).toBe('203.0.113.7')
    expect(resolveClientAddress({ peerAddress: '172.18.0.3', forwardedFor: null })).toBe(
      '172.18.0.3'
    )
    expect(
      resolveClientAddress({ peerAddress: '172.18.0.3', forwardedFor: 'not-an-ip<script>' })
    ).toBe('172.18.0.3')
  })

  it('sends no address when the peer is unknown, so forging cannot split the bucket', () => {
    expect(resolveClientAddress({ peerAddress: undefined, forwardedFor: '1.2.3.4' })).toBeNull()
    expect(resolveClientAddress({ peerAddress: 'garbage value', forwardedFor: null })).toBeNull()
  })

  it('reads the peer from the runtime request, never from a header', () => {
    const request = new Request('http://web.local/api/auth/login', {
      headers: { 'x-forwarded-for': '1.2.3.4' },
    })
    expect(readPeerAddress(request)).toBeUndefined()
    Object.defineProperty(request, 'ip', { value: '203.0.113.7' })
    expect(readPeerAddress(request)).toBe('203.0.113.7')
  })

  it('replaces every visitor-written address header upstream', async () => {
    const calls: Array<{ init: RequestInit }> = []
    const request = new Request('http://web.local/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '1.2.3.4',
        'x-real-ip': '1.2.3.4',
        forwarded: 'for=1.2.3.4',
      },
      body: '{}',
    })
    await proxyApiRequest({
      request,
      splat: 'auth/login',
      peerAddress: '203.0.113.7',
      baseUrl: 'http://api:3001',
      fetchImpl: async (_url, init) => {
        calls.push({ init })
        return Response.json({ ok: true })
      },
    })
    const upstream = new Headers(calls[0]?.init.headers)
    expect(upstream.get('x-forwarded-for')).toBe('203.0.113.7')
    expect(upstream.get('x-real-ip')).toBeNull()
    expect(upstream.get('forwarded')).toBeNull()
    expect(
      buildUpstreamHeaders(new Headers({ 'x-forwarded-for': '1.2.3.4' })).get('x-forwarded-for')
    ).toBeNull()
  })
})

describe('request id continuity with the SSR request middleware', () => {
  it('forwards and answers with the id the middleware chose when the browser sent none', async () => {
    let forwarded: string | null = null
    const response = await proxyApiRequest({
      request: new Request('http://web.local/api/auth/me'),
      splat: 'auth/me',
      requestId: 'mw-request-id-1',
      baseUrl: 'http://api:3001',
      fetchImpl: async (_url, init) => {
        forwarded = new Headers(init.headers).get('x-request-id')
        return Response.json({ mode: 'demo' })
      },
    })
    expect(forwarded).toBe('mw-request-id-1')
    expect(response.headers.get('x-request-id')).toBe('mw-request-id-1')
  })
})

describe('request id from the visitor', () => {
  it('keeps a plain id and replaces an oversized or unsafe one', async () => {
    const forwarded: Array<string | null> = []
    const send = (id: string) =>
      proxyApiRequest({
        request: new Request('http://web.local/api/health', { headers: { 'x-request-id': id } }),
        splat: 'health',
        baseUrl: 'http://api:3001',
        fetchImpl: async (_url, init) => {
          forwarded.push(new Headers(init.headers).get('x-request-id'))
          return Response.json({ ok: true })
        },
      })
    await send('req-1.a:b_c')
    await send('x'.repeat(129))
    await send('id with spaces')
    expect(forwarded[0]).toBe('req-1.a:b_c')
    expect(forwarded[1]).not.toBe('x'.repeat(129))
    expect(forwarded[1]).toMatch(/^[0-9a-f-]{36}$/)
    expect(forwarded[2]).toMatch(/^[0-9a-f-]{36}$/)
  })
})
