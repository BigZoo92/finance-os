import { createMiddleware, createStart } from '@tanstack/react-start'
import { createCspNonce } from '@/lib/security-headers'
import { logSsrError } from '@/lib/ssr-logger'
import { finalizeWebResponse } from '@/lib/ssr-response'

const resolveRequestId = (request: Request) => {
  const provided = request.headers.get('x-request-id')?.trim()
  if (provided && provided.length > 0) {
    return provided
  }

  return crypto.randomUUID()
}

// SSR API calls act with the visitor's own credentials (the forwarded session
// cookie) and never with the server's private access token: a token on these
// calls made token-elevated API reads return admin data to anonymous visitors.

// Requests slower than this are logged as structured warnings (never with
// payloads); the `server-timing` header carries the measured duration.
const slowRequestThresholdMs = () => {
  const configured = Number(process.env.WEB_SLOW_REQUEST_MS)
  return Number.isFinite(configured) && configured > 0 ? configured : 2_000
}

export const requestAuthContextMiddleware = createMiddleware({ type: 'request' }).server(
  async ({ request, next }) => {
    const startedAt = performance.now()
    const requestUrl = new URL(request.url)
    const requestPath = `${requestUrl.pathname}${requestUrl.search}`
    const requestId = resolveRequestId(request)
    // One nonce per response: the router puts it on every script it renders
    // (router.tsx), the content security policy allows only those scripts.
    const cspNonce = createCspNonce()

    try {
      // `next()` resolves to the middleware context ({ request, pathname,
      // context, response }), not to a Response: the headers go on
      // `result.response`.
      const result = await next({
        context: {
          requestOrigin: requestUrl.origin,
          requestPath,
          requestCookieHeader: request.headers.get('cookie'),
          requestId,
          cspNonce,
        },
      })

      const response = result.response
      if (!(response instanceof Response)) {
        return result
      }

      const durationMs = Math.round(performance.now() - startedAt)
      const finalized = finalizeWebResponse(response, {
        request,
        requestId,
        path: requestUrl.pathname,
        durationMs,
        nodeEnv: process.env.NODE_ENV,
        cspNonce,
      })

      if (durationMs >= slowRequestThresholdMs()) {
        console.warn('[web:ssr] slow request', {
          method: request.method,
          route: requestUrl.pathname,
          status: finalized.status,
          durationMs,
          requestId,
        })
      }

      // A copied response (immutable headers, such as a redirect) replaces the
      // original one; otherwise the context keeps its response.
      return finalized === response ? result : finalized
    } catch (error) {
      logSsrError({
        source: 'request',
        method: request.method,
        route: requestPath,
        error,
      })
      throw error
    }
  }
)

export const startInstance = createStart(() => ({
  requestMiddleware: [requestAuthContextMiddleware],
}))
