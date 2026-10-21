import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { getGlobalStartContext } from '@tanstack/react-start'
import { ssrDehydrateOptions } from './features/ssr-dehydration'
import { createAppRouterContext } from './integrations/tanstack-query/root-provider'
import { routeTree } from './routeTree.gen'

/**
 * The request's CSP nonce (start.ts). Start builds the router inside the
 * request, after the middleware; the browser reads the nonce back from the
 * `csp-nonce` meta tag the router renders.
 */
const requestCspNonce = () => {
  if (typeof window !== 'undefined') return undefined
  try {
    const context = getGlobalStartContext() as { cspNonce?: unknown } | undefined
    return typeof context?.cspNonce === 'string' ? context.cspNonce : undefined
  } catch {
    return undefined
  }
}

export function getRouter() {
  const context = createAppRouterContext()
  const nonce = requestCspNonce()
  const router = createTanStackRouter({
    routeTree,

    context,

    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    ...(nonce ? { ssr: { nonce } } : {}),
  })

  setupRouterSsrQueryIntegration({
    router,
    queryClient: context.queryClient,
    dehydrateOptions: ssrDehydrateOptions,
  })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
