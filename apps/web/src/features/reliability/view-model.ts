import type { ReliabilityProviderState, ReliabilityResponse } from './types'

export type ReliabilityTone = 'positive' | 'attention' | 'negative' | 'progress' | 'neutral'

const STATE: Record<ReliabilityProviderState, { label: string; tone: ReliabilityTone }> = {
  healthy: { label: 'Opérationnel', tone: 'positive' },
  delayed: { label: 'En retard', tone: 'attention' },
  degraded: { label: 'Dégradé', tone: 'attention' },
  unavailable: { label: 'Indisponible', tone: 'negative' },
  auth_required: { label: 'Action requise', tone: 'attention' },
  disabled: { label: 'Désactivé', tone: 'neutral' },
  broken: { label: 'En panne', tone: 'negative' },
  unknown: { label: 'Aucune donnée', tone: 'neutral' },
}

const CATEGORY: Record<string, string> = {
  provider_downtime: 'Fournisseur indisponible',
  rate_limit: 'Limite de débit',
  network: 'Erreur réseau',
  auth_expired: 'Authentification expirée',
  revoked_consent: 'Consentement révoqué',
  delayed_data: 'Données en retard',
  invalid_config: 'Configuration invalide',
  schema_change: 'Schéma modifié',
  parsing_bug: 'Erreur de lecture',
  mapping_bug: 'Erreur de correspondance',
  application_regression: 'Régression applicative',
}

const REPAIR: Record<string, string> = {
  running: 'En cours',
  awaiting_ci: 'En attente de la CI',
  task_ready: 'Tâche prête',
  blocked: 'Bloquée par la politique',
  ci_failed: 'CI en échec',
  ready_for_review: 'Prête à relire',
  merge_eligible: 'Fusion possible',
  merged: 'Fusionnée',
  deploy_failed: 'Déploiement en échec',
  stopped: 'Arrêtée',
  failed: 'Échec',
}

export const providerStateView = (state: ReliabilityProviderState) => STATE[state] ?? STATE.unknown

export const categoryLabel = (category: string | null) =>
  category === null ? null : (CATEGORY[category] ?? 'Autre erreur')

export const repairStatusLabel = (status: string) => REPAIR[status] ?? status

/** "il y a 5 min", "il y a 3 h", "il y a 2 j", or null when never succeeded. */
export const formatAge = (minutes: number | null) => {
  if (minutes === null) return null
  if (minutes < 60) return `il y a ${minutes} min`
  if (minutes < 48 * 60) return `il y a ${Math.floor(minutes / 60)} h`
  return `il y a ${Math.floor(minutes / 1440)} j`
}

export const createReliabilityViewModel = (data: ReliabilityResponse | undefined) => {
  if (!data) return null
  const attention = data.providers.filter(
    p => !['healthy', 'disabled', 'unknown'].includes(p.state)
  )
  const activeIncidents = data.incidents.filter(incident => incident.status !== 'recovered')
  return {
    isDemo: data.mode === 'demo',
    summary:
      attention.length === 0
        ? 'Toutes les intégrations répondent.'
        : `${attention.length} intégration${attention.length > 1 ? 's' : ''} à surveiller.`,
    discordLabel: data.discordMode === 'live' ? 'Discord actif' : 'Discord en simulation',
    repairLabel: data.repair.enabled
      ? `Réparation mode ${data.repair.mode}`
      : 'Réparation désactivée',
    autoMergeLabel: data.repair.autoMerge ? 'Fusion automatique autorisée' : 'Fusion manuelle',
    killSwitchActive: data.killSwitches.global,
    stoppedScopes: data.killSwitches.scopes.map(entry => entry.scope),
    providers: data.providers.map(provider => ({
      ...provider,
      view: providerStateView(provider.state),
      age: formatAge(provider.freshnessMinutes),
      error: categoryLabel(provider.lastErrorClass),
      stopped: data.killSwitches.scopes.some(entry => entry.scope === provider.provider),
    })),
    activeIncidents,
    repairs: data.repairs,
    notices: data.notices,
  }
}
