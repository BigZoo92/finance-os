import { ApiRequestError } from '@/lib/api'

/*
 * The API retires the legacy recommendation channels (investment action plan, daily advisor
 * run, legacy decision journal writes): the decision system is the single source of current
 * recommendations, read at `/investissements`. Stored legacy data stays readable as history and
 * carries `DashboardSupersededMarker`. `LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED` on the API is the
 * rollback switch: the marker is then absent.
 */

export const SUPERSEDED_BY_DECISION_SYSTEM = 'SUPERSEDED_BY_DECISION_SYSTEM'

export const SUPERSEDED_HISTORY_LABEL = 'Historique (remplacé par le système de décision)'

/** A retired legacy write answers `410 SUPERSEDED_BY_DECISION_SYSTEM`: it is not a failure. */
export const isSupersededByDecisionSystem = (error: unknown) =>
  error instanceof ApiRequestError &&
  error.status === 410 &&
  error.code === SUPERSEDED_BY_DECISION_SYSTEM
