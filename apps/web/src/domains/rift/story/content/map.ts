import type {
  RiftStoryDto,
  RiftStoryEventKind,
  RiftStoryZone,
} from '@finance-os/rift/story-contract'
import { capitalize, formatCount, formatSigned } from '../format'
import { CHAMPIONS } from '../kit'
import { toneAt } from '../palette'

const ZONE_NAMES: Record<RiftStoryZone, string> = {
  base: 'ta base',
  'enemy-base': 'la base adverse',
  'top-lane': 'la voie du haut',
  'middle-lane': 'la voie du milieu',
  'bottom-lane': 'la voie du bas',
  river: 'la rivière',
  jungle: 'ta jungle',
  'enemy-jungle': 'la jungle adverse',
}

export const EVENT_NAMES: Record<RiftStoryEventKind, string> = {
  kill: 'Éliminations',
  death: 'Morts',
  assist: 'Assistances',
}

export interface MapChampion {
  readonly id: number
  readonly name: string
  readonly color: string
}

export interface MapPage {
  readonly title: string
  readonly text: string
  /** Champions worth a filter: the four of the story, else the most played. */
  readonly champions: readonly MapChampion[]
  /** Early deaths per zone, most dangerous first. */
  readonly zones: readonly string[]
  /** Last minute of the time slider. */
  readonly lastMinute: number
}

/** Below this many early deaths, no zone stands out. */
const MIN_EARLY_DEATHS = 20
const MAX_CHAMPION_FILTERS = 4
const MIN_LAST_MINUTE = 30

const dangerSentence = ({ map: { earlyDeaths, timelines } }: RiftStoryDto) => {
  const worst = earlyDeaths.zones[0]
  if (!worst || earlyDeaths.total < MIN_EARLY_DEATHS)
    return `Sur ${formatCount(timelines, 'partie')}.`
  return `${capitalize(ZONE_NAMES[worst.zone])} te prend ${worst.count} de tes ${earlyDeaths.total} morts avant la quatorzième minute.`
}

const championFilters = ({ signature, champions, map }: RiftStoryDto): readonly MapChampion[] => {
  const onMap = new Set(map.events.championId)
  const played = CHAMPIONS.filter(
    ({ id, index }) => signature[index]?.record != null && onMap.has(id)
  ).map(({ id, name, tone }) => ({ id, name, color: tone.accent }))
  if (played.length > 0) return played
  return champions
    .filter(({ championId }) => onMap.has(championId))
    .slice(0, MAX_CHAMPION_FILTERS)
    .map(({ championId, name }, index) => ({
      id: championId,
      name,
      color: toneAt(index).accent,
    }))
}

/** Null without any event: the scene then shows how far the official spells reach. */
export const mapPage = (story: RiftStoryDto): MapPage | null => {
  const { events, earlyDeaths } = story.map
  if (events.kind.length === 0) return null
  const total = (kind: RiftStoryEventKind) => events.kind.filter(item => item === kind).length
  const lastSecond = events.second.reduce((latest, second) => Math.max(latest, second), 0)
  return {
    title: `${formatCount(total('death'), 'mort')}, ${formatCount(total('kill'), 'élimination')}`,
    text: dangerSentence(story),
    champions: championFilters(story),
    zones: earlyDeaths.zones.map(
      ({ zone, count }) => `${capitalize(ZONE_NAMES[zone])} : ${formatCount(count, 'mort')}`
    ),
    lastMinute: Math.max(MIN_LAST_MINUTE, Math.ceil(lastSecond / 60)),
  }
}

export interface GoldPage {
  /** SVG paths in a 300 by 120 box, ten units per minute. */
  readonly wins: string
  readonly losses: string
  readonly samples: string
}

const GOLD_BOX = { minute: 10, middle: 60, amplitude: 52 }
const MIN_GOLD_POINTS = 10
const MIN_GOLD_SCALE = 200

const goldPath = (curve: readonly (number | null)[], scale: number) => {
  let path = ''
  let isDrawing = false
  curve.forEach((gold, minute) => {
    if (gold === null) {
      isDrawing = false
      return
    }
    const y = GOLD_BOX.middle - (gold / scale) * GOLD_BOX.amplitude
    path += `${isDrawing ? 'L' : 'M'}${minute * GOLD_BOX.minute} ${y.toFixed(1)}`
    isDrawing = true
  })
  return path
}

export const goldPage = ({ gold }: RiftStoryDto): GoldPage | null => {
  const known = [...gold.wins, ...gold.losses].filter(value => value !== null)
  if (known.length < MIN_GOLD_POINTS) return null
  const scale = Math.max(MIN_GOLD_SCALE, ...known.map(Math.abs))
  return {
    wins: goldPath(gold.wins, scale),
    losses: goldPath(gold.losses, scale),
    samples: `${formatCount(gold.winGames, 'victoire')}, ${formatCount(gold.lossGames, 'défaite')}`,
  }
}

export const goldSentence = ({ gold }: RiftStoryDto, minute: number) => {
  const at = Math.min(gold.wins.length - 1, minute)
  const won = gold.wins[at]
  const lost = gold.losses[at]
  if (won == null || lost == null) return 'Trop peu de parties aussi longues.'
  return `À ${at} min : ${formatSigned(won)} or dans tes victoires, ${formatSigned(lost)} dans tes défaites.`
}
