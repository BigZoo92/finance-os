/**
 * Server-only: forwards browser `/api/*` requests to the internal API.
 *
 * The upstream base URL is read from the process environment at request time,
 * so the same web build serves every environment (no API URL is baked into the
 * bundle). Imported only by the `/api/$` server route.
 */

import { resolveRequestId } from './request-id'

const DEFAULT_INTERNAL_API_URL = 'http://127.0.0.1:3001'

/** Headers that describe the hop, not the message; never forwarded in either direction. */
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
])

/**
 * Server-to-server credentials the API accepts (`apps/api/src/auth/guard.ts`).
 * Browsers authenticate with the session cookie only, so these never cross the
 * public edge: the private token cannot be presented or guessed from outside.
 */
const SERVER_CREDENTIAL_HEADERS = new Set([
  'authorization',
  'x-internal-token',
  'x-finance-os-access-token',
  'x-finance-os-debug-token',
])

/**
 * Client-address headers a visitor can write. The API keys the login rate
 * limit on `x-forwarded-for`, so the proxy never relays the visitor's own
 * value: it sends the address it resolved itself (`resolveClientAddress`).
 */
const CLIENT_ADDRESS_HEADERS = new Set(['x-forwarded-for', 'x-real-ip', 'forwarded'])

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/
const IP_ADDRESS = /^[0-9a-fA-F:.]{2,45}$/

/**
 * Loopback, RFC 1918, link-local, shared (CGNAT) and IPv6 unique-local or
 * link-local addresses: where an edge proxy of this deployment (Traefik,
 * Caddy) reaches `web` from.
 */
export const isPrivateNetworkAddress = (address: string) => {
  const value = address
    .trim()
    .toLowerCase()
    .replace(/^::ffff:/, '')
  const v4 = IPV4.exec(value)
  if (v4) {
    const first = Number(v4[1])
    const second = Number(v4[2])
    return (
      first === 10 ||
      first === 127 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (first === 169 && second === 254) ||
      (first === 100 && second >= 64 && second <= 127)
    )
  }
  return value === '::1' || /^f[cd][0-9a-f]{2}:/.test(value) || /^fe[89ab][0-9a-f]:/.test(value)
}

/**
 * The visitor's address as the API should see it. A public peer is the
 * visitor itself, whatever `x-forwarded-for` it sent. A private-network peer
 * is the edge proxy, which replaces a forwarded chain it does not trust or
 * appends the address it saw: the visitor is the last entry. Without a known
 * peer nothing is sent (one shared rate-limit bucket that forging cannot split).
 */
export const resolveClientAddress = ({
  peerAddress,
  forwardedFor,
}: {
  peerAddress: string | undefined
  forwardedFor: string | null
}): string | null => {
  const peer = peerAddress?.trim()
  if (!peer || !IP_ADDRESS.test(peer)) return null
  if (!isPrivateNetworkAddress(peer)) return peer
  const last = forwardedFor
    ?.split(',')
    .map(entry => entry.trim())
    .filter(Boolean)
    .at(-1)
  return last && IP_ADDRESS.test(last) ? last : peer
}

/**
 * The runtime decompresses upstream bodies, so the encoding and length of the
 * original payload no longer describe what the browser receives.
 */
const UPSTREAM_ONLY_RESPONSE_HEADERS = new Set(['content-encoding', 'content-length'])

const METHODS_WITHOUT_BODY = new Set(['GET', 'HEAD'])

export type ProxyFetch = (input: string, init: RequestInit) => Promise<Response>

export const resolveInternalApiBaseUrl = (
  env: Record<string, string | undefined> = process.env
): string => {
  const configured = env.API_INTERNAL_URL?.trim()
  return (configured && configured.length > 0 ? configured : DEFAULT_INTERNAL_API_URL).replace(
    /\/+$/,
    ''
  )
}

export const buildUpstreamUrl = ({
  baseUrl,
  splat,
  search,
}: {
  baseUrl: string
  splat: string | undefined
  search: string
}): string => {
  const path = (splat ?? '').replace(/^\/+/, '')
  return `${baseUrl}/${path}${search}`
}

export const buildUpstreamHeaders = (
  incoming: Headers,
  { clientAddress = null }: { clientAddress?: string | null } = {}
): Headers => {
  const headers = new Headers()
  incoming.forEach((value, name) => {
    const lowered = name.toLowerCase()
    if (
      !HOP_BY_HOP_HEADERS.has(lowered) &&
      !SERVER_CREDENTIAL_HEADERS.has(lowered) &&
      !CLIENT_ADDRESS_HEADERS.has(lowered)
    ) {
      headers.set(name, value)
    }
  })
  if (clientAddress) {
    headers.set('x-forwarded-for', clientAddress)
  }
  return headers
}

export const buildDownstreamHeaders = (upstream: Headers, requestId: string): Headers => {
  const headers = new Headers()
  upstream.forEach((value, name) => {
    const lowered = name.toLowerCase()
    if (
      lowered === 'set-cookie' ||
      HOP_BY_HOP_HEADERS.has(lowered) ||
      UPSTREAM_ONLY_RESPONSE_HEADERS.has(lowered)
    ) {
      return
    }
    headers.set(name, value)
  })
  // Set-Cookie must be appended one header per cookie; Headers.forEach folds them.
  for (const cookie of upstream.getSetCookie()) {
    headers.append('set-cookie', cookie)
  }
  if (!headers.has('x-request-id')) {
    headers.set('x-request-id', requestId)
  }
  return headers
}

const unavailableResponse = (requestId: string) =>
  Response.json(
    {
      ok: false,
      code: 'API_UNAVAILABLE',
      message: 'Internal API unavailable',
      requestId,
    },
    {
      status: 502,
      headers: { 'cache-control': 'no-store', 'x-request-id': requestId },
    }
  )

/**
 * The TCP peer of the request: the Node runtime (srvx, under Nitro) exposes it
 * as `request.ip`; never read from a header.
 */
export const readPeerAddress = (request: Request): string | undefined => {
  const ip = (request as Request & { ip?: unknown }).ip
  return typeof ip === 'string' && ip.length > 0 ? ip : undefined
}

export const proxyApiRequest = async ({
  request,
  splat,
  requestId = resolveRequestId(request),
  peerAddress = readPeerAddress(request),
  baseUrl = resolveInternalApiBaseUrl(),
  fetchImpl = fetch,
}: {
  request: Request
  splat: string | undefined
  /**
   * The id the request middleware already chose (start.ts): the API logs and the
   * response header then carry the same id, also when the browser sent none.
   */
  requestId?: string
  /** The TCP peer of this request (the visitor, or the edge proxy in front of `web`). */
  peerAddress?: string | undefined
  baseUrl?: string
  fetchImpl?: ProxyFetch
}): Promise<Response> => {
  const url = buildUpstreamUrl({ baseUrl, splat, search: new URL(request.url).search })
  const headers = buildUpstreamHeaders(request.headers, {
    clientAddress: resolveClientAddress({
      peerAddress,
      forwardedFor: request.headers.get('x-forwarded-for'),
    }),
  })
  headers.set('x-request-id', requestId)

  const init: RequestInit & { duplex?: 'half' } = {
    method: request.method,
    headers,
    redirect: 'manual',
    ...(METHODS_WITHOUT_BODY.has(request.method) || request.body === null
      ? {}
      : { body: request.body, duplex: 'half' }),
  }

  let upstream: Response
  try {
    upstream = await fetchImpl(url, init)
  } catch {
    return unavailableResponse(requestId)
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: buildDownstreamHeaders(upstream.headers, requestId),
  })
}
