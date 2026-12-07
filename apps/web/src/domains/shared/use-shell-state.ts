import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { authMeQueryOptions } from '@/features/auth-query-options'
import { type AuthViewState, resolveAuthViewState } from '@/features/auth-view-state'
import {
  type DomainId,
  type RouteLayout,
  resolveRouteDomain,
  resolveRouteLayout,
} from '../registry'

/** Demo, admin or pending, from the shared `/auth/me` query (SSR prewarmed by the root loader). */
export const useAuthViewState = (): AuthViewState => {
  const authQuery = useQuery(authMeQueryOptions())
  return resolveAuthViewState({
    isPending: authQuery.isPending,
    ...(authQuery.data?.mode ? { mode: authQuery.data.mode } : {}),
  })
}

/**
 * Domain of the current route (`staticData.domain`), `null` on the hub and outside the shell.
 * The selector returns a primitive, so a navigation inside a domain does not re-render.
 */
export const useRouteDomain = (): DomainId | null =>
  useRouterState({ select: state => resolveRouteDomain(state.matches) })

export const useRouteLayout = (): RouteLayout =>
  useRouterState({ select: state => resolveRouteLayout(state.matches) })

/** Finance and Maison serve fixtures to visitors: they carry the persistent demo badge. */
export const isDemoBadgeDomain = (domain: DomainId | null): boolean =>
  domain === 'finance' || domain === 'home'
