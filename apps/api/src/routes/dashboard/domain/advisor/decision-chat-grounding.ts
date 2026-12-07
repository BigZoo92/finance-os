import type { ChatGroundedAnswer } from '@finance-os/ai'
import type {
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'

/**
 * Grounds the advisor chat on the latest stored decision episode (the same
 * episode every other surface reads). The language model only restates and
 * explains it: every figure and date it writes must already be in the
 * episode, its citations are rebuilt from the episode, and an answer that
 * fails the checks is replaced by the deterministic answer.
 */

/** Recommendations of a decision view, most urgent first. */
export const decisionRecommendations = (view: InvestmentsDecisionView): RecommendationViewDto[] =>
  [...view.accounts.flatMap(account => account.recommendations), ...view.general].sort(
    (left, right) => left.priority - right.priority || left.id.localeCompare(right.id)
  )

export type DecisionChatReference = {
  sourceType: 'decision_episode' | 'recommendation'
  sourceId: string
  label: string
}

/**
 * What the model receives: the engine's texts and figures, with short aliases
 * (`decision`, `R1`, `W1`…) in place of identifiers. Recommendation ids embed
 * account ids (a broker account number for IBKR), so no identifier, account
 * name or provider payload leaves for the model provider; the server maps the
 * aliases the model cites back to the real ids.
 */
export const toDecisionChatGrounding = (view: InvestmentsDecisionView) => {
  const references = new Map<string, DecisionChatReference>()
  if (view.episode) {
    references.set('decision', {
      sourceType: 'decision_episode',
      sourceId: view.episode.id,
      label: `Décision du ${view.episode.asOf}`,
    })
  }
  const context = {
    status: view.status,
    episode: view.episode
      ? { ref: 'decision', decidedAt: view.episode.decidedAt, asOf: view.episode.asOf }
      : null,
    nextReview: view.nextReview,
    headline: view.headline,
    capital: view.capital,
    recommendations: decisionRecommendations(view).map((recommendation, index) => {
      const ref = `R${index + 1}`
      references.set(ref, {
        sourceType: 'recommendation',
        sourceId: recommendation.id,
        label: recommendation.summary,
      })
      return {
        ref,
        action: recommendation.action,
        wrapper: recommendation.wrapper,
        status: recommendation.status,
        amountEur: recommendation.amountEur,
        notAfter: recommendation.timing.notAfter,
        summary: recommendation.summary,
        why: recommendation.why,
      }
    }),
    withdrawn: view.withdrawn.map((item, index) => {
      const ref = `W${index + 1}`
      references.set(ref, {
        sourceType: 'recommendation',
        sourceId: item.recommendationId,
        label: item.summary,
      })
      return { ref, action: item.action, summary: item.summary, reason: item.reason }
    }),
    dataQualityIssues: view.dataQuality.issues,
  }
  return { context, references }
}

export type DecisionChatContext = ReturnType<typeof toDecisionChatGrounding>['context']
export type DecisionChatGrounding = ReturnType<typeof toDecisionChatGrounding>

// ---------------------------------------------------------------------------
// Figures and dates
// ---------------------------------------------------------------------------

type Figure = { value: number; decimals: number }

// A figure is a run of digits, optionally grouped by thousands (any space
// separator, including the no-break spaces of French formatting, a dot or a
// comma followed by exactly three digits) and with a decimal part.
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

const MONTHS: Record<string, number> = {
  janvier: 1,
  janv: 1,
  février: 2,
  fevrier: 2,
  févr: 2,
  fevr: 2,
  mars: 3,
  avril: 4,
  avr: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  juil: 7,
  août: 8,
  aout: 8,
  septembre: 9,
  sept: 9,
  octobre: 10,
  oct: 10,
  novembre: 11,
  nov: 11,
  décembre: 12,
  decembre: 12,
  déc: 12,
  dec: 12,
}
const MONTH_NAMES = Object.keys(MONTHS)
  .toSorted((left, right) => right.length - left.length)
  .join('|')
const NOT_LETTER_BEFORE = '(?<![\\p{L}\\d])'
const NOT_LETTER_AFTER = '(?![\\p{L}\\d])'

const ISO_DATE = /(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?)?/gu
const SLASH_DATE = new RegExp(
  `${NOT_LETTER_BEFORE}(\\d{1,2})/(\\d{1,2})/(\\d{4})${NOT_LETTER_AFTER}`,
  'gu'
)
const WORD_DATE = new RegExp(
  `${NOT_LETTER_BEFORE}(1er|\\d{1,2})\\s+(${MONTH_NAMES})\\.?(?:\\s+(\\d{4}))?${NOT_LETTER_AFTER}`,
  'giu'
)
const MONTH_YEAR = new RegExp(
  `${NOT_LETTER_BEFORE}(${MONTH_NAMES})\\.?\\s+(\\d{4})${NOT_LETTER_AFTER}`,
  'giu'
)

const pad = (value: number) => String(value).padStart(2, '0')
const monthOf = (name: string) => MONTHS[name.toLowerCase()] ?? 0

type DateMention =
  | { kind: 'day'; day: string }
  | { kind: 'month_day'; monthDay: string }
  | { kind: 'month'; month: string }

/** Dates written in a text (ISO, dd/mm/yyyy, "1er octobre 2026", "31 oct.", "octobre 2026"), and the text without them. */
export const extractDates = (text: string): { dates: DateMention[]; rest: string } => {
  const dates: DateMention[] = []
  let rest = text.replace(ISO_DATE, (_match, year: string, month: string, day: string) => {
    dates.push({ kind: 'day', day: `${year}-${month}-${day}` })
    return ' '
  })
  rest = rest.replace(SLASH_DATE, (_match, day: string, month: string, year: string) => {
    dates.push({ kind: 'day', day: `${year}-${pad(Number(month))}-${pad(Number(day))}` })
    return ' '
  })
  rest = rest.replace(WORD_DATE, (_match, day: string, month: string, year: string | undefined) => {
    const monthDay = `${pad(monthOf(month))}-${pad(day.toLowerCase() === '1er' ? 1 : Number(day))}`
    dates.push(year ? { kind: 'day', day: `${year}-${monthDay}` } : { kind: 'month_day', monthDay })
    return ' '
  })
  rest = rest.replace(MONTH_YEAR, (_match, month: string, year: string) => {
    dates.push({ kind: 'month', month: `${year}-${pad(monthOf(month))}` })
    return ' '
  })
  return { dates, rest }
}

// Identifiers (aliases) are not figures the owner was told.
const IDENTIFIER_KEYS = new Set(['ref'])

type Allowed = { values: number[]; days: Set<string> }

const collectAllowed = (value: unknown, into: Allowed) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    into.values.push(value, Math.abs(value))
    return
  }
  if (typeof value === 'string') {
    // Dates count as dates only: their parts (year, month, day, hour) never
    // become figures the model may use as amounts or percentages.
    const { dates, rest } = extractDates(value)
    for (const date of dates) if (date.kind === 'day') into.days.add(date.day)
    for (const readings of extractFigures(rest)) {
      for (const reading of readings) into.values.push(reading.value)
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAllowed(item, into)
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (!IDENTIFIER_KEYS.has(key)) collectAllowed(item, into)
    }
  }
}

const roundTo = (value: number, decimals: number) => {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

// Figures the digit check cannot see: spelled-out amounts or percentages,
// magnitude words and suffixes, digits from other scripts.
const NUMBER_WORDS =
  'zéro|zero|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|cinquante|soixante|cents?|one|two|three|four|five|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred'
const SPELLED_AMOUNT = new RegExp(
  `${NOT_LETTER_BEFORE}(?:${NUMBER_WORDS})(?:[\\s-]+(?:et[\\s-]+)?(?:${NUMBER_WORDS}))*\\s*(?:euros?|€|%|pour\\s?cents?|percent)`,
  'iu'
)
const MAGNITUDE_WORD = new RegExp(
  `${NOT_LETTER_BEFORE}(?:mille|millions?|milliards?|thousands?|billions?)${NOT_LETTER_AFTER}`,
  'iu'
)
const MAGNITUDE_SUFFIX = /\d\s?(?:k|K|M|Md|Mds|Mrd|bn)(?:\s?€|\s?EUR)?(?![\p{L}\d])/u
// A decimal digit of any script other than ASCII 0-9 (NFKC already folded full-width digits).
const FOREIGN_DIGIT = /(?![0-9])\p{Nd}/u
const hasForeignDigits = (text: string) => FOREIGN_DIGIT.test(text)

const LINK = /https?:\/\/|www\./i
const PROMISE = /garanti|sans risque|certain(e)? de gagner|rendement assuré/i

/**
 * Checks a text against the decision context: every figure and date must come
 * from the episode (figures possibly displayed with fewer decimals, 7 600 €
 * for 7600.4), and no link, promise, spelled-out figure or foreign digit.
 * Returns the violation codes (empty when the text is grounded).
 */
export const createTextChecker = (context: DecisionChatContext) => {
  const allowed: Allowed = { values: [], days: new Set() }
  collectAllowed(context, allowed)
  const monthDays = new Set([...allowed.days].map(day => day.slice(5)))
  const months = new Set([...allowed.days].map(day => day.slice(0, 7)))
  const isAllowedFigure = ({ value, decimals }: Figure) =>
    allowed.values.some(candidate => Math.abs(roundTo(candidate, decimals) - value) < 1e-9)
  const isAllowedDate = (date: DateMention) =>
    date.kind === 'day'
      ? allowed.days.has(date.day)
      : date.kind === 'month_day'
        ? monthDays.has(date.monthDay)
        : months.has(date.month)

  return (raw: string): string[] => {
    const text = raw.normalize('NFKC')
    const violations: string[] = []
    if (hasForeignDigits(text)) violations.push('foreign_digits')
    if (SPELLED_AMOUNT.test(text) || MAGNITUDE_WORD.test(text) || MAGNITUDE_SUFFIX.test(text)) {
      violations.push('spelled_figure')
    }
    const { dates, rest } = extractDates(text)
    if (!dates.every(isAllowedDate)) violations.push('unverified_date')
    if (!extractFigures(rest).every(readings => readings.some(isAllowedFigure))) {
      violations.push('unverified_figure')
    }
    if (LINK.test(text)) violations.push('link')
    if (PROMISE.test(text)) violations.push('promise')
    return violations
  }
}

/** Whether every figure and date of a text comes from the decision context. */
export const createFigureVerifier = (context: DecisionChatContext) => {
  const check = createTextChecker(context)
  return (text: string) => check(text).length === 0
}

export type DecisionChatVerification =
  | { ok: true; answer: ChatGroundedAnswer; droppedSimulations: number; droppedCitations: number }
  | { ok: false; violations: string[] }

/**
 * A model answer is shown only when its text passes every check. Simulations
 * that fail any check are dropped; citations are kept only for the aliases of
 * the context, mapped back to the episode and recommendation ids with the
 * engine's own labels.
 */
export const verifyDecisionChatAnswer = ({
  answer,
  grounding,
}: {
  answer: ChatGroundedAnswer
  grounding: DecisionChatGrounding
}): DecisionChatVerification => {
  const check = createTextChecker(grounding.context)
  const violations = new Set<string>()
  if (answer.answer.trim().length === 0) violations.add('empty_answer')
  for (const text of [answer.answer, ...answer.assumptions, ...answer.caveats]) {
    for (const violation of check(text)) violations.add(violation)
  }
  if (violations.size > 0) return { ok: false, violations: [...violations] }

  const simulations = answer.simulations.filter(
    simulation => check(`${simulation.label} ${simulation.value}`).length === 0
  )

  const citations: ChatGroundedAnswer['citations'] = []
  for (const citation of answer.citations) {
    const reference = grounding.references.get(citation.sourceId)
    if (!reference || citations.some(item => item.sourceId === reference.sourceId)) continue
    citations.push(reference)
  }

  return {
    ok: true,
    answer: { ...answer, citations, simulations },
    droppedSimulations: answer.simulations.length - simulations.length,
    droppedCitations: answer.citations.length - citations.length,
  }
}
