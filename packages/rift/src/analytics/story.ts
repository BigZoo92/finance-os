import { mean } from '../core/stats'
/**
 * Museum, Year in the Rift, Data Memories (real records only, computed from the
 * dataset) and the deterministic Storyteller: narratives built from facts with
 * an evidence id on every sentence. No LLM, no invented clip, no invented fact.
 */
import type { ParticipantGame, RiftMatch, RiftTimeline } from '../model'
import { championName, type ChampionNamer } from '../static/champions'

export type Evidence = { kind: 'match' | 'event' | 'frame' | 'stat'; id: string }

export type StorySentence = {
  text: string
  kind: 'observed' | 'computed'
  evidence: Evidence[]
}

export type Record_ = {
  id: string
  label: string
  value: string
  matchId: string
  championId: number
  startedAt: string
}

const kdaOf = (game: ParticipantGame) => (game.kills + game.assists) / Math.max(1, game.deaths)
const fmtMin = (minutes: number) =>
  `${Math.floor(minutes)} min ${String(Math.round((minutes % 1) * 60)).padStart(2, '0')}`

/** Museum records. Each record points to the match that holds it. */
export const museumRecords = (games: readonly ParticipantGame[]): Record_[] => {
  if (games.length === 0) return []
  const best = <T>(
    pick: (game: ParticipantGame) => T,
    compare: (left: T, right: T) => boolean,
    filter: (game: ParticipantGame) => boolean = () => true
  ) => {
    let winner: ParticipantGame | null = null
    for (const game of games) {
      if (!filter(game)) continue
      if (!winner || compare(pick(game), pick(winner))) winner = game
    }
    return winner
  }
  const record = (
    id: string,
    label: string,
    game: ParticipantGame | null,
    value: (game: ParticipantGame) => string
  ): Record_[] =>
    game
      ? [
          {
            id,
            label,
            value: value(game),
            matchId: game.matchId,
            championId: game.championId,
            startedAt: game.startedAt,
          },
        ]
      : []
  return [
    ...record(
      'most-kills',
      'Le plus de kills',
      best(
        game => game.kills,
        (a, b) => a > b
      ),
      game => `${game.kills} kills`
    ),
    ...record(
      'best-kda',
      'Meilleur KDA',
      best(kdaOf, (a, b) => a > b),
      game => `${game.kills}/${game.deaths}/${game.assists}`
    ),
    ...record(
      'longest',
      'Partie la plus longue',
      best(
        game => game.durationMin,
        (a, b) => a > b
      ),
      game => fmtMin(game.durationMin)
    ),
    ...record(
      'fastest-win',
      'Victoire la plus rapide',
      best(
        game => game.durationMin,
        (a, b) => a < b,
        game => game.win
      ),
      game => fmtMin(game.durationMin)
    ),
    ...record(
      'comeback',
      'Plus grande remontée',
      best(
        game => Math.min(0, ...game.teamGoldDiff),
        (a, b) => a < b,
        game => game.win && game.teamGoldDiff.length > 0
      ),
      game => `${Math.round(Math.min(...game.teamGoldDiff)).toLocaleString('fr-FR')} or au plus bas`
    ),
    ...record(
      'farm',
      'Meilleur farm',
      best(
        game => game.cs / game.durationMin,
        (a, b) => a > b
      ),
      game => `${(game.cs / game.durationMin).toFixed(1)} cs/min`
    ),
    ...record(
      'vision',
      'Meilleure vision',
      best(
        game => game.visionScore,
        (a, b) => a > b
      ),
      game => `${game.visionScore} de score de vision`
    ),
  ]
}

export const yearInTheRift = (
  games: readonly ParticipantGame[],
  names: ChampionNamer = championName
) => {
  const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  const champions = new Map<number, { games: number; wins: number }>()
  for (const game of sorted) {
    const entry = champions.get(game.championId) ?? { games: 0, wins: 0 }
    entry.games += 1
    if (game.win) entry.wins += 1
    champions.set(game.championId, entry)
  }
  let streak = 0
  let bestStreak = 0
  let bestStreakEnd: ParticipantGame | null = null
  for (const game of sorted) {
    streak = game.win ? streak + 1 : 0
    if (streak > bestStreak) {
      bestStreak = streak
      bestStreakEnd = game
    }
  }
  const months = new Map<string, { games: number; wins: number }>()
  for (const game of sorted) {
    const key = game.startedAt.slice(0, 7)
    const entry = months.get(key) ?? { games: 0, wins: 0 }
    entry.games += 1
    if (game.win) entry.wins += 1
    months.set(key, entry)
  }
  return {
    games: sorted.length,
    wins: sorted.filter(game => game.win).length,
    hours: Math.round(sorted.reduce((sum, game) => sum + game.durationMin, 0) / 60),
    championsPlayed: champions.size,
    topChampions: [...champions.entries()]
      .sort((left, right) => right[1].games - left[1].games)
      .slice(0, 5)
      .map(([championId, entry]) => ({ championId, name: names(championId), ...entry })),
    longestWinStreak: { length: bestStreak, endedMatchId: bestStreakEnd?.matchId ?? null },
    months: [...months.entries()].map(([month, entry]) => ({ month, ...entry })),
    from: sorted[0]?.startedAt ?? null,
    to: sorted[sorted.length - 1]?.startedAt ?? null,
  }
}

/** Data Memories: milestones that really happened in the dataset. */
export const dataMemories = (
  games: readonly ParticipantGame[],
  names: ChampionNamer = championName
) => {
  const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  const memories: { id: string; label: string; matchId: string; startedAt: string }[] = []
  const first = sorted[0]
  if (first)
    memories.push({
      id: 'first',
      label: `Première partie observée, ${names(first.championId)}`,
      matchId: first.matchId,
      startedAt: first.startedAt,
    })
  for (const milestone of [50, 100, 200, 300]) {
    const game = sorted[milestone - 1]
    if (game)
      memories.push({
        id: `game-${milestone}`,
        label: `${milestone}e partie`,
        matchId: game.matchId,
        startedAt: game.startedAt,
      })
  }
  const firstWins = new Set<number>()
  for (const game of sorted) {
    if (!game.win || firstWins.has(game.championId)) continue
    firstWins.add(game.championId)
    memories.push({
      id: `first-win-${game.championId}`,
      label: `Première victoire avec ${names(game.championId)}`,
      matchId: game.matchId,
      startedAt: game.startedAt,
    })
  }
  let previousPatch: string | null = null
  for (const game of sorted) {
    if (previousPatch !== null && game.patch !== previousPatch) {
      memories.push({
        id: `patch-${game.patch}`,
        label: `Première partie du patch ${game.patch}`,
        matchId: game.matchId,
        startedAt: game.startedAt,
      })
    }
    previousPatch = game.patch
  }
  return memories.sort((left, right) => left.startedAt.localeCompare(right.startedAt))
}

/**
 * Deterministic match narrative. Chapters: lane phase, first blood, objectives,
 * turning point (largest team gold swing between two frames), ending.
 */
export const narrateMatch = (
  match: RiftMatch,
  timeline: RiftTimeline,
  game: ParticipantGame,
  names: ChampionNamer = championName
) => {
  const own = match.participants.find(participant => participant.puuid === game.puuid)
  const chapters: { id: string; title: string; sentences: StorySentence[] }[] = []
  const name = names(game.championId)
  const opponent = game.opponentChampionId === null ? null : names(game.opponentChampionId)

  const lane: StorySentence[] = []
  const gold10 = game.goldDiff[10]
  if (gold10 !== undefined && opponent) {
    lane.push({
      text:
        Math.abs(gold10) < 250
          ? `À 10 minutes, ${name} et ${opponent} sont à égalité d’or.`
          : `À 10 minutes, ${name} ${gold10 > 0 ? 'mène' : 'est en retard'} de ${Math.abs(Math.round(gold10))} or face à ${opponent}.`,
      kind: 'observed',
      evidence: [{ kind: 'frame', id: `${match.matchId}:f10` }],
    })
  }
  chapters.push({ id: 'lane', title: 'Phase de lane', sentences: lane })

  const firstKill = timeline.events.find(event => event.type === 'CHAMPION_KILL')
  if (firstKill && own) {
    const involved =
      firstKill.killerId === own.participantId || firstKill.assistIds.includes(own.participantId)
    const victim = firstKill.victimId === own.participantId
    const killer = match.participants.find(
      participant => participant.participantId === firstKill.killerId
    )
    chapters.push({
      id: 'first-blood',
      title: 'Premier sang',
      sentences: [
        {
          text: `${fmtMin(firstKill.timestampMs / 60_000)} : premier sang pour ${killer ? names(killer.championId) : 'un adversaire'}${
            involved ? ', avec votre participation' : victim ? ', sur vous' : ''
          }.`,
          kind: 'observed',
          evidence: [{ kind: 'event', id: firstKill.id }],
        },
      ],
    })
  }

  const objectives = timeline.events.filter(event => event.type === 'ELITE_MONSTER_KILL')
  const ownObjectives = objectives.filter(event => event.teamId === game.teamId)
  if (objectives.length > 0) {
    chapters.push({
      id: 'objectives',
      title: 'Objectifs',
      sentences: [
        {
          text: `Votre équipe sécurise ${ownObjectives.length} monstre${ownObjectives.length > 1 ? 's' : ''} épique${ownObjectives.length > 1 ? 's' : ''} sur ${objectives.length}.`,
          kind: 'computed',
          evidence: objectives.map(event => ({ kind: 'event' as const, id: event.id })),
        },
      ],
    })
  }

  let turningMinute = 0
  let turningSwing = 0
  game.teamGoldDiff.forEach((value, minute) => {
    if (minute === 0) return
    const swing = value - (game.teamGoldDiff[minute - 1] ?? 0)
    if (Math.abs(swing) > Math.abs(turningSwing)) {
      turningSwing = swing
      turningMinute = minute
    }
  })
  if (turningMinute > 0) {
    const nearby = timeline.events.filter(
      event =>
        (event.type === 'CHAMPION_KILL' || event.type === 'ELITE_MONSTER_KILL') &&
        event.timestampMs > (turningMinute - 1) * timeline.frameIntervalMs &&
        event.timestampMs <= turningMinute * timeline.frameIntervalMs
    )
    chapters.push({
      id: 'turning-point',
      title: 'Point de bascule',
      sentences: [
        {
          text: `Entre ${turningMinute - 1} et ${turningMinute} minutes, l’écart d’or d’équipe varie de ${turningSwing > 0 ? '+' : ''}${Math.round(turningSwing)} or, la plus forte variation de la partie.`,
          kind: 'computed',
          evidence: [
            { kind: 'frame', id: `${match.matchId}:f${turningMinute}` },
            ...nearby.map(event => ({ kind: 'event' as const, id: event.id })),
          ],
        },
      ],
    })
  }

  chapters.push({
    id: 'ending',
    title: 'Dénouement',
    sentences: [
      {
        text: `${game.win ? 'Victoire' : 'Défaite'} en ${fmtMin(game.durationMin)}, ${game.kills}/${game.deaths}/${game.assists} sur ${name}.`,
        kind: 'observed',
        evidence: [{ kind: 'match', id: match.matchId }],
      },
    ],
  })
  return { matchId: match.matchId, generator: 'deterministic' as const, chapters }
}

/** Personal documentary: one chapter per patch, facts only, evidence on each line. */
export const seasonDocumentary = (
  games: readonly ParticipantGame[],
  names: ChampionNamer = championName
) => {
  const byPatch = new Map<string, ParticipantGame[]>()
  for (const game of [...games].sort((left, right) =>
    left.startedAt.localeCompare(right.startedAt)
  )) {
    const list = byPatch.get(game.patch) ?? []
    list.push(game)
    byPatch.set(game.patch, list)
  }
  return [...byPatch.entries()].map(([patch, list]) => {
    const wins = list.filter(game => game.win).length
    const counts = new Map<number, number>()
    for (const game of list) counts.set(game.championId, (counts.get(game.championId) ?? 0) + 1)
    const [topChampion, topCount] = [...counts.entries()].sort(
      (left, right) => right[1] - left[1]
    )[0] ?? [0, 0]
    const bestGame = [...list].sort((left, right) => kdaOf(right) - kdaOf(left))[0]
    const sentences: StorySentence[] = [
      {
        text: `Patch ${patch} : ${list.length} parties, ${wins} victoires (${Math.round((wins / list.length) * 100)} %).`,
        kind: 'computed',
        evidence: list.map(game => ({ kind: 'match' as const, id: game.matchId })),
      },
      {
        text: `Champion le plus joué : ${names(topChampion)} (${topCount} parties).`,
        kind: 'computed',
        evidence: list
          .filter(game => game.championId === topChampion)
          .map(game => ({ kind: 'match' as const, id: game.matchId })),
      },
    ]
    if (bestGame) {
      sentences.push({
        text: `Partie phare : ${bestGame.kills}/${bestGame.deaths}/${bestGame.assists} sur ${names(bestGame.championId)}.`,
        kind: 'observed',
        evidence: [{ kind: 'match', id: bestGame.matchId }],
      })
    }
    sentences.push({
      text: `CS par minute moyen : ${mean(list.map(game => game.cs / game.durationMin)).toFixed(1)}.`,
      kind: 'computed',
      evidence: [{ kind: 'stat', id: `cs-per-min:${patch}` }],
    })
    return { patch, title: `Chapitre ${patch}`, sentences }
  })
}
