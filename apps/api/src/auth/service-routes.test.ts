import { describe, expect, it } from 'bun:test'
import { requireAdminOrServiceAccess } from './guard'
import {
  hasServiceAccess,
  isServiceTokenRoute,
  SERVICE_TOKEN_ROUTES,
  toServicePath,
} from './service-routes'

const contextFor = ({
  method = 'POST',
  path,
  mode = 'demo',
  validToken = true,
}: {
  method?: string
  path: string
  mode?: 'admin' | 'demo'
  validToken?: boolean
}) => ({
  request: new Request(`http://api.internal${path}`, { method }),
  auth: { mode },
  internalAuth: { hasValidToken: validToken, tokenSource: validToken ? 'x-internal-token' : null },
  requestMeta: { requestId: 'req-service-routes', startedAtMs: 0 },
})

describe('service token routes', () => {
  it('maps the bare and /api mounts to one path', () => {
    expect(toServicePath('/api/ops/refresh/all')).toBe('/ops/refresh/all')
    expect(toServicePath('/ops/refresh/all/')).toBe('/ops/refresh/all')
    expect(toServicePath('/api')).toBe('/')
    expect(toServicePath('/apiary/x')).toBe('/apiary/x')
  })

  it('accepts every declared worker route on both mounts and nothing else', () => {
    for (const route of SERVICE_TOKEN_ROUTES) {
      expect(isServiceTokenRoute(route.method, route.path)).toBe(true)
      expect(isServiceTokenRoute(route.method, `/api${route.path}`)).toBe(true)
      expect(isServiceTokenRoute('GET', route.path)).toBe(false)
    }
    expect(isServiceTokenRoute('GET', '/dashboard/advisor/investment-strategy')).toBe(false)
    expect(isServiceTokenRoute('POST', '/dashboard/advisor/investment-plan/generate')).toBe(false)
    expect(isServiceTokenRoute('POST', '/dashboard/valuation/refresh')).toBe(false)
    expect(isServiceTokenRoute('POST', '/dashboard/advisor/run-daily/extra')).toBe(false)
  })

  it('grants service access only for a valid token on a service route', () => {
    expect(hasServiceAccess(contextFor({ path: '/dashboard/advisor/run-daily' }))).toBe(true)
    expect(hasServiceAccess(contextFor({ path: '/api/dashboard/news/ingest' }))).toBe(true)
    expect(
      hasServiceAccess(contextFor({ path: '/dashboard/advisor/run-daily', validToken: false }))
    ).toBe(false)
    expect(hasServiceAccess(contextFor({ method: 'GET', path: '/dashboard/data-quality' }))).toBe(
      false
    )
    expect(hasServiceAccess({ internalAuth: { hasValidToken: true, tokenSource: 'x' } })).toBe(
      false
    )
  })

  it('requireAdminOrServiceAccess admits admins anywhere and the token only on service routes', () => {
    expect(() =>
      requireAdminOrServiceAccess(
        contextFor({
          method: 'GET',
          path: '/dashboard/advisor/investment-strategy',
          mode: 'admin',
          validToken: false,
        })
      )
    ).not.toThrow()
    expect(() =>
      requireAdminOrServiceAccess(contextFor({ path: '/ops/refresh/all' }))
    ).not.toThrow()
    expect(() =>
      requireAdminOrServiceAccess(
        contextFor({ path: '/dashboard/advisor/investment-plan/generate' })
      )
    ).toThrow()
    expect(() =>
      requireAdminOrServiceAccess(
        contextFor({ method: 'GET', path: '/dashboard/valuation/status' })
      )
    ).toThrow()
  })
})
