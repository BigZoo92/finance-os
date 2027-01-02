import type { ChessStoryDto, ChessStoryGame } from '@finance-os/chess/story-contract'
import type { Outcome, PieceLetter } from './types'

/** French copy helpers of the story. Dates are read in the timezone of the DTO. */

const NBSP = '\u00a0'
const NUMBER_WORDS = [
  'zéro',
  'un',
  'deux',
  'trois',
  'quatre',
  'cinq',
  'six',
  'sept',
  'huit',
  'neuf',
  'dix',
]

export const formatCount = (value: number) =>
  value.toLocaleString('fr-FR').replace(/[\u202f\s]/g, NBSP)

/** `0.523` reads `52 %`. */
export const formatPercent = (share: number) => `${Math.round(share * 100)}${NBSP}%`

/** `plural(1, 'défaite')` reads `1 défaite`, `plural(2, 'défaite')` reads `2 défaites`. */
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${formatCount(count)}${NBSP}${count > 1 ? many : one}`

export const numberWord = (value: number) => NUMBER_WORDS[value] ?? formatCount(value)

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export const OUTCOME_LABELS = {
  win: 'Victoire',
  loss: 'Défaite',
  draw: 'Nulle',
} as const satisfies Record<Outcome, string>

export const ENDING_LABELS = {
  checkmate: 'mat',
  resignation: 'abandon',
  timeout: 'au temps',
  abandoned: 'partie quittée',
  draw: 'nulle',
  unknown: 'fin inconnue',
} as const satisfies Record<ChessStoryGame['ending'], string>

export const PIECE_NAMES = {
  p: 'le pion',
  n: 'le cavalier',
  b: 'le fou',
  r: 'la tour',
  q: 'la dame',
  k: 'le roi',
} as const satisfies Record<PieceLetter, string>

export const pieceName = (piece: PieceLetter) => PIECE_NAMES[piece].slice(3)

const FRENCH_LETTERS: Readonly<Record<string, string>> = { K: 'R', Q: 'D', R: 'T', B: 'F', N: 'C' }

/** `Nf3` reads `Cf3`: French piece letters. */
export const frenchSan = (san: string) =>
  san.replace(/[KQRBN]/g, letter => FRENCH_LETTERS[letter] ?? letter)

/** Rated games of a time class: `parties rapides`, `parties de blitz`. */
export const timeClassGames = (timeClass: string) =>
  ({
    rapid: 'parties rapides',
    blitz: 'parties de blitz',
    bullet: 'parties de bullet',
    classical: 'parties longues',
    daily: 'parties par correspondance',
  })[timeClass] ?? 'parties'

/** `Ton classement rapide`, `Ton classement blitz`. */
export const timeClassRating = (timeClass: string) =>
  ({
    rapid: 'Ton classement rapide',
    blitz: 'Ton classement blitz',
    bullet: 'Ton classement bullet',
    classical: 'Ton classement en parties longues',
    daily: 'Ton classement par correspondance',
  })[timeClass] ?? 'Ton classement'

export const formatSeconds = (seconds: number) => {
  if (seconds < 60) return `${seconds}${NBSP}s`
  const rest = seconds % 60
  return `${Math.floor(seconds / 60)}${NBSP}min${rest ? `${NBSP}${rest}` : ''}`
}

export const opponentLabel = (rating: number | null) =>
  rating === null ? 'adversaire sans classement' : `contre ${rating}${NBSP}Elo`

/** Signed material balance with a real minus sign. */
export const formatBalance = (balance: number) =>
  balance > 0 ? `+${balance}` : `\u2212${Math.abs(balance)}`

/** Dates of the story in its own timezone. */
export const createCalendar = (timeZone: string) => {
  const formatter = new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const read = (iso: string) => {
    const parts = new Map(formatter.formatToParts(new Date(iso)).map(p => [p.type, p.value]))
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? ''
    const dayNumber = Number(part('day'))
    return {
      weekday: part('weekday'),
      dayNumber: dayNumber === 1 ? '1er' : String(dayNumber),
      month: part('month'),
      year: part('year'),
      hour: Number(part('hour')),
      minute: part('minute'),
    }
  }
  const day = (iso: string) => {
    const { dayNumber, month } = read(iso)
    return `${dayNumber}${NBSP}${month}`
  }
  return {
    /** `22 janvier` */
    day,
    dayOr: (iso: string | null) => (iso === null ? 'date inconnue' : day(iso)),
    /** `lundi 2 février` */
    weekday: (iso: string) => `${read(iso).weekday} ${day(iso)}`,
    /** `19 h 54` */
    clock: (iso: string) => {
      const { hour, minute } = read(iso)
      return `${hour}${NBSP}h${NBSP}${minute}`
    },
    hour: (iso: string) => read(iso).hour,
    month: (iso: string) => read(iso).month,
    monthYear: (iso: string) => `${read(iso).month} ${read(iso).year}`,
    /** `du 22 janvier au 28 décembre 2026`, with both years when they differ. */
    range: (from: string, to: string) => {
      const start = read(from)
      const end = read(to)
      if (start.year !== end.year) return `du ${day(from)} ${start.year} au ${day(to)} ${end.year}`
      if (day(from) === day(to)) return `le ${day(to)} ${end.year}`
      return `du ${day(from)} au ${day(to)} ${end.year}`
    },
    /** `en 2026`, or `de mai 2025 à mars 2026`. */
    period: (from: string, to: string) => {
      const start = read(from)
      const end = read(to)
      return start.year === end.year
        ? `en ${end.year}`
        : `de ${start.month} ${start.year} à ${end.month} ${end.year}`
    },
    /** Sentence opening for a run of games: `Le 3 mai`, `Les 22 et 23 janvier`, `Du 3 au 9 mai`. */
    days: (isos: readonly string[]) => {
      const first = isos[0]
      const last = isos.at(-1)
      if (first === undefined || last === undefined) return ''
      const labels = [...new Set(isos.map(day))]
      if (labels.length === 1) return `Le ${day(first)}`
      const start = read(first)
      const end = read(last)
      const opening = start.month === end.month ? start.dayNumber : day(first)
      return labels.length === 2
        ? `Les ${opening} et ${day(last)}`
        : `Du ${opening} au ${day(last)}`
    },
  }
}
export type StoryCalendar = ReturnType<typeof createCalendar>

export const storyCalendar = (story: ChessStoryDto) => createCalendar(story.timezone)
