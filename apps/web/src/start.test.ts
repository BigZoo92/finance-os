import { describe, expect, it } from 'vitest'
import { requestAuthContextMiddleware } from './start'

type ServerFn = (options: {
  request: Request
  next: (options?: { context?: Record<string, unknown> }) => Promise<unknown>
}) => Promise<unknown>

// The middleware server function exactly as TanStack Start invokes it.
const serverFn = (requestAuthContextMiddleware.options as unknown as { server: ServerFn }).server

// `next()` resolves to the middleware context, never to a bare Response.
const runMiddleware = async (request: Request, response: Response) => {
  let forwardedContext: Record<string, unknown> | undefined
  const context = { request, pathname: new URL(request.url).pathname, context: {}, response }
  const returned = await serverFn({
    request,
    next: async options => {
      forwardedContext = options?.context
      return context
    },
  })
  const finalResponse =
    returned instanceof Response ? returned : (returned as typeof context).response
  return { returned, context, finalResponse, forwardedContext }
}

describe('request middleware', () => {
  it('applies security, cache and request-id headers to SSR HTML', async () => {
    const request = new Request('https://finance.local/ia', {
      headers: { 'x-forwarded-proto': 'https', 'x-request-id': 'req-ssr-1' },
    })
    const html = new Response('<html><body>cockpit</body></html>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })

    const { returned, context, finalResponse } = await runMiddleware(request, html)

    expect(returned).toBe(context)
    expect(finalResponse.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(finalResponse.headers.get('x-frame-options')).toBe('DENY')
    expect(finalResponse.headers.get('x-content-type-options')).toBe('nosniff')
    expect(finalResponse.headers.get('referrer-policy')).toBe('no-referrer')
    expect(finalResponse.headers.get('x-robots-tag')).toContain('noindex')
    expect(finalResponse.headers.get('cache-control')).toBe('no-store')
    expect(finalResponse.headers.get('vary')).toBe('Cookie')
    expect(finalResponse.headers.get('x-request-id')).toBe('req-ssr-1')
    expect(finalResponse.headers.get('server-timing')).toMatch(/^app;dur=\d+$/)
  })

  it('forwards only the visitor cookie and request metadata to SSR loaders', async () => {
    const request = new Request('http://finance.local/ia?tab=plan', {
      headers: { cookie: 'session=abc', 'x-request-id': 'req-ctx' },
    })
    const { forwardedContext } = await runMiddleware(request, new Response('ok'))

    expect(forwardedContext).toEqual({
      requestOrigin: 'http://finance.local',
      requestPath: '/ia?tab=plan',
      requestCookieHeader: 'session=abc',
      requestId: 'req-ctx',
      cspNonce: expect.stringMatching(/^[A-Za-z0-9+/]{22}==$/),
    })
  })

  it('allows only the scripts rendered with this response’s nonce in production', async () => {
    const previous = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      const html = () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
      const first = await runMiddleware(new Request('https://finance.local/'), html())
      const second = await runMiddleware(new Request('https://finance.local/'), html())
      const nonce = first.forwardedContext?.cspNonce as string
      const policy = first.finalResponse.headers.get('content-security-policy')
      expect(policy).toContain(`script-src 'nonce-${nonce}' 'strict-dynamic'`)
      expect(policy).toContain("object-src 'none'")
      expect(policy).toContain('upgrade-insecure-requests')
      // A fresh nonce per response, never one from an earlier page.
      expect(second.forwardedContext?.cspNonce).not.toBe(nonce)
      expect(second.finalResponse.headers.get('content-security-policy')).not.toContain(nonce)
    } finally {
      process.env.NODE_ENV = previous
    }
  })

  it('copies a redirect with immutable headers and still secures it', async () => {
    const request = new Request('http://finance.local/ia')
    const redirect = Response.redirect('http://finance.local/login', 307)

    const { returned, finalResponse } = await runMiddleware(request, redirect)

    expect(returned).toBeInstanceOf(Response)
    expect(finalResponse).not.toBe(redirect)
    expect(finalResponse.status).toBe(307)
    expect(finalResponse.headers.get('location')).toBe('http://finance.local/login')
    expect(finalResponse.headers.get('x-frame-options')).toBe('DENY')
    expect(finalResponse.headers.get('x-request-id')).toBeTruthy()
  })

  it('marks proxied API payloads no-store unless the API chose a policy', async () => {
    const request = new Request('http://finance.local/api/dashboard/summary')
    const json = new Response('{}', { headers: { 'content-type': 'application/json' } })
    const { finalResponse } = await runMiddleware(request, json)
    expect(finalResponse.headers.get('cache-control')).toBe('no-store')

    const cached = new Response('{}', {
      headers: { 'content-type': 'application/json', 'cache-control': 'private, max-age=30' },
    })
    const { finalResponse: kept } = await runMiddleware(
      new Request('http://finance.local/api/dashboard/news'),
      cached
    )
    expect(kept.headers.get('cache-control')).toBe('private, max-age=30')
  })

  it('keeps the cache policy of static assets while adding security headers', async () => {
    const request = new Request('http://finance.local/assets/app-abc123.js')
    const asset = new Response('export {}', {
      headers: {
        'content-type': 'text/javascript',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    })
    const { finalResponse } = await runMiddleware(request, asset)

    expect(finalResponse.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(finalResponse.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('appends Cookie to an existing Vary header on HTML', async () => {
    const html = new Response('<html></html>', {
      headers: { 'content-type': 'text/html', vary: 'Accept-Encoding' },
    })
    const { finalResponse } = await runMiddleware(new Request('http://finance.local/'), html)
    expect(finalResponse.headers.get('vary')).toBe('Accept-Encoding, Cookie')
  })
})
