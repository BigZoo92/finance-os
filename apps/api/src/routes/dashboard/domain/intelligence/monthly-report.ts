import type { MonthlyReportDto } from '@finance-os/api-contract/intelligence'
import { isActionable, type StoredDecision } from './episode-record'

/**
 * Short monthly report (07 §6): the month's decision, what changed since the
 * previous one, and how the previous month's actions were followed. It reads
 * the stored episodes only; it never recomputes a recommendation.
 */

type EpisodeSummary = { id: string; decidedAt: Date; trigger: Record<string, unknown> }

/** The month's reference decision: its monthly cycle, else its latest decision. */
export const pickMonthEpisode = (episodes: readonly EpisodeSummary[], month: string) => {
  const inMonth = episodes
    .filter(episode => episode.decidedAt.toISOString().slice(0, 7) === month)
    .sort((left, right) => left.decidedAt.getTime() - right.decidedAt.getTime())
  return inMonth.find(episode => episode.trigger.cadence === 'monthly') ?? inMonth.at(-1) ?? null
}

export const previousMonthOf = (month: string) => {
  const date = new Date(`${month}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() - 1)
  return date.toISOString().slice(0, 7)
}

const FOLLOWED = new Set(['executed', 'modified'])

export const buildMonthlyReport = (input: {
  mode: 'demo' | 'admin'
  month: string
  current: StoredDecision | null
  previous: StoredDecision | null
}): MonthlyReportDto => {
  const notes = [
    'Aucun avantage prédictif démontré : le cœur suit la politique, la liquidité et la fiscalité.',
  ]
  const { current, previous } = input
  const previousMonth = previous
    ? (() => {
        const actionable = previous.recommendations.filter(isActionable)
        const latest = new Map<string, string>()
        for (const response of [...previous.responses].sort(
          (left, right) => left.recordedAt.getTime() - right.recordedAt.getTime()
        )) {
          latest.set(response.recommendationId, response.response)
        }
        const answers = actionable.map(rec => latest.get(rec.id) ?? null)
        const executed = answers.filter(answer => answer !== null && FOLLOWED.has(answer)).length
        const notFollowed = answers.filter(answer => answer === 'not_followed').length
        return {
          month: previous.episode.decidedAt.toISOString().slice(0, 7),
          actionable: actionable.length,
          executed,
          notFollowed,
          // Read but not settled (`acknowledged`) is still waiting for an answer,
          // so the three figures always add up to the actionable count.
          unanswered: actionable.length - executed - notFollowed,
        }
      })()
    : null
  if (!current) {
    return {
      mode: input.mode,
      month: input.month,
      status: 'no_episode',
      episodeId: null,
      decidedAt: null,
      headline: null,
      actions: [],
      withdrawn: [],
      capital: { financialWealthEur: null, changeSincePreviousEur: null, investableEur: null },
      dataQuality: { score: null, issues: [] },
      previousMonth,
      notes: ['Aucune décision enregistrée pour ce mois.', ...notes],
    }
  }
  const wealth = current.episode.decision.capital.financialWealthEur
  const previousWealth = previous?.episode.decision.capital.financialWealthEur ?? null
  return {
    mode: input.mode,
    month: input.month,
    status: 'ready',
    episodeId: current.episode.id,
    decidedAt: current.episode.decidedAt.toISOString(),
    headline: current.episode.decision.headline,
    actions: current.recommendations.filter(isActionable).map(rec => ({
      recommendationId: rec.id,
      action: rec.action,
      wrapper: rec.wrapper,
      summary: rec.summary,
      amountEur: rec.amountEur,
      notAfter: rec.timing.notAfter,
    })),
    withdrawn: current.episode.decision.withdrawn.map(item => ({
      recommendationId: item.recommendationId,
      summary: item.summary,
    })),
    capital: {
      financialWealthEur: wealth,
      changeSincePreviousEur:
        previousWealth === null ? null : Math.round((wealth - previousWealth) * 100) / 100,
      investableEur: current.episode.decision.capital.investableEur,
    },
    dataQuality: {
      score: current.episode.dataQuality.score,
      issues: current.episode.dataQuality.issues,
    },
    previousMonth,
    notes,
  }
}
