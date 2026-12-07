import { getInternalAuth } from './context'

/**
 * Server-to-server routes that accept the private access token without an
 * admin session. Every entry has a known caller; the token grants nothing
 * anywhere else: private reads and owner mutations require the admin session.
 * Debug routes (`/debug/*`, `/__routes`) keep their own token-only gate.
 */
export const SERVICE_TOKEN_ROUTES = [
  { method: 'POST', path: '/ops/refresh/all', caller: 'worker daily-intelligence scheduler' },
  { method: 'POST', path: '/dashboard/news/ingest', caller: 'worker news and social schedulers' },
  { method: 'POST', path: '/dashboard/markets/refresh', caller: 'worker market refresh scheduler' },
  {
    method: 'POST',
    path: '/dashboard/advisor/run-daily',
    caller: 'worker advisor daily scheduler',
  },
  {
    method: 'POST',
    path: '/dashboard/advisor/post-mortem/run',
    caller: 'worker post-mortem scheduler',
  },
  {
    method: 'POST',
    path: '/dashboard/trading-lab/attention/rebuild',
    caller: 'worker attention rebuild scheduler',
  },
  {
    method: 'POST',
    path: '/dashboard/signals/x-twitter/daily-previous-day-sync',
    caller: 'worker X daily sync scheduler',
  },
  {
    method: 'POST',
    path: '/dashboard/intelligence/cycle',
    caller: 'worker decision-cycle scheduler',
  },
] as const

const API_MOUNT_PREFIX = '/api'

/** The API serves every route bare and under `/api`; both map to one path. */
export const toServicePath = (pathname: string) => {
  const trimmed = pathname.replace(/\/+$/, '') || '/'
  if (trimmed === API_MOUNT_PREFIX) {
    return '/'
  }
  return trimmed.startsWith(`${API_MOUNT_PREFIX}/`)
    ? trimmed.slice(API_MOUNT_PREFIX.length)
    : trimmed
}

export const isServiceTokenRoute = (method: string, pathname: string) => {
  const upperMethod = method.toUpperCase()
  const path = toServicePath(pathname)
  return SERVICE_TOKEN_ROUTES.some(route => route.method === upperMethod && route.path === path)
}

/** A valid private access token on one of SERVICE_TOKEN_ROUTES. */
export const hasServiceAccess = <TContext extends object>(context: TContext) => {
  if (!getInternalAuth(context).hasValidToken) {
    return false
  }
  const request = (context as { request?: Request }).request
  if (!request) {
    return false
  }
  return isServiceTokenRoute(request.method, new URL(request.url).pathname)
}
