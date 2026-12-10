import type { AuthViewState } from '@/features/auth-view-state'
import type { DomainDefinition } from '../registry'

/**
 * What the current session sees in a domain (contract v1 §2): the owner sees private data,
 * a visitor sees fixtures (`demo`) or the public projection (`public`). Labels only, never an
 * access decision: the API derives the scope from the session.
 */
export const domainScopeLabel = (
  domain: Pick<DomainDefinition, 'visitorScope'>,
  authViewState: AuthViewState
): 'Privé' | 'Démo' | 'Public' => {
  if (authViewState === 'admin') return 'Privé'
  return domain.visitorScope === 'demo' ? 'Démo' : 'Public'
}

/**
 * Navbar session marker outside the Finance and Maison demo badge: the owner sees `ADMIN`, a
 * visitor sees the domain's visitor scope (`PUBLIC` on RIFT//OS and CHESS LAB, the same word as
 * the hub cards) and `VISITEUR` on the hub, which mixes demo and public domains.
 */
export const shellModeLabel = (
  domain: Pick<DomainDefinition, 'visitorScope'> | null,
  authViewState: AuthViewState
): 'ADMIN' | 'DÉMO' | 'PUBLIC' | 'VISITEUR' => {
  if (authViewState === 'admin') return 'ADMIN'
  if (!domain) return 'VISITEUR'
  return domainScopeLabel(domain, authViewState) === 'Public' ? 'PUBLIC' : 'DÉMO'
}
