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
