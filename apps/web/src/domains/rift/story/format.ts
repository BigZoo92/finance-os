import type { RiftStoryGame } from '@finance-os/rift/story-contract'

/** French wording of the figures. Server and browser must print the same characters. */

const NBSP = '\u00a0'

const oneDigit = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })
const twoDigits = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })
const noDigit = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const day = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'long',
  timeZone: 'Europe/Paris',
})
const year = new Intl.DateTimeFormat('fr-FR', { year: 'numeric', timeZone: 'Europe/Paris' })

export const formatNumber = (value: number, digits: 0 | 1 | 2 = 1) => {
  const format = digits === 0 ? noDigit : digits === 1 ? oneDigit : twoDigits
  return format.format(value).replaceAll('\u202f', NBSP)
}

/** Average of a count: a decimal only matters below ten. */
export const formatAverage = (value: number) => formatNumber(value, value < 10 ? 1 : 0)

export const formatShare = (part: number, total: number) =>
  total === 0 ? 'aucune' : `${Math.round((part / total) * 100)}${NBSP}%`

/** French plural: from two on, so 0 and 1,5 stay singular. */
export const pluralize = (count: number, word: string) => (count >= 2 ? `${word}s` : word)

export const formatCount = (count: number, word: string) =>
  `${formatNumber(count, 0)}${NBSP}${pluralize(count, word)}`

export const formatSigned = (value: number) => `${value > 0 ? '+' : ''}${formatNumber(value, 0)}`

/** A published date is a UTC day: noon keeps it on the same day in Paris. */
const toDate = (startedAt: string) =>
  new Date(startedAt.includes('T') ? startedAt : `${startedAt}T12:00:00Z`)

export const formatDay = (startedAt: string) => day.format(toDate(startedAt)).replace(/^1 /, '1er ')

export const formatPeriod = (from: string, to: string) => {
  const firstYear = year.format(toDate(from))
  const lastYear = year.format(toDate(to))
  const start = firstYear === lastYear ? formatDay(from) : `${formatDay(from)} ${firstYear}`
  return `${start} au ${formatDay(to)} ${lastYear}`
}

export const formatScore = ({ kills, deaths, assists }: RiftStoryGame) =>
  `${kills}/${deaths}/${assists}`

export const describeGame = (game: RiftStoryGame) =>
  `${formatDay(game.startedAt)}, ${formatScore(game)}${game.opponent ? ` contre ${game.opponent}` : ''}`

export const capitalize = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** Copy written by the API, with the typography of the page: percentages never break. */
export const typeset = (text: string) => text.replaceAll(' %', `${NBSP}%`).replaceAll("'", '’')
