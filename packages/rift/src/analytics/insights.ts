import { compareProportions, type Interval, MIN_N, wilsonInterval } from '../core/stats'
/**
 * Proactive insights (user-controlled) and Duo Intelligence (consent only).
 * Insights are derived from detected patterns, personal patch impact, meta weather
 * on the player's champions and quest progress. Preferences mute categories and
 * set a minimum strength. Every insight links to its evidence and next actions
 * (matches, replay, comparison, coach question, quest): the continuity loop.
 */
import type { ParticipantGame, RiftMatch } from '../model'
import { championName, type ChampionNamer } from '../static/champions'
import type { CoachQuestionId } from './coach'
import { metaWeather, personalPatchImpact } from './meta'
import type { MetricId } from './metrics'
import { detectPatterns } from './patterns'

export type InsightCategory = 'pattern' | 'patch' | 'meta' | 'progress'

export type Insight = {
  id: string
  category: InsightCategory
  title: string
  body: string
  strength: 'low' | 'medium' | 'high'
  n: number
  evidenceMatchIds: string[]
  links: {
    replayMatchId: string | null
    comparison: { left: string; right: string } | null
    coachQuestion: CoachQuestionId | null
    questMetric: MetricId | null
  }
}

export type InsightPreferences = {
  mutedCategories: InsightCategory[]
  minStrength: 'low' | 'medium' | 'high'
}

export const DEFAULT_INSIGHT_PREFERENCES: InsightPreferences = {
  mutedCategories: [],
  minStrength: 'medium',
}

const STRENGTH_ORDER = { low: 0, medium: 1, high: 2 } as const

const pct = (value: number) => `${Math.round(value * 100)} %`

export const generateInsights = (
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[],
  patches: readonly string[]
): Insight[] => {
  const insights: Insight[] = []
  const patterns = detectPatterns(games)
  for (const pattern of patterns.patterns.filter(item => item.detected)) {
    const strength =
      Math.abs(pattern.comparison.effectSize) >= 0.5
        ? 'high'
        : Math.abs(pattern.comparison.effectSize) >= 0.2
          ? 'medium'
          : 'low'
    insights.push({
      id: `pattern:${pattern.id}`,
      category: 'pattern',
      title: pattern.label,
      body: `${pattern.groupLabel} : ${pct(pattern.comparison.p1)} de victoires contre ${pct(pattern.comparison.p2)}. q = ${pattern.qValue.toFixed(3)}.`,
      strength,
      n: pattern.comparison.n1 + pattern.comparison.n2,
      evidenceMatchIds: pattern.groupMatchIds.slice(0, 20),
      links: {
        replayMatchId: pattern.groupMatchIds[pattern.groupMatchIds.length - 1] ?? null,
        comparison: { left: pattern.groupLabel, right: pattern.restLabel },
        coachQuestion:
          pattern.family === 'session' || pattern.family === 'tilt' ? 'tilt' : 'improvement-axes',
        questMetric: pattern.family === 'session' ? 'deathsPer10' : null,
      },
    })
  }

  const playedPatches = patches.filter(patch => games.some(game => game.patch === patch))
  for (let index = 1; index < playedPatches.length; index += 1) {
    const impact = personalPatchImpact(games, playedPatches[index - 1]!, playedPatches[index]!)
    if (impact.winRate.status === 'ok' && impact.winRate.pValue < 0.05) {
      insights.push({
        id: `patch:${impact.postPatch}`,
        category: 'patch',
        title: `Patch ${impact.postPatch}`,
        body: `Taux de victoire ${impact.winRate.difference > 0 ? 'en hausse' : 'en baisse'} de ${Math.abs(Math.round(impact.winRate.difference * 100))} points par rapport à ${impact.prePatch}.`,
        strength: 'medium',
        n: impact.winRate.n1 + impact.winRate.n2,
        evidenceMatchIds: games
          .filter(game => game.patch === impact.postPatch)
          .map(game => game.matchId)
          .slice(0, 20),
        links: {
          replayMatchId: null,
          comparison: { left: impact.postPatch, right: impact.prePatch },
          coachQuestion: 'improvement-axes',
          questMetric: null,
        },
      })
    }
  }

  const last = playedPatches[playedPatches.length - 1]
  const previous = playedPatches[playedPatches.length - 2]
  if (last && previous) {
    const pool = new Set(games.map(game => game.championId))
    const weather = metaWeather(population, previous, last)
    for (const row of weather.rows.filter(
      item => pool.has(item.championId) && (item.label === 'rising' || item.label === 'falling')
    )) {
      insights.push({
        id: `meta:${row.championId}:${last}`,
        category: 'meta',
        title: `${row.name} ${row.label === 'rising' ? 'monte' : 'baisse'} sur ${last}`,
        body: `${pct(row.previous.winRate)} vers ${pct(row.current.winRate)} dans la population de référence (q = ${row.qValue.toFixed(3)}).`,
        strength: 'medium',
        n: row.previous.games + row.current.games,
        evidenceMatchIds: [],
        links: {
          replayMatchId: null,
          comparison: { left: last, right: previous },
          coachQuestion: 'why-losing-champion',
          questMetric: null,
        },
      })
    }
  }
  return insights
}

export const applyInsightPreferences = (
  insights: readonly Insight[],
  preferences: InsightPreferences
) =>
  insights.filter(
    insight =>
      !preferences.mutedCategories.includes(insight.category) &&
      STRENGTH_ORDER[insight.strength] >= STRENGTH_ORDER[preferences.minStrength]
  )

export type DuoStats = {
  partnerPuuid: string
  partnerLabel: string
  games: number
  wins: number
  winRate: number
  wilson: Interval
  withoutPartner: { games: number; winRate: number }
  comparison: ReturnType<typeof compareProportions>
  championPairs: {
    ownChampionId: number
    partnerChampionId: number
    name: string
    games: number
    wins: number
  }[]
  matchIds: string[]
}

/**
 * Duo Intelligence. Only partners listed in `consentedPuuids` are analysed; every
 * other teammate is ignored entirely (never listed, never aggregated by identity).
 */
export const duoStats = (
  matches: readonly RiftMatch[],
  ownerPuuid: string,
  consentedPuuids: readonly string[],
  labels: Readonly<Record<string, string>> = {},
  names: ChampionNamer = championName
): DuoStats[] => {
  const consented = new Set(consentedPuuids)
  const byPartner = new Map<
    string,
    {
      together: RiftMatch[]
      pairs: Map<string, { own: number; partner: number; games: number; wins: number }>
    }
  >()
  const ownGames = matches.filter(match =>
    match.participants.some(participant => participant.puuid === ownerPuuid)
  )
  for (const match of ownGames) {
    const own = match.participants.find(participant => participant.puuid === ownerPuuid)!
    for (const participant of match.participants) {
      if (
        participant.puuid === ownerPuuid ||
        participant.teamId !== own.teamId ||
        !consented.has(participant.puuid)
      )
        continue
      const entry = byPartner.get(participant.puuid) ?? {
        together: [] as RiftMatch[],
        pairs: new Map(),
      }
      entry.together.push(match)
      const key = `${own.championId}:${participant.championId}`
      const pair = entry.pairs.get(key) ?? {
        own: own.championId,
        partner: participant.championId,
        games: 0,
        wins: 0,
      }
      pair.games += 1
      if (own.win) pair.wins += 1
      entry.pairs.set(key, pair)
      byPartner.set(participant.puuid, entry)
    }
  }
  return [...byPartner.entries()].map(([partnerPuuid, entry]) => {
    const winsTogether = entry.together.filter(
      match => match.participants.find(p => p.puuid === ownerPuuid)?.win
    ).length
    const togetherIds = new Set(entry.together.map(match => match.matchId))
    const without = ownGames.filter(match => !togetherIds.has(match.matchId))
    const winsWithout = without.filter(
      match => match.participants.find(p => p.puuid === ownerPuuid)?.win
    ).length
    return {
      partnerPuuid,
      partnerLabel: labels[partnerPuuid] ?? 'Partenaire de duo',
      games: entry.together.length,
      wins: winsTogether,
      winRate: winsTogether / entry.together.length,
      wilson: wilsonInterval(winsTogether, entry.together.length),
      withoutPartner: {
        games: without.length,
        winRate: without.length > 0 ? winsWithout / without.length : 0,
      },
      comparison: compareProportions(
        winsTogether,
        entry.together.length,
        winsWithout,
        without.length,
        MIN_N.comparison
      ),
      championPairs: [...entry.pairs.values()]
        .sort((left, right) => right.games - left.games)
        .map(pair => ({
          ownChampionId: pair.own,
          partnerChampionId: pair.partner,
          name: `${names(pair.own)} et ${names(pair.partner)}`,
          games: pair.games,
          wins: pair.wins,
        })),
      matchIds: entry.together.map(match => match.matchId),
    }
  })
}
