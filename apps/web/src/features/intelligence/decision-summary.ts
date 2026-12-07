import type {
  DecisionActionDto,
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'

/*
 * What other surfaces (cockpit, Advisor) show of the current decision. They read the same
 * stored decision episode as the decision page and never rank or recompute it.
 */

/** Holding, waiting and abstaining ask nothing of the owner. */
const NO_OWNER_ACTION = new Set<DecisionActionDto>(['HOLD', 'WAIT', 'ABSTAIN'])

/** Open recommendations of the decision that ask the owner to act, as recorded. */
export const openActionRecommendations = (
  view: InvestmentsDecisionView
): RecommendationViewDto[] =>
  view.status === 'ready'
    ? [...view.accounts.flatMap(account => account.recommendations), ...view.general].filter(
        recommendation =>
          recommendation.status === 'open' && !NO_OWNER_ACTION.has(recommendation.action)
      )
    : []

export const openActionsLabel = (count: number) =>
  count === 0 ? 'Aucune action à traiter' : `${count} action${count > 1 ? 's' : ''} à traiter`
