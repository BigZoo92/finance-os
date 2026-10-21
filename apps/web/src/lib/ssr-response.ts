import { applyWebSecurityHeaders } from './security-headers'

const NO_STORE_PATH_PREFIXES = [
  '/login',
  '/powens/callback',
  '/api/auth',
  '/api/integrations/powens',
]
const NO_STORE_EXACT_PATHS = new Set(['/'])

/**
 * Private finance pages and API payloads must never be stored by a browser or
 * a shared cache. HTML is always per-session; proxied API responses keep an
 * explicit upstream policy and default to `no-store`; static assets keep theirs.
 */
export const shouldSetNoStore = ({ path, response }: { path: string; response: Response }) => {
  if (NO_STORE_EXACT_PATHS.has(path)) {
    return true
  }

  if (NO_STORE_PATH_PREFIXES.some(prefix => path.startsWith(prefix))) {
    return true
  }

  if (path.startsWith('/api/') && !response.headers.has('cache-control')) {
    return true
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  return contentType.includes('text/html')
}

const appendVaryCookie = (headers: Headers) => {
  const current = headers.get('vary')
  if (!current) {
    headers.set('vary', 'Cookie')
    return
  }
  const values = current.split(',').map(value => value.trim().toLowerCase())
  if (!values.includes('cookie') && !values.includes('*')) {
    headers.set('vary', `${current}, Cookie`)
  }
}

export type FinalizeWebResponseOptions = {
  request: Request
  requestId: string
  path: string
  durationMs: number
  nodeEnv: string | undefined
  /** Nonce the page's scripts were rendered with (strict CSP in production). */
  cspNonce?: string
}

const applyResponseHeaders = (response: Response, options: FinalizeWebResponseOptions) => {
  response.headers.set('x-request-id', options.requestId)
  applyWebSecurityHeaders(response, {
    request: options.request,
    nodeEnv: options.nodeEnv,
    ...(options.cspNonce ? { cspNonce: options.cspNonce } : {}),
  })

  if (shouldSetNoStore({ path: options.path, response })) {
    response.headers.set('cache-control', 'no-store')
    response.headers.set('pragma', 'no-cache')
    appendVaryCookie(response.headers)
  }

  response.headers.set('server-timing', `app;dur=${options.durationMs}`)
}

/**
 * Applies the request id, the baseline security headers, the cache policy and
 * the timing header. Responses whose headers are immutable (for example
 * `Response.redirect`) are copied first, so the caller must use the returned
 * response.
 */
export const finalizeWebResponse = (
  response: Response,
  options: FinalizeWebResponseOptions
): Response => {
  try {
    applyResponseHeaders(response, options)
    return response
  } catch (error) {
    if (!(error instanceof TypeError)) {
      throw error
    }
    const copy = new Response(response.body, response)
    applyResponseHeaders(copy, options)
    return copy
  }
}
