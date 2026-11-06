/**
 * Baseline security headers for every web response (HTML, assets served by
 * the SSR server, and the `/api` proxy when the API did not already set them).
 *
 * The web app is the only public surface, so it carries the same policy as
 * the API: no framing, no MIME sniffing, no referrer leakage, no indexing of
 * a private finance cockpit, and HSTS once the request is known to be HTTPS.
 * `form-action 'self'` keeps the login form working; `frame-ancestors 'none'`
 * and `base-uri 'none'` close the injection vectors that need no nonce.
 *
 * In production, a response rendered by the request middleware carries the
 * strict policy of `buildContentSecurityPolicy`: every script must hold the
 * per-response nonce (TanStack Start puts it on its hydration, module and
 * head scripts through the router's `ssr.nonce`, `__root.tsx` on its two
 * inline scripts) or be loaded by such a script (`'strict-dynamic'`).
 */
export const WEB_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()',
  'x-frame-options': 'DENY',
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'content-security-policy': "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
}

export const HSTS_HEADER_VALUE = 'max-age=31536000; includeSubDomains'

/**
 * Static files are served by Nitro before the request middleware runs, so they
 * get the baseline headers from route rules (vite.config.ts): the hashed
 * build output under `/assets/` and the files of `public/`. HTML never matches
 * these paths, so its strict nonce policy and HSTS stay with the middleware.
 */
export const STATIC_FILE_PATHS = [
  '/assets/**',
  '/favicon.ico',
  '/logo192.png',
  '/logo512.png',
  '/manifest.json',
  '/robots.txt',
] as const

export const staticFileRouteRules = () =>
  Object.fromEntries(
    STATIC_FILE_PATHS.map(path => [path, { headers: { ...WEB_SECURITY_HEADERS } }])
  ) as Record<(typeof STATIC_FILE_PATHS)[number], { headers: Record<string, string> }>

/** A fresh nonce for one response: 128 random bits, base64. */
export const createCspNonce = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...bytes))
}

/**
 * The strict policy of an HTML response.
 * - Scripts: the nonce and what nonce-bearing scripts load (code-split
 *   chunks); no host allowlist, no inline handler, no eval.
 * - Styles: the Panda stylesheet and Start's nonce-bearing tags; `style`
 *   attributes stay allowed because React and Motion render them (they can
 *   restyle, never run code).
 * - Images: the app, data/blob URLs, and https avatars of social sources.
 * - Fonts are bundled (Geist via Fontsource); requests stay same-origin
 *   (`/api` proxy); no plugin, frame or base-URL injection.
 */
export const buildContentSecurityPolicy = ({ nonce, secure }: { nonce: string; secure: boolean }) =>
  [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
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
    ...(secure ? ['upgrade-insecure-requests'] : []),
  ].join('; ')

export const isSecureRequest = (request: Request) => {
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  if (forwardedProto) {
    return forwardedProto.toLowerCase() === 'https'
  }
  return new URL(request.url).protocol === 'https:'
}

/**
 * Sets the baseline headers on a response without overriding a header the
 * upstream (the API through the proxy) already decided on. With a nonce in
 * production, the content security policy is the strict one.
 */
export const applyWebSecurityHeaders = (
  response: Response,
  {
    request,
    nodeEnv,
    cspNonce,
  }: { request: Request; nodeEnv: string | undefined; cspNonce?: string }
) => {
  const production = nodeEnv === 'production'
  const secure = isSecureRequest(request)
  for (const [name, value] of Object.entries(WEB_SECURITY_HEADERS)) {
    if (!response.headers.has(name)) {
      response.headers.set(
        name,
        name === 'content-security-policy' && production && cspNonce
          ? buildContentSecurityPolicy({ nonce: cspNonce, secure })
          : value
      )
    }
  }
  if (production && secure) {
    if (!response.headers.has('strict-transport-security')) {
      response.headers.set('strict-transport-security', HSTS_HEADER_VALUE)
    }
  }
  return response
}
