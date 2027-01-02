import type { RiftStoryDto, RiftStoryDuel, RiftStoryRecord } from '@finance-os/rift/story-contract'
import {
  capitalize,
  formatCount,
  formatNumber,
  formatPeriod,
  formatShare,
  pluralize,
} from '../format'
import { CHAMPIONS, type Champion, championAt } from '../kit'
import { championTone, signatureIndex, type Tone } from '../palette'
import { extremeDuels, type GameMark, toGameMarks } from './games'

/** Everything the board prints, for the whole record or for the champion picked below the globe. */

export interface Figure {
  readonly value: string
  readonly label: string
}

export interface RankedRow {
  readonly key: string
  readonly name: string
  readonly value: string
  /** 0 to 100, against the longest row. */
  readonly width: number
  readonly tone: Tone
}

export interface DotRow {
  readonly key: string
  readonly name: string
  readonly filled: number
  readonly total: number
  readonly value: string
}

export interface WeekdayBar {
  readonly key: string
  /** 0 to 100, against the busiest day. */
  readonly height: number
  /** 0 to 100, share of the bar that was won. */
  readonly won: number
  readonly label: string
}

export interface BoardRecord {
  readonly kind: 'record'
  readonly games: string
  readonly caption: string
  readonly tiles: readonly Figure[]
  readonly recent: readonly GameMark[]
  readonly recentTone: Tone | null
}

/** Official statistics of a champion without any game of the player. */
export interface BoardOfficial {
  readonly kind: 'official'
  readonly champion: Champion
  readonly note: string
}

const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']
/** Below this, a win rate per role says nothing. */
const MIN_ROLE_GAMES = 5
const RANKED_CHAMPIONS = 6

const aiGamesNote = (aiGames: number) =>
  aiGames > 0
    ? `${formatCount(aiGames, 'partie')} contre l’IA ${aiGames > 1 ? 'mises' : 'mise'} à part.`
    : ''

export const recordFigures = (record: RiftStoryRecord): readonly Figure[] => [
  { value: formatShare(record.wins, record.games), label: 'victoires' },
  { value: formatNumber(record.kda), label: 'KDA' },
  { value: formatNumber(record.csPerMin), label: 'sbires par minute' },
  { value: formatNumber(record.hours, 0), label: `${pluralize(record.hours, 'heure')} de jeu` },
]

const toBoardRecord = (record: RiftStoryRecord, caption: string, tone: Tone | null) =>
  ({
    kind: 'record',
    games: formatNumber(record.games, 0),
    caption,
    tiles: recordFigures(record),
    recent: toGameMarks(record.recent),
    recentTone: tone,
  }) satisfies BoardRecord

const globalCaption = ({ provenance, span, excluded }: RiftStoryDto, games: number) => {
  const kind = provenance === 'showcase' ? 'de démonstration' : 'entre joueurs'
  const period = span ? `, du ${formatPeriod(span.from, span.to)}` : ''
  return `${pluralize(games, 'partie')} ${kind}${period}. ${aiGamesNote(excluded.aiGames)}`.trim()
}

/** `pick` is one of the four champions, null for the whole record. */
export const boardPage = (
  story: RiftStoryDto,
  pick: number | null
): BoardRecord | BoardOfficial => {
  if (pick === null && story.record) {
    return toBoardRecord(story.record, globalCaption(story, story.record.games), null)
  }
  const shown = championAt(pick ?? 0)
  const record = story.signature[shown.index]?.record
  if (record) {
    const caption = `${pluralize(record.games, 'partie')} avec ${shown.name}`
    return toBoardRecord(record, caption, shown.tone)
  }
  const note = story.record
    ? `Aucune partie avec ${shown.name}, voici ses chiffres officiels.`
    : `Aucune partie éligible pour l’instant. ${aiGamesNote(story.excluded.aiGames)}`.trim()
  return { kind: 'official', champion: shown, note }
}

export const weekdayBars = ({ weekdays }: RiftStoryDto): readonly WeekdayBar[] => {
  const busiest = Math.max(1, ...weekdays.map(({ games }) => games))
  return weekdays.map(({ games, wins }, index) => {
    const name = WEEKDAYS[index] ?? ''
    return {
      key: name,
      height: (games / busiest) * 100,
      won: games === 0 ? 0 : (wins / games) * 100,
      label:
        games === 0
          ? `${capitalize(name)}, aucune partie`
          : `${capitalize(name)}, ${formatCount(wins, 'victoire')} sur ${games}`,
    }
  })
}

export const championRows = ({ champions }: RiftStoryDto): readonly RankedRow[] => {
  const most = champions[0]?.games ?? 1
  return champions.slice(0, RANKED_CHAMPIONS).map(({ championId, name, games, wins }) => ({
    key: String(championId),
    name,
    value: `${wins}/${games}`,
    width: (games / most) * 100,
    tone: championTone(championId),
  }))
}

export const roleRows = ({ roles }: RiftStoryDto): readonly DotRow[] =>
  roles
    .filter(({ games }) => games >= MIN_ROLE_GAMES)
    .map(({ role, games, wins }) => ({
      key: role,
      name: role,
      filled: Math.round((wins / games) * 10),
      total: 10,
      value: `${formatShare(wins, games)} sur ${games}`,
    }))

const MAX_DOTS = 12

export const duelRows = (duels: readonly RiftStoryDuel[]): readonly DotRow[] =>
  extremeDuels(duels).map(({ championId, name, games, wins }) => {
    const total = Math.min(games, MAX_DOTS)
    return {
      key: String(championId),
      name,
      filled: Math.round((wins / games) * total),
      total,
      value: `${wins}/${games}`,
    }
  })

/** Duels of the picked champion when it was played, of the whole record otherwise. */
export const boardDuels = (story: RiftStoryDto, pick: number | null) =>
  duelRows((pick === null ? story.record : story.signature[pick]?.record)?.duels ?? [])

export const officialTiles = (champion: Champion, level: number): readonly Figure[] => [
  { value: formatNumber(champion.armorAt(level), 0), label: 'armure' },
  { value: formatNumber(champion.attackSpeedAt(level), 2), label: 'vitesse d’attaque' },
  { value: formatNumber(champion.attackRange, 0), label: 'portée d’attaque' },
  { value: formatNumber(champion.moveSpeed, 0), label: 'déplacement' },
]

/** Longest bar at 100, bars cut at 300 so the differences between champions stay readable. */
const HEALTH_FLOOR = 300

export const healthRows = (level: number): readonly RankedRow[] => {
  const ranked = CHAMPIONS.map(champion => ({ champion, health: champion.healthAt(level) })).sort(
    (left, right) => right.health - left.health
  )
  const most = ranked[0]?.health ?? 1
  return ranked.map(({ champion, health }) => ({
    key: champion.key,
    name: champion.name,
    value: formatNumber(health, 0),
    width: ((health - HEALTH_FLOOR) / (most - HEALTH_FLOOR)) * 100,
    tone: champion.tone,
  }))
}

export const profileRows = ({ profile }: Champion): readonly DotRow[] =>
  (
    [
      ['Attaque', profile.attack],
      ['Défense', profile.defense],
      ['Magie', profile.magic],
      ['Difficulté', profile.difficulty],
    ] as const
  ).map(([name, value]) => ({
    key: name,
    name,
    filled: value,
    total: 10,
    value: String(value),
  }))

/** Words set on the globe. `signature` colors the row when its champion is picked. */
export interface GlobeRow {
  readonly text: string
  readonly signature: number
}

const MIN_GLOBE_ROWS = 7

const repeatRows = (rows: readonly GlobeRow[]) => {
  const copies = Math.max(1, Math.ceil(MIN_GLOBE_ROWS / Math.max(1, rows.length)))
  return Array.from({ length: copies }, () => rows)
    .flat()
    .slice(0, Math.max(MIN_GLOBE_ROWS, rows.length))
}

/** The player's champions and results, or the official kit when there is nothing to count. */
export const globeRows = ({ champions }: RiftStoryDto, official: boolean): readonly GlobeRow[] =>
  repeatRows(
    official || champions.length === 0
      ? CHAMPIONS.flatMap(({ name, index, spells, signatureSpell }) => [
          { text: name, signature: index },
          { text: spells[signatureSpell]?.name ?? name, signature: index },
        ])
      : champions.map(({ championId, name, wins, games }) => ({
          text: `${name} ${formatShare(wins, games)}`,
          signature: signatureIndex(championId),
        }))
  )

export const tickerItems = ({ champions }: RiftStoryDto): readonly string[] =>
  champions.length > 0
    ? champions.map(
        ({ name, wins, games }) => `${name} ${formatCount(wins, 'victoire')} sur ${games}`
      )
    : CHAMPIONS.flatMap(({ spells }) => spells.map(({ name }) => name))
