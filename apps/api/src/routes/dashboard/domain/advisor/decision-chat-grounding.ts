import type { ChatGroundedAnswer } from '@finance-os/ai'
import type {
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'

/**
 * Grounds the advisor chat on the latest stored decision episode (the same
 * episode every other surface reads). The language model only restates and
 * explains it: every figure it writes must already be in the episode, its
 * citations are rebuilt from the episode, and an answer that fails the checks
 * is replaced by the deterministic answer.
 */

/** Recommendations of a decision view, most urgent first. */
export const decisionRecommendations = (view: InvestmentsDecisionView): RecommendationViewDto[] =>
  [...view.accounts.flatMap(account => account.recommendations), ...view.general].sort(
    (left, right) => left.priority - right.priority || left.id.localeCompare(right.id)
  )

/**
 * The minimum the model needs: no account names or ids, no provider payload,
 * only what the engine recorded and its deterministic French texts.
 */
export const toDecisionChatContext = (view: InvestmentsDecisionView) => ({
  status: view.status,
  episode: view.episode
    ? { id: view.episode.id, decidedAt: view.episode.decidedAt, asOf: view.episode.asOf }
    : null,
  nextReview: view.nextReview,
  headline: view.headline,
  capital: view.capital,
  recommendations: decisionRecommendations(view).map(recommendation => ({
    id: recommendation.id,
    action: recommendation.action,
    wrapper: recommendation.wrapper,
    status: recommendation.status,
    amountEur: recommendation.amountEur,
    notAfter: recommendation.timing.notAfter,
    summary: recommendation.summary,
    why: recommendation.why,
  })),
  withdrawn: view.withdrawn.map(item => ({
    recommendationId: item.recommendationId,
    action: item.action,
    summary: item.summary,
    reason: item.reason,
  })),
  dataQualityIssues: view.dataQuality.issues,
})

export type DecisionChatContext = ReturnType<typeof toDecisionChatContext>

type Figure = { value: number; decimals: number }

// A figure is a run of digits, optionally grouped by thousands (any space
// separator, including the no-break spaces of French formatting, a dot or a
// comma followed by exactly three digits) and with a decimal part. Dates split
// into their parts ("2026-10-01" → 2026, 10, 1).
const FIGURE_PATTERN = /\d{1,3}(?:[\p{Zs}.,]\d{3}(?!\d))+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/gu
const SPACES = /\p{Zs}/gu

const decimalFigure = (integerPart: string, fraction: string): Figure => ({
  value: Number(`${integerPart}.${fraction}`),
  decimals: fraction.length,
})

/** Every reading of a token: "1,234" may be one thousand two hundred… or 1.234. */
export const readFigure = (token: string): Figure[] => {
  const compact = token.replace(SPACES, '')
  const separators = [...compact.matchAll(/[.,]/g)].map(match => match.index)
  const lastIndex = separators.at(-1)
  if (lastIndex === undefined) return [{ value: Number(compact), decimals: 0 }]
  const kinds = new Set(separators.map(index => compact[index]))
  const digitsOnly = compact.replace(/[.,]/g, '')
  if (kinds.size === 2) {
    const integerPart = compact.slice(0, lastIndex).replace(/[.,]/g, '')
    return [decimalFigure(integerPart, compact.slice(lastIndex + 1))]
  }
  if (separators.length > 1) return [{ value: Number(digitsOnly), decimals: 0 }]
  const integerPart = compact.slice(0, lastIndex)
  const fraction = compact.slice(lastIndex + 1)
  const asDecimal = decimalFigure(integerPart, fraction)
  return fraction.length === 3 && integerPart.length <= 3
    ? [{ value: Number(digitsOnly), decimals: 0 }, asDecimal]
    : [asDecimal]
}

export const extractFigures = (text: string): Figure[][] =>
  [...text.matchAll(FIGURE_PATTERN)].map(match => readFigure(match[0]))

// Identifiers (UUIDs, `<episode>:<subject>` ids) are not figures the owner was told.
const IDENTIFIER_KEYS = new Set(['id', 'recommendationId'])

const collectAllowedValues = (value: unknown, into: number[]) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    into.push(value, Math.abs(value))
    return
  }
  if (typeof value === 'string') {
    for (const readings of extractFigures(value)) {
      for (const reading of readings) into.push(reading.value)
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAllowedValues(item, into)
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (!IDENTIFIER_KEYS.has(key)) collectAllowedValues(item, into)
    }
  }
}

const roundTo = (value: number, decimals: number) => {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/**
 * Checks that every figure of a text is a figure of the decision context,
 * possibly displayed with fewer decimals (7 600 € for 7600.4).
 */
export const createFigureVerifier = (context: DecisionChatContext) => {
  const allowed: number[] = []
  collectAllowedValues(context, allowed)
  const isAllowed = ({ value, decimals }: Figure) =>
    allowed.some(candidate => Math.abs(roundTo(candidate, decimals) - value) < 1e-9)
  return (text: string) =>
    extractFigures(text).every(readings => readings.some(reading => isAllowed(reading)))
}

const LINK = /https?:\/\/|www\./i
const PROMISE = /garanti|sans risque|certain(e)? de gagner|rendement assuré/i

export type DecisionChatVerification =
  | { ok: true; answer: ChatGroundedAnswer; droppedSimulations: number; droppedCitations: number }
  | { ok: false; violations: string[] }

/**
 * A model answer is shown only when every figure of its text comes from the
 * decision episode and it carries no link or promise. Simulations whose
 * figures are not in the episode are dropped; citations are kept only for the
 * episode and its recommendations, with the engine's own labels.
 */
export const verifyDecisionChatAnswer = ({
  answer,
  context,
}: {
  answer: ChatGroundedAnswer
  context: DecisionChatContext
}): DecisionChatVerification => {
  const figuresAreGrounded = createFigureVerifier(context)
  const texts = [answer.answer, ...answer.assumptions, ...answer.caveats]
  const violations: string[] = []
  if (answer.answer.trim().length === 0) violations.push('empty_answer')
  if (!texts.every(figuresAreGrounded)) violations.push('unverified_figure')
  if (texts.some(text => LINK.test(text))) violations.push('link')
  if (texts.some(text => PROMISE.test(text))) violations.push('promise')
  if (violations.length > 0) return { ok: false, violations }

  const simulations = answer.simulations.filter(
    simulation =>
      figuresAreGrounded(`${simulation.label} ${simulation.value}`) &&
      !LINK.test(`${simulation.label} ${simulation.value}`)
  )

  const labels = new Map<string, string>()
  if (context.episode) labels.set(context.episode.id, `Décision du ${context.episode.asOf}`)
  for (const recommendation of context.recommendations) {
    labels.set(recommendation.id, recommendation.summary)
  }
  const citations: ChatGroundedAnswer['citations'] = []
  for (const citation of answer.citations) {
    const label = labels.get(citation.sourceId)
    if (!label || citations.some(item => item.sourceId === citation.sourceId)) continue
    citations.push({
      sourceType: citation.sourceId === context.episode?.id ? 'decision_episode' : 'recommendation',
      sourceId: citation.sourceId,
      label,
    })
  }

  return {
    ok: true,
    answer: { ...answer, citations, simulations },
    droppedSimulations: answer.simulations.length - simulations.length,
    droppedCitations: answer.citations.length - citations.length,
  }
}
