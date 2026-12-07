import { ApiRequestError } from '@/lib/api'
import type { RecoverStaleRunsResponse } from './api'
import type { RefreshRunExecutionResponse } from './types'

export type OpsFeedback = { label: string; tone: 'neutral' | 'positive' | 'attention' | 'negative' }

const describeOpsErrorReason = (error: unknown): { code: string; reason: string } => {
  if (!(error instanceof ApiRequestError)) {
    return { code: 'UNKNOWN_ERROR', reason: 'Erreur inattendue côté navigateur. Réessayez.' }
  }
  if (error.status === 'network_error') {
    return {
      code: 'NETWORK_ERROR',
      reason: 'Le serveur web est injoignable. Vérifiez qu’il tourne puis réessayez.',
    }
  }
  const code = error.code ?? `HTTP_${error.status}`
  switch (error.code) {
    case 'API_UNAVAILABLE':
      return {
        code,
        reason:
          'L’API interne ne répond pas. Vérifiez qu’elle tourne (API_INTERNAL_URL) puis réessayez.',
      }
    case 'DEMO_MODE_FORBIDDEN':
      return { code, reason: 'Session admin requise. Reconnectez-vous puis relancez.' }
    case 'DATABASE_ERROR':
      return {
        code,
        reason:
          'Une requête base de données a échoué. Consultez les logs API avec l’identifiant de requête.',
      }
    case 'INVALID_INPUT':
      return { code, reason: 'L’API a refusé les paramètres envoyés.' }
    case 'REFRESH_RUN_NOT_FOUND':
      return { code, reason: 'Exécution introuvable. Actualisez la page.' }
    case 'ROUTE_NOT_FOUND':
      return { code, reason: 'Route API introuvable : le web et l’API ne sont pas à jour.' }
  }
  if (error.status === 401 || error.status === 403) {
    return { code, reason: 'Session admin requise. Reconnectez-vous puis relancez.' }
  }
  if (typeof error.status === 'number' && error.status >= 500) {
    return {
      code,
      reason: 'Erreur interne de l’API. Consultez les logs API avec l’identifiant de requête.',
    }
  }
  return { code, reason: 'L’API a refusé la demande.' }
}

/**
 * An ops mutation failure in the owner's words: what failed, why, and the code
 * plus request id to find the API log line. Never the raw API message.
 */
export const getOpsMutationErrorMessage = (action: string, error: unknown) => {
  const { code, reason } = describeOpsErrorReason(error)
  const requestId = error instanceof ApiRequestError ? error.requestId : undefined
  return `${action} ${reason} (${code}${requestId ? `, requête ${requestId}` : ''})`
}

/** A finished global run is not always a success: failed and degraded jobs are named. */
export const getFullRefreshFeedback = (result: RefreshRunExecutionResponse): OpsFeedback => {
  if (result.status === 'failed') {
    const count = result.failedJobs.length
    return {
      label: `Lancement global terminé avec ${count} job${count > 1 ? 's' : ''} en échec : ${result.failedJobs.join(', ')}.`,
      tone: 'negative',
    }
  }
  if (result.status === 'partial') {
    return {
      label:
        'Lancement global terminé avec des jobs dégradés, ignorés ou désactivés. Consultez le détail par job.',
      tone: 'attention',
    }
  }
  return { label: 'L’ensemble des jobs a terminé son exécution.', tone: 'positive' }
}

export const isRefreshStatusActive = (status: string | null | undefined) =>
  status === 'queued' || status === 'running'

export const getRecoveryFeedbackMessage = (result: RecoverStaleRunsResponse) => {
  if (!result.ok) {
    return 'La récupération n’a pas abouti. Réessayez dans quelques instants.'
  }

  const recoveredCount = result.recoveredCount
  const skippedCount = result.skippedCount
  if (recoveredCount > 0 && skippedCount > 0) {
    return `${recoveredCount} exécution${recoveredCount > 1 ? 's' : ''} récupérée${recoveredCount > 1 ? 's' : ''}. ${skippedCount} autre${skippedCount > 1 ? 's' : ''} est restée inchangée.`
  }

  if (recoveredCount > 0) {
    return `${recoveredCount} exécution${recoveredCount > 1 ? 's ont' : ' a'} été récupérée${recoveredCount > 1 ? 's' : ''}.`
  }

  if (skippedCount > 0) {
    return `Aucune exécution n’a été modifiée. ${skippedCount} est restée active.`
  }

  return 'Aucune exécution bloquée à récupérer.'
}
