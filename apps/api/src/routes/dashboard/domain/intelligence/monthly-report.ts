import type {
  AlphaStatusDto,
  ForecastSkillStatusDto,
  MonthlyReportDto,
  ShadowScoreboardDto,
} from '@finance-os/api-contract/intelligence'
import { isActionable, type StoredDecision } from './episode-record'
import { instrumentNamesOf, readableMetaIssues } from './view-meta'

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

export const nextMonthOf = (month: string) => {
  const date = new Date(`${month}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + 1)
  return date.toISOString().slice(0, 7)
}

const FOLLOWED = new Set(['executed', 'modified'])
const SETTLED = new Set(['executed', 'modified', 'not_followed'])

/** What the registries say about the alpha engine, besides the episodes. */
export type MonthlyReportContext = {
  /** Net alpha: strategy gate only. */
  alphaStatus: AlphaStatusDto
  /** Better forecasts than the reference: forecast gate. */
  forecastStatus: ForecastSkillStatusDto
  calibration: MonthlyReportDto['calibration']
  /** The shadow scoreboard with the most scored alternatives, null before any horizon passed. */
  scoreboard: ShadowScoreboardDto | null
  gatesCollecting: number
}

const NO_CONTEXT: MonthlyReportContext = {
  alphaStatus: 'NO_ALPHA_DEMONSTRATED',
  forecastStatus: 'NO_FORECAST_IMPROVEMENT',
  calibration: {
    status: 'no_resolutions',
    modelId: null,
    horizon: null,
    resolved: 0,
    effectiveResolutions: 0,
    coverage90: null,
    meanBrierPositive: null,
    pitUniformityPValue: null,
  },
  scoreboard: null,
  gatesCollecting: 0,
}

const latestResponses = (stored: StoredDecision) => {
  const latest = new Map<string, string>()
  for (const response of [...stored.responses].sort(
    (left, right) => left.recordedAt.getTime() - right.recordedAt.getTime()
  )) {
    latest.set(response.recommendationId, response.response)
  }
  return latest
}

const marketIssuesOf = (stored: StoredDecision) => {
  const meta = stored.episode.decision.meta
  if (!meta) return []
  const names = instrumentNamesOf(stored)
  return readableMetaIssues(meta.issues, id => names.get(id) ?? null)
}

/** Alpha status, signal contribution and next month's plan of a month's decision. */
const alphaLines = (input: {
  month: string
  current: StoredDecision | null
  context: MonthlyReportContext
}): Pick<MonthlyReportDto, 'alpha' | 'calibration' | 'signals' | 'nextMonth'> => {
  const { current, context } = input
  const meta = current?.episode.decision.meta
  const next = nextMonthOf(input.month)
  const latest = current ? latestResponses(current) : new Map<string, string>()
  const carryOver = (current?.recommendations ?? [])
    .filter(isActionable)
    .filter(rec => !SETTLED.has(latest.get(rec.id) ?? ''))
    .filter(rec => rec.timing.notAfter === null || rec.timing.notAfter.slice(0, 7) >= next)
    .map(rec => ({
      recommendationId: rec.id,
      action: rec.action,
      summary: rec.summary,
      notAfter: rec.timing.notAfter,
    }))
  const reviews = (current?.recommendations ?? [])
    .filter(isActionable)
    .map(rec => rec.reviewAt)
    .filter(date => date.slice(0, 7) >= next)
    .sort()
  return {
    alpha: {
      status: context.alphaStatus,
      forecastStatus: context.forecastStatus,
      level: meta?.evidence.level ?? 'NONE',
      alphaTiltApplied: meta?.evidence.alphaTiltApplied ?? false,
      statement:
        meta?.evidence.statement ??
        (current
          ? 'Le cœur a décidé seul ce mois-ci : aucune prévision de marché n’a été comparée.'
          : 'Aucune décision enregistrée pour ce mois.'),
    },
    calibration: context.calibration,
    signals: {
      compared: meta
        ? meta.candidates.filter(candidate => candidate.kind !== 'DO_NOTHING').length
        : 0,
      shadowDecisions: meta?.shadow.length ?? 0,
      alphaTiltApplied: meta?.evidence.alphaTiltApplied ?? false,
      scoreboard: context.scoreboard
        ? {
            horizon: context.scoreboard.horizon,
            scored: context.scoreboard.scored,
            selectionConfirmed: context.scoreboard.selectionConfirmed,
            shadowBetter: context.scoreboard.shadowBetter,
            ties: context.scoreboard.ties,
            signTestPValue: context.scoreboard.signTestPValue,
          }
        : null,
    },
    nextMonth: {
      month: next,
      reviewAt: current ? (reviews[0] ?? `${next}-01`) : null,
      carryOver,
      gatesCollecting: context.gatesCollecting,
    },
  }
}

export const buildMonthlyReport = (input: {
  mode: 'demo' | 'admin'
  month: string
  current: StoredDecision | null
  previous: StoredDecision | null
  /** Registry figures (alpha status, calibration, shadow scores); absent = none known. */
  context?: MonthlyReportContext
}): MonthlyReportDto => {
  const lines = alphaLines({
    month: input.month,
    current: input.current,
    context: input.context ?? NO_CONTEXT,
  })
  const notes = [
    'Aucun alpha net démontré : le cœur suit la politique, la liquidité et la fiscalité.',
  ]
  const { current, previous } = input
  const previousMonth = previous
    ? (() => {
        const actionable = previous.recommendations.filter(isActionable)
        const latest = latestResponses(previous)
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
      dataQuality: { score: null, issues: [], marketIssues: [] },
      previousMonth,
      ...lines,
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
      marketIssues: marketIssuesOf(current),
    },
    previousMonth,
    ...lines,
    notes,
  }
}
