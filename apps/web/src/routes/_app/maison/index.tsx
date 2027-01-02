import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { documentTitle } from '@/components/brand/brand'
import { MaisonPage } from '@/domains/home/components/maison-page'
import { homeOverviewQueryOptions, homeTariffsQueryOptions } from '@/domains/home/query-options'
import { DOMAINS } from '@/domains/registry'
import { authMeQueryOptions } from '@/features/auth-query-options'
import type { AuthMode } from '@/features/auth-types'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/maison/')({
  staticData: { domain: 'home' },
  head: () => ({ meta: [{ title: documentTitle(DOMAINS.home.label) }] }),
  loader: async ({ context }) => {
    const auth = await context.queryClient.fetchQuery(authMeQueryOptions())
    const mode: AuthMode | undefined =
      auth.mode === 'admin' ? 'admin' : auth.mode === 'demo' ? 'demo' : undefined
    if (!mode) return
    // Fail soft: an unavailable overview renders its own state, never a route error.
    await Promise.all([
      prefetchPanelQuery(context.queryClient, homeOverviewQueryOptions({ mode })),
      prefetchPanelQuery(context.queryClient, homeTariffsQueryOptions({ mode })),
    ])
  },
  component: MaisonRoute,
})

function MaisonRoute() {
  const authQuery = useQuery(authMeQueryOptions())
  const mode: AuthMode | undefined =
    authQuery.data?.mode === 'admin'
      ? 'admin'
      : authQuery.data?.mode === 'demo'
        ? 'demo'
        : undefined
  return <MaisonPage mode={mode} />
}
