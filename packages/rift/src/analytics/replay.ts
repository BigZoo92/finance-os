import { mean, percentileRank, standardDeviation } from '../core/stats'
/**
 * Replay Lab data: per-minute observed positions from Match-V5 timeline frames,
 * linear interpolation between frames (always flagged `interpolated`), heatmaps,
 * Gold & XP Terrain, Moment Explorer, Match DNA and an empirical win probability
 * table. A timeline is one frame per minute plus events: this is NOT a video and
 * positions between frames are estimates.
 */
import type { ParticipantGame, RiftMatch, RiftTimeline, TeamId } from '../model'
import { championName, type ChampionNamer } from '../static/champions'
import { RIFT_MAP } from '../static/index'

export type ReplayParticipant = {
  participantId: number
  teamId: TeamId
  championId: number
  championName: string
  role: string | null
  isFocus: boolean
}

export type ReplayEvent = {
  id: string
  type: 'kill' | 'objective' | 'building'
  timestampMs: number
  x: number | null
  y: number | null
  teamId: TeamId | null
  killerId: number | null
  victimId: number | null
  assistIds: number[]
  label: string
}

export type ReplayData = {
  matchId: string
  durationS: number
  frameIntervalMs: number
  participants: ReplayParticipant[]
  /** frames[minute][participantIndex] = [x, y] observed at the frame timestamp. */
  frames: [number, number][][]
  frameTimestamps: number[]
  events: ReplayEvent[]
  focusParticipantId: number | null
}

const MONSTER_LABEL: Record<string, string> = {
  DRAGON: 'Dragon',
  BARON_NASHOR: 'Baron Nashor',
  RIFTHERALD: 'Héraut',
}

export const buildReplay = (
  match: RiftMatch,
  timeline: RiftTimeline,
  focusPuuid: string | null,
  names: ChampionNamer = championName
): ReplayData => {
  const focus = match.participants.find(participant => participant.puuid === focusPuuid) ?? null
  const ids = match.participants.map(participant => participant.participantId)
  const nameOf = (id: number | null) => {
    const participant = match.participants.find(item => item.participantId === id)
    return participant ? names(participant.championId) : 'Inconnu'
  }
  return {
    matchId: match.matchId,
    durationS: match.durationS,
    frameIntervalMs: timeline.frameIntervalMs,
    participants: match.participants.map(participant => ({
      participantId: participant.participantId,
      teamId: participant.teamId,
      championId: participant.championId,
      championName: names(participant.championId),
      role: participant.role,
      isFocus: participant.participantId === focus?.participantId,
    })),
    frames: timeline.frames.map(frame =>
      ids.map(id => {
        const position = frame.participants.find(item => item.participantId === id)
        return [position?.x ?? 0, position?.y ?? 0] as [number, number]
      })
    ),
    frameTimestamps: timeline.frames.map(frame => frame.timestampMs),
    events: timeline.events
      .filter(
        event =>
          event.type === 'CHAMPION_KILL' ||
          event.type === 'ELITE_MONSTER_KILL' ||
          event.type === 'BUILDING_KILL'
      )
      .map(event => ({
        id: event.id,
        type:
          event.type === 'CHAMPION_KILL'
            ? 'kill'
            : event.type === 'ELITE_MONSTER_KILL'
              ? 'objective'
              : 'building',
        timestampMs: event.timestampMs,
        x: event.x,
        y: event.y,
        teamId:
          event.type === 'CHAMPION_KILL'
            ? (match.participants.find(participant => participant.participantId === event.killerId)
                ?.teamId ?? null)
            : event.teamId,
        killerId: event.killerId,
        victimId: event.victimId,
        assistIds: event.assistIds,
        label:
          event.type === 'CHAMPION_KILL'
            ? `${nameOf(event.killerId)} élimine ${nameOf(event.victimId)}`
            : event.type === 'ELITE_MONSTER_KILL'
              ? `${MONSTER_LABEL[event.monsterType ?? ''] ?? 'Monstre épique'} pour l’équipe ${event.teamId === 100 ? 'bleue' : 'rouge'}`
              : `Tour détruite par l’équipe ${event.teamId === 100 ? 'bleue' : 'rouge'}`,
      })),
    focusParticipantId: focus?.participantId ?? null,
  }
}

export type PositionSample = { participantId: number; x: number; y: number; observed: boolean }

/**
 * Positions at time t. `observed` only when t falls exactly on a frame timestamp;
 * otherwise a linear interpolation between the surrounding frames (an estimate).
 */
export const positionsAt = (replay: ReplayData, timeMs: number): PositionSample[] => {
  const timestamps = replay.frameTimestamps
  const last = timestamps.length - 1
  let index = 0
  while (index < last && (timestamps[index + 1] ?? Number.POSITIVE_INFINITY) <= timeMs) index += 1
  const start = timestamps[index] ?? 0
  const end = timestamps[Math.min(index + 1, last)] ?? start
  const exact = timeMs === start || index === last
  const ratio = end > start ? Math.min(1, Math.max(0, (timeMs - start) / (end - start))) : 0
  return replay.participants.map((participant, participantIndex) => {
    const from = replay.frames[index]?.[participantIndex] ?? [0, 0]
    const to = replay.frames[Math.min(index + 1, last)]?.[participantIndex] ?? from
    return {
      participantId: participant.participantId,
      x: exact ? from[0] : from[0] + (to[0] - from[0]) * ratio,
      y: exact ? from[1] : from[1] + (to[1] - from[1]) * ratio,
      observed: exact,
    }
  })
}

export type HeatmapKind = 'presence' | 'kills' | 'deaths' | 'objectives'

/** Heatmap grid (size × size) over the Summoner's Rift bounds, counts and max. */
export const heatmap = (
  replays: readonly ReplayData[],
  kind: HeatmapKind,
  options: { size?: number; participantId?: (replay: ReplayData) => number | null } = {}
) => {
  const size = options.size ?? 24
  const cells = Array.from({ length: size * size }, () => 0)
  const add = (x: number | null, y: number | null) => {
    if (x === null || y === null) return
    const column = Math.min(
      size - 1,
      Math.max(0, Math.floor(((x - RIFT_MAP.minX) / (RIFT_MAP.maxX - RIFT_MAP.minX)) * size))
    )
    const row = Math.min(
      size - 1,
      Math.max(0, Math.floor(((y - RIFT_MAP.minY) / (RIFT_MAP.maxY - RIFT_MAP.minY)) * size))
    )
    cells[row * size + column] = (cells[row * size + column] ?? 0) + 1
  }
  let samples = 0
  for (const replay of replays) {
    const focus = options.participantId ? options.participantId(replay) : replay.focusParticipantId
    const focusIndex = replay.participants.findIndex(
      participant => participant.participantId === focus
    )
    if (kind === 'presence') {
      for (const frame of replay.frames.slice(1)) {
        const position = focusIndex >= 0 ? frame[focusIndex] : undefined
        if (position) {
          add(position[0], position[1])
          samples += 1
        }
      }
      continue
    }
    for (const event of replay.events) {
      const relevant =
        (kind === 'kills' &&
          event.type === 'kill' &&
          (focus === null || event.killerId === focus)) ||
        (kind === 'deaths' &&
          event.type === 'kill' &&
          (focus === null || event.victimId === focus)) ||
        (kind === 'objectives' && event.type === 'objective')
      if (relevant) {
        add(event.x, event.y)
        samples += 1
      }
    }
  }
  return { size, cells, max: Math.max(0, ...cells), samples, kind }
}

/** Gold & XP Terrain: minute × participant matrices plus team gold difference. */
export const goldXpTerrain = (
  match: RiftMatch,
  timeline: RiftTimeline,
  names: ChampionNamer = championName
) => {
  const ids = match.participants.map(participant => participant.participantId)
  const teamOf = new Map(
    match.participants.map(participant => [participant.participantId, participant.teamId])
  )
  return {
    participants: match.participants.map(participant => ({
      participantId: participant.participantId,
      teamId: participant.teamId,
      championName: names(participant.championId),
      role: participant.role,
    })),
    minutes: timeline.frames.map(frame => frame.minute),
    gold: timeline.frames.map(frame =>
      ids.map(id => frame.participants.find(item => item.participantId === id)?.totalGold ?? 0)
    ),
    xp: timeline.frames.map(frame =>
      ids.map(id => frame.participants.find(item => item.participantId === id)?.xp ?? 0)
    ),
    teamGoldDiff: timeline.frames.map(frame =>
      frame.participants.reduce(
        (sum, item) =>
          sum + (teamOf.get(item.participantId) === 100 ? item.totalGold : -item.totalGold),
        0
      )
    ),
  }
}

export type WinProbabilityTable = {
  minuteBucket: number
  goldBucket: number
  cells: Map<string, { n: number; wins: number }>
}

/**
 * Empirical P(win | minute, team gold difference) from the population: buckets of
 * 5 minutes × 1 000 gold. An observed frequency, labelled as an estimate in the UI.
 */
export const buildWinProbabilityTable = (
  population: readonly ParticipantGame[]
): WinProbabilityTable => {
  const cells = new Map<string, { n: number; wins: number }>()
  for (const row of population) {
    if (row.role !== 'MIDDLE') continue // one row per team per match is enough
    row.teamGoldDiff.forEach((value, minute) => {
      const key = `${Math.floor(minute / 5)}:${Math.round(value / 1000)}`
      const cell = cells.get(key) ?? { n: 0, wins: 0 }
      cell.n += 1
      if (row.win) cell.wins += 1
      cells.set(key, cell)
    })
  }
  return { minuteBucket: 5, goldBucket: 1000, cells }
}

export const winProbability = (
  table: WinProbabilityTable,
  minute: number,
  teamGoldDiff: number
) => {
  const minuteKey = Math.floor(minute / table.minuteBucket)
  let gold = Math.round(teamGoldDiff / table.goldBucket)
  // Shrink toward 0 until a cell has at least 20 observations.
  for (let step = 0; step < 20; step += 1) {
    const cell = table.cells.get(`${minuteKey}:${gold}`)
    if (cell && cell.n >= 20) return { probability: cell.wins / cell.n, n: cell.n }
    if (gold === 0) break
    gold += gold > 0 ? -1 : 1
  }
  return { probability: 0.5, n: 0 }
}

export type Moment = {
  id: string
  startMs: number
  endMs: number
  kind: 'fight' | 'objective' | 'building'
  label: string
  eventIds: string[]
  teamGoldSwing: number
  winProbabilityBefore: number | null
  winProbabilityAfter: number | null
  leverage: number
}

/**
 * Moment Explorer: kills within 20 s are merged into fights; objectives and towers
 * are their own moments. Leverage = |Δ estimated win probability| of the focus team
 * between the frame before and two frames after the moment.
 */
export const momentExplorer = (
  replay: ReplayData,
  match: RiftMatch,
  timeline: RiftTimeline,
  table: WinProbabilityTable | null,
  focusTeam: TeamId
) => {
  const terrain = goldXpTerrain(match, timeline)
  const sign = focusTeam === 100 ? 1 : -1
  const groups: { kind: Moment['kind']; events: ReplayEvent[] }[] = []
  for (const event of replay.events) {
    const last = groups[groups.length - 1]
    const lastEvent = last?.events[last.events.length - 1]
    if (
      event.type === 'kill' &&
      last?.kind === 'fight' &&
      lastEvent &&
      event.timestampMs - lastEvent.timestampMs <= 20_000
    ) {
      last.events.push(event)
    } else {
      groups.push({
        kind:
          event.type === 'kill' ? 'fight' : event.type === 'objective' ? 'objective' : 'building',
        events: [event],
      })
    }
  }
  const moments: Moment[] = groups.map((group, index) => {
    const startMs = group.events[0]?.timestampMs ?? 0
    const endMs = group.events[group.events.length - 1]?.timestampMs ?? startMs
    const before = Math.max(0, Math.floor(startMs / timeline.frameIntervalMs))
    const after = Math.min(
      terrain.teamGoldDiff.length - 1,
      Math.floor(endMs / timeline.frameIntervalMs) + 2
    )
    const goldBefore = (terrain.teamGoldDiff[before] ?? 0) * sign
    const goldAfter = (terrain.teamGoldDiff[after] ?? 0) * sign
    const pBefore = table ? winProbability(table, before, goldBefore).probability : null
    const pAfter = table ? winProbability(table, after, goldAfter).probability : null
    const kills = group.events.filter(event => event.type === 'kill')
    const label =
      group.kind === 'fight'
        ? kills.length === 1
          ? (kills[0]?.label ?? 'Élimination')
          : `Combat : ${kills.filter(event => event.teamId === focusTeam).length} pour, ${kills.filter(event => event.teamId !== focusTeam).length} contre`
        : (group.events[0]?.label ?? '')
    return {
      id: `${replay.matchId}:m${index}`,
      startMs,
      endMs,
      kind: group.kind,
      label,
      eventIds: group.events.map(event => event.id),
      teamGoldSwing: goldAfter - goldBefore,
      winProbabilityBefore: pBefore,
      winProbabilityAfter: pAfter,
      leverage:
        pBefore !== null && pAfter !== null
          ? Math.abs(pAfter - pBefore)
          : Math.abs(goldAfter - goldBefore) / 10_000,
    }
  })
  return moments
}

export type MatchDna = {
  matchId: string
  traits: { id: string; label: string; value: number; percentile: number | null }[]
}

const matchTraits = (game: ParticipantGame) => {
  const swings = game.teamGoldDiff
    .slice(1)
    .map((value, index) => value - (game.teamGoldDiff[index] ?? 0))
  return [
    {
      id: 'pace',
      label: 'Rythme',
      value: (game.kills + game.deaths + game.assists) / Math.max(1, game.durationMin),
    },
    { id: 'early', label: 'Avance à 10 min', value: game.teamGoldDiff[10] ?? 0 },
    {
      id: 'volatility',
      label: 'Volatilité',
      value: swings.length > 1 ? standardDeviation(swings) : 0,
    },
    { id: 'comeback', label: 'Creux maximal', value: Math.min(0, ...game.teamGoldDiff) },
    { id: 'length', label: 'Durée', value: game.durationMin },
    { id: 'carry', label: 'Part des dégâts', value: game.damageShare },
  ]
}

/** Match DNA: a fingerprint of one game, each trait ranked among the player's games. */
export const matchDna = (
  game: ParticipantGame,
  reference: readonly ParticipantGame[]
): MatchDna => {
  const referenceTraits = reference.map(matchTraits)
  return {
    matchId: game.matchId,
    traits: matchTraits(game).map((trait, index) => {
      const values = referenceTraits.map(traits => traits[index]?.value ?? 0)
      return {
        ...trait,
        percentile: values.length > 0 ? percentileRank(values, trait.value) : null,
      }
    }),
  }
}

export const averageCurve = (
  games: readonly ParticipantGame[],
  pick: (game: ParticipantGame) => number[],
  length = 26
) =>
  Array.from({ length }, (_, minute) => {
    const values = games
      .filter(game => pick(game).length > minute)
      .map(game => pick(game)[minute] ?? 0)
    return values.length > 0 ? mean(values) : null
  })
