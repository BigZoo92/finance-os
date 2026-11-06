import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  applyWebSecurityHeaders,
  buildContentSecurityPolicy,
  createCspNonce,
  HSTS_HEADER_VALUE,
  isSecureRequest,
  STATIC_FILE_PATHS,
  staticFileRouteRules,
  WEB_SECURITY_HEADERS,
} from './security-headers'

describe('content security policy', () => {
  it('pins the strict policy of an HTML response', () => {
    // Any change here must keep the E2E check (e2e/csp.spec.ts) free of violations.
    expect(buildContentSecurityPolicy({ nonce: 'n0nce', secure: false })).toBe(
      [
        "default-src 'self'",
        "script-src 'nonce-n0nce' 'strict-dynamic'",
        "style-src 'self' 'nonce-n0nce'",
        "style-src-attr 'unsafe-inline'",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "manifest-src 'self'",
        "worker-src 'self'",
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join('; ')
    )
    expect(buildContentSecurityPolicy({ nonce: 'n0nce', secure: true })).toMatch(
      /; upgrade-insecure-requests$/
    )
  })

  it('never allows inline or evaluated script, nor a script host', () => {
    const scriptSrc = buildContentSecurityPolicy({ nonce: 'n0nce', secure: true })
      .split('; ')
      .find(directive => directive.startsWith('script-src '))
    expect(scriptSrc).toBe("script-src 'nonce-n0nce' 'strict-dynamic'")
  })

  it('draws a fresh 128-bit nonce each time', () => {
    const nonces = new Set(Array.from({ length: 50 }, createCspNonce))
    expect(nonces.size).toBe(50)
    for (const nonce of nonces) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
      expect(atob(nonce)).toHaveLength(16)
    }
  })

  it('applies the strict policy in production only, and only with a nonce', () => {
    const policyOf = (nodeEnv: string, cspNonce?: string) =>
      applyWebSecurityHeaders(new Response('<html></html>'), {
        request: new Request('https://web.local/'),
        nodeEnv,
        ...(cspNonce ? { cspNonce } : {}),
      }).headers.get('content-security-policy')

    expect(policyOf('production', 'n0nce')).toBe(
      buildContentSecurityPolicy({ nonce: 'n0nce', secure: true })
    )
    // Vite's dev server injects scripts without the nonce.
    expect(policyOf('development', 'n0nce')).toBe(WEB_SECURITY_HEADERS['content-security-policy'])
    expect(policyOf('production')).toBe(WEB_SECURITY_HEADERS['content-security-policy'])
  })

  it('keeps the policy the upstream API chose for its own payloads', () => {
    const upstream = new Response('{}', {
      headers: { 'content-security-policy': "default-src 'none'; frame-ancestors 'none'" },
    })
    const response = applyWebSecurityHeaders(upstream, {
      request: new Request('https://web.local/api/auth/me'),
      nodeEnv: 'production',
      cspNonce: 'n0nce',
    })
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'"
    )
  })
})

describe('applyWebSecurityHeaders', () => {
  it('sets the baseline headers on an HTML response', () => {
    const response = applyWebSecurityHeaders(new Response('<html></html>'), {
      request: new Request('http://web.local/'),
      nodeEnv: 'production',
    })
    for (const [name, value] of Object.entries(WEB_SECURITY_HEADERS)) {
      expect(response.headers.get(name)).toBe(value)
    }
    expect(response.headers.get('content-security-policy')).toContain("form-action 'self'")
  })

  it('keeps a header the upstream API already set', () => {
    const upstream = new Response('{}', {
      headers: { 'content-security-policy': "frame-ancestors 'none'; form-action 'none'" },
    })
    const response = applyWebSecurityHeaders(upstream, {
      request: new Request('http://web.local/api/auth/me'),
      nodeEnv: 'production',
    })
    expect(response.headers.get('content-security-policy')).toBe(
      "frame-ancestors 'none'; form-action 'none'"
    )
    expect(response.headers.get('x-frame-options')).toBe('DENY')
  })

  it('adds HSTS only for HTTPS requests in production', () => {
    const insecure = applyWebSecurityHeaders(new Response(''), {
      request: new Request('http://web.local/'),
      nodeEnv: 'production',
    })
    expect(insecure.headers.get('strict-transport-security')).toBeNull()

    const forwarded = applyWebSecurityHeaders(new Response(''), {
      request: new Request('http://web.local/', { headers: { 'x-forwarded-proto': 'https' } }),
      nodeEnv: 'production',
    })
    expect(forwarded.headers.get('strict-transport-security')).toBe(HSTS_HEADER_VALUE)

    const development = applyWebSecurityHeaders(new Response(''), {
      request: new Request('https://web.local/'),
      nodeEnv: 'development',
    })
    expect(development.headers.get('strict-transport-security')).toBeNull()
  })

  it('reads the first forwarded protocol', () => {
    expect(
      isSecureRequest(new Request('http://x/', { headers: { 'x-forwarded-proto': 'https, http' } }))
    ).toBe(true)
    expect(isSecureRequest(new Request('http://x/'))).toBe(false)
  })
})

describe('static file route rules', () => {
  it('give the build assets and every public file the baseline headers, without HSTS', () => {
    const rules = staticFileRouteRules()
    expect(Object.keys(rules)).toEqual([...STATIC_FILE_PATHS])
    for (const rule of Object.values(rules)) {
      expect(rule.headers).toEqual(WEB_SECURITY_HEADERS)
      expect(rule.headers['x-content-type-options']).toBe('nosniff')
      expect(rule.headers['strict-transport-security']).toBeUndefined()
    }
  })

  it('cover every file shipped in public/ (a new public file needs its rule)', () => {
    const publicFiles = readdirSync(new URL('../../public', import.meta.url)).map(
      name => `/${name}`
    )
    expect(publicFiles.length).toBeGreaterThan(0)
    for (const file of publicFiles) {
      expect(STATIC_FILE_PATHS).toContain(file)
    }
  })
})
