/**
 * Reliability notices for Discord (pure): event kinds, short actionable text,
 * idempotency keys and a redaction safety net.
 *
 * Text is built only from enums, provider ids, numeric ids and a short
 * fingerprint, then passed through `redactNoticeText`, which strips anything
 * that could still be sensitive (URLs including webhook URLs, e-mails, long
 * digit runs such as a PRM or an account number, long tokens, amounts, IBANs).
 * Delivery reuses the existing `#finance-system` webhook through the
 * notification outbox relay (rate limits, bounded retry, privacy guard).
 */
import type { IncidentCategory } from '@finance-os/provider-runtime/run-report'
import type { IncidentSeverity } from '../incidents'

export const RELIABILITY_NOTICE_KINDS = [
  'incident_opened',
  'incident_escalated',
  'incident_recovered',
  'owner_action_required',
  'repair_attempt',
  'task_created',
  'pr_prepared',
  'ci_failed',
  'merged',
  'deploy_validation_failed',
  'rollback',
] as const

export type ReliabilityNoticeKind = (typeof RELIABILITY_NOTICE_KINDS)[number]

export type ReliabilityNotice =
  | {
      readonly kind:
        | 'incident_opened'
        | 'incident_escalated'
        | 'incident_recovered'
        | 'owner_action_required'
      readonly provider: string
      readonly category: IncidentCategory
      readonly severity: IncidentSeverity
      readonly incidentId: number
      readonly fingerprint: string
    }
  | {
      readonly kind:
        | 'repair_attempt'
        | 'task_created'
        | 'pr_prepared'
        | 'ci_failed'
        | 'merged'
        | 'deploy_validation_failed'
        | 'rollback'
        | 'owner_action_required'
      readonly provider: string
      readonly fingerprint: string
      readonly attemptId: number
      readonly mode: 'A' | 'B' | 'C'
    }

const CATEGORY_LABEL: Readonly<Record<IncidentCategory, string>> = {
  provider_downtime: 'fournisseur indisponible',
  rate_limit: 'limite de débit',
  network: 'erreur réseau',
  auth_expired: 'authentification expirée',
  revoked_consent: 'consentement révoqué',
  delayed_data: 'données en retard',
  invalid_config: 'configuration invalide',
  schema_change: 'schéma modifié',
  parsing_bug: 'erreur de lecture',
  mapping_bug: 'erreur de correspondance',
  application_regression: 'régression applicative',
}

const shortFp = (fingerprint: string) => fingerprint.slice(0, 8)

export const noticeIdempotencyKey = (notice: ReliabilityNotice) =>
  'incidentId' in notice
    ? `reliability:${notice.kind}:incident:${notice.incidentId}`
    : `reliability:${notice.kind}:attempt:${notice.attemptId}`

/** Discord carries P1 notices only (counts and ids, no percentage, no amount). */
export const noticePrivacyLevel = 'P1' as const

export const formatNotice = (notice: ReliabilityNotice): string => {
  const head = `[FIABILITÉ] ${notice.provider}`
  if ('incidentId' in notice) {
    const what = CATEGORY_LABEL[notice.category]
    const ref = `incident ${notice.incidentId} (empreinte ${shortFp(notice.fingerprint)})`
    switch (notice.kind) {
      case 'incident_opened':
        return `${head} ${notice.severity} ${what}. ${ref} ouvert. Suivi sur la page Santé.`
      case 'incident_escalated':
        return `${head} ${notice.severity} ${what}. ${ref} escaladé, toujours actif. Vérifier la page Santé.`
      case 'incident_recovered':
        return `${head} rétabli. ${ref} clos.`
      case 'owner_action_required':
        return `${head} action requise: ${what}. ${ref}. Reconnecter ou corriger la configuration.`
    }
  }
  const ref = `tentative ${notice.attemptId} mode ${notice.mode} (empreinte ${shortFp(notice.fingerprint)})`
  switch (notice.kind) {
    case 'repair_attempt':
      return `${head} réparation lancée, ${ref}.`
    case 'task_created':
      return `${head} tâche de réparation prête, ${ref}. À relire puis transmettre à Codex.`
    case 'pr_prepared':
      return `${head} corps de PR préparé, ${ref}. Aucune PR créée automatiquement.`
    case 'ci_failed':
      return `${head} CI en échec, ${ref}. Réparation bloquée.`
    case 'merged':
      return `${head} correctif fusionné, ${ref}. Validation du déploiement à suivre.`
    case 'deploy_validation_failed':
      return `${head} validation du déploiement en échec, ${ref}. Plan de retour arrière prêt.`
    case 'rollback':
      return `${head} retour arrière demandé, ${ref}.`
    case 'owner_action_required':
      return `${head} action requise: correctif refusé par la politique de risque, ${ref}. Relecture manuelle.`
  }
}

const REDACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/https?:\/\/\S+/gi, '[url]'],
  [/discord(?:app)?\.com\/api\/webhooks\/\S+/gi, '[url]'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]'],
  [/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}\s?[A-Z0-9]{1,4}\b/g, '[iban]'],
  [/(?:[€$£]\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:€|EUR|USD|\$|£|kWh|Wh))/gi, '[montant]'],
  [/\b\d{6,}\b/g, '[n]'],
  [/\b[A-Za-z0-9_-]{24,}\b/g, '[jeton]'],
]

/** Safety net applied to every notice text before it is stored or sent. */
export const redactNoticeText = (text: string, maxLength = 300) => {
  // oxlint-disable-next-line no-control-regex -- stripping control characters is the purpose
  let out = text.replace(/[\u0000-\u001f\u007f]/g, ' ')
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement)
  }
  return out.length > maxLength ? `${out.slice(0, maxLength - 1)}…` : out
}
