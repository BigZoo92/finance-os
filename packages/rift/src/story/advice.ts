/**
 * Advice: two groups of the player's games compared, kept only when both are large
 * enough. A large sample and a difference beyond chance make it solid.
 */
import type { RiftStoryAdvice, RiftStoryDto, RiftStoryZone } from '../contracts/story'
import { type ChampionNamer, ROLE_LABEL } from '../static/champions'
import { LANE_MINUTE, laneGames } from './map'
import { groupBy, type StoryGame, tallyOf } from './records'

const MIN_GROUP_GAMES = 12
const SOLID_GROUP_GAMES = 30
const SOLID_Z = 1.96
const MIN_WIN_RATE_GAP = 0.05
const MIN_EARLY_DEATHS = 40
const MAX_ADVICE = 4
const CS_LEAD = 8
const SAFE_WINDOW_MS = 10 * 60_000

const ZONE_LABEL: Record<RiftStoryZone, string> = {
  base: 'ta base',
  'enemy-base': 'la base adverse',
  'top-lane': 'la voie du haut',
  'middle-lane': 'la voie du milieu',
  'bottom-lane': 'la voie du bas',
  river: 'la rivière',
  jungle: 'ta jungle',
  'enemy-jungle': 'la jungle adverse',
}

type Candidate = RiftStoryAdvice & { z: number }

const winRate = (games: readonly StoryGame[]) => {
  const { games: total, wins } = tallyOf(games)
  return total === 0 ? 0 : wins / total
}

const percent = (games: readonly StoryGame[]) => Math.round(winRate(games) * 100)

const worseThan = (first: readonly StoryGame[], second: readonly StoryGame[]) =>
  percent(first) < percent(second)

/** `first` and `second` are the two compared groups, `first` carrying the figure. */
const compare = (
  id: RiftStoryAdvice['id'],
  title: string,
  first: readonly StoryGame[],
  second: readonly StoryGame[],
  detail: (secondPercent: number) => string
): Candidate[] => {
  if (first.length < MIN_GROUP_GAMES || second.length < MIN_GROUP_GAMES) return []
  const p = winRate(first)
  const q = winRate(second)
  if (Math.abs(p - q) < MIN_WIN_RATE_GAP) return []
  const pooled = (tallyOf(first).wins + tallyOf(second).wins) / (first.length + second.length)
  const z =
    Math.abs(p - q) /
    Math.sqrt(Math.max(0.01, pooled * (1 - pooled)) * (1 / first.length + 1 / second.length))
  const solid = z > SOLID_Z && Math.min(first.length, second.length) >= SOLID_GROUP_GAMES
  return [
    {
      id,
      title,
      figure: `${percent(first)} %`,
      detail: detail(percent(second)),
      confidence: solid ? 'solid' : 'tentative',
      z,
    },
  ]
}

const dangerousZone = (earlyDeaths: RiftStoryDto['map']['earlyDeaths']): Candidate[] => {
  const top = earlyDeaths.zones[0]
  if (!top || earlyDeaths.total < MIN_EARLY_DEATHS) return []
  const zone = ZONE_LABEL[top.zone]
  return [
    {
      id: 'dangerous-zone',
      title: `Méfie-toi de ${zone}`,
      figure: String(top.count),
      detail: `de tes ${earlyDeaths.total} morts avant la quatorzième minute tombent dans ${zone}. C'est ta zone la plus dangereuse en début de partie.`,
      confidence: 'solid',
      z: 2.5,
    },
  ]
}

const earlyDeathsAdvice = (games: readonly StoryGame[]) => {
  const tracked = games.flatMap(entry => {
    const { timeline, player } = entry
    if (!timeline) return []
    const deaths = timeline.events.filter(
      event =>
        event.type === 'CHAMPION_KILL' &&
        event.victimId === player.participantId &&
        event.timestampMs < SAFE_WINDOW_MS
    ).length
    return [{ entry, deaths }]
  })
  const safe = tracked.filter(item => item.deaths === 0).map(item => item.entry)
  const exposed = tracked.filter(item => item.deaths >= 2).map(item => item.entry)
  if (!worseThan(exposed, safe)) return []
  return compare(
    'early-deaths',
    'Tiens dix minutes sans mourir',
    safe,
    exposed,
    other =>
      `de victoires sans mort avant la dixième minute, contre ${other} % avec deux morts ou plus. ${safe.length} et ${exposed.length} parties.`
  )
}

const csLead = (games: readonly StoryGame[]) => {
  const lanes = laneGames(games)
  const gap = ({ game }: StoryGame) => game.csDiff[LANE_MINUTE] ?? 0
  const ahead = lanes.filter(entry => gap(entry) >= CS_LEAD)
  const behind = lanes.filter(entry => gap(entry) <= -CS_LEAD)
  if (!worseThan(behind, ahead)) return []
  return compare(
    'cs-lead',
    "Prends huit sbires d'avance",
    ahead,
    behind,
    other =>
      `de victoires quand tu mènes de huit sbires à dix minutes, contre ${other} % quand tu es mené d'autant. ${ahead.length} et ${behind.length} parties.`
  )
}

/** A game relaunched after a defeat: the previous one of the same session was lost. */
const afterLoss = (games: readonly StoryGame[]) => {
  const relaunched: StoryGame[] = []
  const others: StoryGame[] = []
  games.forEach((entry, index) => {
    const previous = games[index - 1]
    const lostJustBefore =
      previous !== undefined &&
      !previous.game.win &&
      entry.game.sessionId !== null &&
      previous.game.sessionId === entry.game.sessionId
    if (lostJustBefore) relaunched.push(entry)
    else others.push(entry)
  })
  if (!worseThan(relaunched, others)) return []
  return compare(
    'after-loss',
    'Coupe après une défaite',
    relaunched,
    others,
    other =>
      `de victoires quand tu relances dans l'heure qui suit une défaite, contre ${other} % sinon. Mesuré sur ${relaunched.length} parties relancées.`
  )
}

const parisHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  hour: '2-digit',
  hourCycle: 'h23',
})

/** Needs exact instants: published games only carry their day. */
const lateNight = (games: readonly StoryGame[]) => {
  if (games.some(({ game }) => !game.startedAt.includes('T'))) return []
  const isLate = ({ game }: StoryGame) => {
    const hour = Number(parisHour.format(new Date(game.startedAt)))
    return hour >= 23 || hour < 5
  }
  const late = games.filter(isLate)
  const daytime = games.filter(entry => !isLate(entry))
  if (!worseThan(late, daytime)) return []
  return compare(
    'late-night',
    'Arrête avant 23 heures',
    late,
    daytime,
    other =>
      `de victoires après 23 heures, contre ${other} % dans la journée. Mesuré sur ${late.length} parties tardives.`
  )
}

/** Best and worst win rates among the groups large enough to be compared. */
const extremes = <K>(groups: ReadonlyMap<K, StoryGame[]>) => {
  const ranked = [...groups]
    .filter(([, list]) => list.length >= MIN_GROUP_GAMES)
    .sort(([, left], [, right]) => winRate(right) - winRate(left))
  const best = ranked[0]
  const worst = ranked[ranked.length - 1]
  return ranked.length > 1 && best && worst ? { best, worst } : null
}

const roleAdvice = (games: readonly StoryGame[]) => {
  const found = extremes(groupBy(games, entry => entry.game.role))
  if (!found) return []
  const [bestRole, best] = found.best
  const [worstRole, worst] = found.worst
  return compare(
    'role',
    `Demande ${ROLE_LABEL[bestRole]} en premier`,
    best,
    worst,
    other =>
      `de victoires en ${ROLE_LABEL[bestRole]} sur ${best.length} parties, contre ${other} % en ${ROLE_LABEL[worstRole]} sur ${worst.length}.`
  )
}

const championAdvice = (games: readonly StoryGame[], names: ChampionNamer) => {
  const found = extremes(groupBy(games, entry => entry.game.championId))
  if (!found) return []
  const [bestId, best] = found.best
  const [worstId, worst] = found.worst
  return compare(
    'champion',
    `Garde ${names(bestId)} pour les parties qui comptent`,
    best,
    worst,
    other =>
      `de victoires avec ${names(bestId)} sur ${best.length} parties, contre ${other} % avec ${names(worstId)} sur ${worst.length}.`
  )
}

const controlWards = (games: readonly StoryGame[]) => {
  const many = games.filter(entry => entry.player.controlWardsPlaced >= 2)
  const none = games.filter(entry => entry.player.controlWardsPlaced === 0)
  if (!worseThan(none, many)) return []
  return compare(
    'control-wards',
    'Pose deux balises de contrôle',
    many,
    none,
    other =>
      `de victoires avec au moins deux balises posées, contre ${other} % sans aucune. ${many.length} et ${none.length} parties.`
  )
}

/** Four at most, solid first, then the clearest differences. */
export const buildAdvice = (
  games: readonly StoryGame[],
  earlyDeaths: RiftStoryDto['map']['earlyDeaths'],
  names: ChampionNamer
): RiftStoryAdvice[] =>
  [
    ...afterLoss(games),
    ...lateNight(games),
    ...roleAdvice(games),
    ...championAdvice(games, names),
    ...csLead(games),
    ...earlyDeathsAdvice(games),
    ...controlWards(games),
    ...dangerousZone(earlyDeaths),
  ]
    .sort(
      (left, right) =>
        Number(right.confidence === 'solid') - Number(left.confidence === 'solid') ||
        right.z - left.z
    )
    .slice(0, MAX_ADVICE)
    .map(({ id, title, figure, detail, confidence }) => ({
      id,
      title,
      figure,
      detail,
      confidence,
    }))
