/**
 * Allowlist projections (contract §2): every public DTO is built field by field
 * from analysis results. No puuid, no other player's Riot ID, no owner-private
 * field (notes, preferences, settings) can reach these objects. Owner-private
 * data is added only by owner routes, outside these builders.
 */
import {
  buildChampionSpace,
  championGalaxy,
  championSoulmates,
  matchupStats,
  poolLab,
  similarChampions,
  synergyStats,
} from '../analytics/champions'
import { askCoach, COACH_QUESTIONS, type CoachQuestionId } from '../analytics/coach'
import {
  applyInsightPreferences,
  DEFAULT_INSIGHT_PREFERENCES,
  duoStats,
  generateInsights,
  type InsightPreferences,
} from '../analytics/insights'
import {
  ecosystemGraph,
  gameArchetypes,
  type NotebookQuery,
  runNotebookQuery,
  similarGames,
  trajectoryClusters,
} from '../analytics/lab'
import {
  buildExplorer,
  metaAnomalies,
  metaGenome,
  metaTable,
  metaWeather,
  patchImpactAll,
  patchTimeMachine,
  personalPatchImpact,
} from '../analytics/meta'
import { METRICS } from '../analytics/metrics'
import { detectPatterns } from '../analytics/patterns'
import { computeDnaEvolution, computePlayerDna, indexPopulation } from '../analytics/player-dna'
import { generateQuests, masteryTree } from '../analytics/progression'
import {
  buildReplay,
  buildWinProbabilityTable,
  goldXpTerrain,
  type HeatmapKind,
  heatmap,
  matchDna,
  momentExplorer,
} from '../analytics/replay'
import {
  dataMemories,
  museumRecords,
  narrateMatch,
  seasonDocumentary,
  yearInTheRift,
} from '../analytics/story'
import { findTwins, multiverse } from '../analytics/twin'
import { mean, wilsonInterval } from '../core/stats'
import type { ParticipantGame } from '../model'
import {
  type ChampionNamer,
  championById,
  createChampionNamer,
  type Role,
  ROLES,
} from '../static/champions'
import { type RankTier, RIOT_LEGAL_NOTICE_EN } from '../static/index'
import { itemName, keystoneName } from '../static/items'
import { buildRiftStory } from '../story/index'
import type { RiftDataset } from './dataset'
import { coarsenForPublication } from './pseudonymize'

/** What a response carries: public scope (published or showcase) or the owner's private scope. */
export type RiftProvenance = 'published' | 'showcase' | 'private'

export type SourceDescriptor = {
  kind: 'synthetic' | 'riot'
  label: string
  from: string | null
  to: string | null
  games: number
  populationGames: number
  populationLabel: string
  notice: string
}

const r1 = (value: number) => Math.round(value * 10) / 10
const r3 = (value: number) => Math.round(value * 1000) / 1000

export const toPublicGame = (game: ParticipantGame, names: ChampionNamer) => ({
  matchId: game.matchId,
  startedAt: game.startedAt,
  patch: game.patch,
  durationMin: r1(game.durationMin),
  win: game.win,
  role: game.role,
  championId: game.championId,
  championName: names(game.championId),
  opponentChampionId: game.opponentChampionId,
  opponentName: game.opponentChampionId === null ? null : names(game.opponentChampionId),
  kills: game.kills,
  deaths: game.deaths,
  assists: game.assists,
  cs: game.cs,
  csPerMin: r1(game.cs / Math.max(1, game.durationMin)),
  gold: game.gold,
  visionScore: game.visionScore,
  killParticipation: r3(game.killParticipation),
  damageShare: r3(game.damageShare),
  goldDiff10: game.goldDiff.length > 10 ? (game.goldDiff[10] ?? null) : null,
  goldDiff15: game.goldDiff.length > 15 ? (game.goldDiff[15] ?? null) : null,
  sessionIndex: game.sessionIndex,
  keystone:
    game.keystone === null ? null : { id: game.keystone, name: keystoneName(game.keystone) },
  items: game.items.map(id => ({ id, name: itemName(id) })),
})
export type PublicGame = ReturnType<typeof toPublicGame>

const memoize = () => {
  const cache = new Map<string, unknown>()
  return <T>(key: string, compute: () => T): T => {
    if (cache.has(key)) return cache.get(key) as T
    const value = compute()
    cache.set(key, value)
    return value
  }
}

export type GamesQuery = {
  championId?: number
  role?: Role
  patch?: string
  result?: 'win' | 'loss'
  limit?: number
  offset?: number
}

/** Ascending by start then reversed: same-day ties of published games keep exact order. */
const newestFirst = (rows: readonly ParticipantGame[]) =>
  [...rows].sort((left, right) => left.startedAt.localeCompare(right.startedAt)).reverse()

export const createRiftViews = (input: RiftDataset, provenance: RiftProvenance) => {
  // Published projections never pin a match in time (see `coarsenForPublication`).
  const dataset = provenance === 'published' ? coarsenForPublication(input) : input
  const memo = memoize()
  const names = createChampionNamer(input.championNames)
  const games = dataset.playerGames
  const population = dataset.population
  const space = () => memo('space', () => buildChampionSpace(population, undefined, names))
  const popIndex = () => memo('popIndex', () => indexPopulation(population))
  const winTable = () => memo('winTable', () => buildWinProbabilityTable(population))
  const patterns = () => memo('patterns', () => detectPatterns(games, {}, names))
  const dna = () => memo('dna', () => computePlayerDna(games, population, popIndex()))
  const insights = () =>
    memo('insights', () => generateInsights(games, population, dataset.patches))
  const quests = () =>
    memo('quests', () =>
      generateQuests(games, population, { startIndex: Math.max(0, games.length - 10) })
    )
  const tree = () => memo('tree', () => masteryTree(games, population))
  const gameById = new Map(games.map(game => [game.matchId, game]))
  const matchById = new Map(dataset.matches.map(match => [match.matchId, match]))
  const mainRole = (): Role => {
    const counts = new Map<Role, number>()
    for (const game of games) counts.set(game.role, (counts.get(game.role) ?? 0) + 1)
    return [...counts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? 'MIDDLE'
  }

  const source = (): SourceDescriptor => {
    const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
    return {
      kind: dataset.source === 'showcase' ? 'synthetic' : 'riot',
      label:
        dataset.source === 'showcase'
          ? 'Vitrine synthétique, joueur fictif'
          : 'Parties collectées via l’API Riot',
      from: sorted[0]?.startedAt ?? null,
      to: sorted[sorted.length - 1]?.startedAt ?? null,
      games: games.length,
      populationGames: population.length,
      populationLabel:
        dataset.source === 'showcase'
          ? 'Population synthétique étiquetée (rangs fictifs)'
          : 'Participants des parties collectées, agrégés',
      notice: RIOT_LEGAL_NOTICE_EN,
    }
  }

  const envelope = <T extends object>(body: T) => ({ provenance, source: source(), ...body })

  const championTable = (rows: readonly ParticipantGame[]) => {
    const groups = new Map<number, ParticipantGame[]>()
    for (const game of rows)
      groups.set(game.championId, [...(groups.get(game.championId) ?? []), game])
    return [...groups.entries()]
      .map(([championId, list]) => {
        const wins = list.filter(game => game.win).length
        return {
          championId,
          name: names(championId),
          tags: championById(championId)?.tags ?? [],
          games: list.length,
          wins,
          winRate: r3(wins / list.length),
          wilson: wilsonInterval(wins, list.length),
          kda: r1(mean(list.map(game => (game.kills + game.assists) / Math.max(1, game.deaths)))),
          csPerMin: r1(mean(list.map(game => game.cs / Math.max(1, game.durationMin)))),
        }
      })
      .sort((left, right) => right.games - left.games)
  }

  return {
    source,

    story: () =>
      memo('story', () => ({
        provenance,
        ...buildRiftStory(dataset, { names, notice: RIOT_LEGAL_NOTICE_EN }),
      })),

    overview: () =>
      memo('overview', () => {
        const sorted = newestFirst(games)
        const wins = games.filter(game => game.win).length
        const solo = dataset.ranks.find(rank => rank.queueType === 'RANKED_SOLO_5x5') ?? null
        return envelope({
          profile: {
            displayName: `${dataset.account.gameName}#${dataset.account.tagLine}`,
            rank: solo
              ? {
                  tier: solo.tier,
                  division: solo.division,
                  leaguePoints: solo.leaguePoints,
                  wins: solo.wins,
                  losses: solo.losses,
                }
              : null,
            mainRole: mainRole(),
          },
          summary: {
            games: games.length,
            wins,
            winRate: games.length > 0 ? r3(wins / games.length) : null,
            wilson: wilsonInterval(wins, games.length),
            kda:
              games.length > 0
                ? r1(
                    mean(games.map(game => (game.kills + game.assists) / Math.max(1, game.deaths)))
                  )
                : null,
            csPerMin:
              games.length > 0
                ? r1(mean(games.map(game => game.cs / Math.max(1, game.durationMin))))
                : null,
          },
          form: sorted
            .slice(0, 20)
            .map(game => ({ matchId: game.matchId, win: game.win, championId: game.championId })),
          recent: sorted.slice(0, 12).map(game => toPublicGame(game, names)),
          topChampions: championTable(games).slice(0, 5),
          dna: dna().dimensions.map(dimension => ({
            id: dimension.id,
            label: dimension.label,
            score: dimension.score,
            n: dimension.n,
            confidence: dimension.confidence,
            status: dimension.status,
          })),
          insights: applyInsightPreferences(insights(), DEFAULT_INSIGHT_PREFERENCES).slice(0, 4),
          quests: quests().quests.map(quest => ({
            id: quest.id,
            title: quest.title,
            difficulty: quest.difficulty,
            progress: quest.progress,
          })),
        })
      }),

    games: (query: GamesQuery) => {
      const filtered = newestFirst(
        games.filter(
          game =>
            (query.championId === undefined || game.championId === query.championId) &&
            (query.role === undefined || game.role === query.role) &&
            (query.patch === undefined || game.patch === query.patch) &&
            (query.result === undefined || game.win === (query.result === 'win'))
        )
      )
      const offset = query.offset ?? 0
      const limit = Math.min(query.limit ?? 50, 100)
      return envelope({
        total: filtered.length,
        offset,
        limit,
        items: filtered.slice(offset, offset + limit).map(game => toPublicGame(game, names)),
        facets: {
          patches: dataset.patches,
          roles: ROLES.filter(role => games.some(game => game.role === role)),
          champions: championTable(games).map(row => ({
            championId: row.championId,
            name: row.name,
            games: row.games,
          })),
        },
      })
    },

    game: (matchId: string, minute = 10) => {
      const game = gameById.get(matchId)
      const match = matchById.get(matchId)
      const timeline = dataset.timelines.get(matchId)
      if (!game || !match) return null
      const replay = timeline ? buildReplay(match, timeline, dataset.account.puuid, names) : null
      const safeMinute = Math.max(1, Math.min(minute, Math.max(1, game.goldDiff.length - 2)))
      return envelope({
        game: toPublicGame(game, names),
        participants: match.participants.map(participant => ({
          participantId: participant.participantId,
          teamId: participant.teamId,
          role: participant.role,
          championId: participant.championId,
          championName: names(participant.championId),
          kills: participant.kills,
          deaths: participant.deaths,
          assists: participant.assists,
          cs: participant.cs,
          gold: participant.goldEarned,
          items: participant.items.map(id => ({ id, name: itemName(id) })),
          isFocus: participant.puuid === dataset.account.puuid,
        })),
        teams: match.teams.map(team => ({
          teamId: team.teamId,
          win: team.win,
          dragons: team.dragons,
          barons: team.barons,
          heralds: team.heralds,
          towers: team.towers,
          bans: team.bans.map(id => ({ championId: id, name: names(id) })),
        })),
        replay,
        terrain: timeline ? goldXpTerrain(match, timeline, names) : null,
        moments:
          replay && timeline
            ? momentExplorer(replay, match, timeline, winTable(), game.teamId)
                .sort((left, right) => right.leverage - left.leverage)
                .slice(0, 10)
            : [],
        story: timeline ? narrateMatch(match, timeline, game, names) : null,
        matchDna: matchDna(game, games),
        similar: similarGames(game, games, 5).map(item => ({
          matchId: item.matchId,
          championName: names(item.championId),
          win: item.win,
          distance: Math.round(item.distance),
          curve: item.curve,
        })),
        twin: { ...findTwins(game, safeMinute, population), twinMatchIds: [] as string[] },
        multiverse: multiverse(game, safeMinute, population),
        timelineNote:
          'Une frame par minute et des événements horodatés. Ce n’est pas une vidéo : entre deux frames, les positions sont interpolées.',
      })
    },

    identity: () =>
      memo('identity', () =>
        envelope({
          dna: dna(),
          evolution: {
            byPatch: computeDnaEvolution(games, population, { by: 'patch' }),
            byBlock: computeDnaEvolution(games, population, { by: 'block', blockSize: 50 }),
          },
          archetypes: gameArchetypes(games),
          masteryTree: tree(),
        })
      ),

    champions: (role?: Role) =>
      memo(`champions:${role ?? ''}`, () => {
        const selectedRole = role ?? mainRole()
        const galaxy = championGalaxy(space())
        const table = championTable(games)
        const masteries = dataset.masteries.map(mastery => {
          const row = table.find(item => item.championId === mastery.championId)
          return {
            championId: mastery.championId,
            name: names(mastery.championId),
            level: mastery.championLevel,
            points: mastery.championPoints,
            lastPlayTime: mastery.lastPlayTime,
            games: row?.games ?? 0,
            winRate: row?.winRate ?? null,
          }
        })
        return envelope({
          role: selectedRole,
          galaxy,
          personal: table,
          soulmates: championSoulmates(space(), games),
          poolLab: poolLab(population, games, selectedRole, space(), {}, names),
          masteries,
          method: space().method,
        })
      }),

    champion: (championId: number) =>
      memo(`champion:${championId}`, () => {
        const profile = space().profiles.find(item => item.championId === championId)
        const own = games.filter(game => game.championId === championId)
        const role = championById(championId)?.roles[0] ?? mainRole()
        return envelope({
          championId,
          name: names(championId),
          tags: championById(championId)?.tags ?? [],
          profile: profile
            ? {
                n: profile.n,
                winRate: r3(profile.winRate),
                raw: profile.raw,
                vector: profile.vector.map(r3),
              }
            : null,
          similar: similarChampions(space(), championId, 6),
          matchups: matchupStats(population, championId, undefined, names).slice(0, 12),
          personalMatchups: matchupStats(own, championId, 5, names).slice(0, 12),
          synergies:
            role === 'BOTTOM' || role === 'UTILITY'
              ? synergyStats(population, championId, undefined, names).slice(0, 8)
              : [],
          builds: buildExplorer(population, { championId }).builds.slice(0, 8),
          timeMachine: patchTimeMachine(
            population,
            dataset.patches,
            row => row.championId === championId
          ),
          personalTimeMachine: patchTimeMachine(own, dataset.patches, () => true),
          personal: championTable(own)[0] ?? null,
        })
      }),

    meta: (filter: { patch?: string; rankTier?: RankTier; role?: Role }) =>
      memo(`meta:${filter.patch ?? ''}:${filter.rankTier ?? ''}:${filter.role ?? ''}`, () => {
        const patch = filter.patch ?? dataset.patches[dataset.patches.length - 1] ?? null
        const index = patch ? dataset.patches.indexOf(patch) : -1
        const previous = index > 0 ? (dataset.patches[index - 1] ?? null) : null
        const scope = {
          ...(filter.rankTier ? { rankTier: filter.rankTier } : {}),
          ...(filter.role ? { role: filter.role } : {}),
        }
        const tiers = [
          ...new Set(
            population.map(row => row.rankTier).filter((tier): tier is RankTier => tier !== null)
          ),
        ]
        return envelope({
          patch,
          previousPatch: previous,
          filter: scope,
          patches: dataset.patches,
          tiers,
          table: patch
            ? metaTable(population, { ...scope, patch }, dataset.populationBans, names).slice(0, 40)
            : [],
          weather: patch && previous ? metaWeather(population, previous, patch, scope) : null,
          genome: metaGenome(population, space(), dataset.patches, filter.role),
          anomalies: metaAnomalies(population, dataset.patches, {}, names),
          populationN: population.length,
        })
      }),

    builds: (filter: { championId?: number; role?: Role; patch?: string }) =>
      envelope({
        filter,
        ...buildExplorer(population, filter),
      }),

    patches: () =>
      memo('patches', () => {
        const boundaries = dataset.patches
          .slice(1)
          .map((patch, index) => ({ pre: dataset.patches[index]!, post: patch }))
        return envelope({
          patches: dataset.patches,
          shockwaves: boundaries.map(boundary => ({
            ...boundary,
            champions: patchImpactAll(population, boundary.pre, boundary.post, names).slice(0, 10),
          })),
          personal: boundaries.map(boundary =>
            personalPatchImpact(games, boundary.pre, boundary.post)
          ),
          personalTimeMachine: {
            winRate: patchTimeMachine(games, dataset.patches, () => true),
            csPerMin: patchTimeMachine(games, dataset.patches, () => true, 'csPerMin'),
            goldDiff15: patchTimeMachine(games, dataset.patches, () => true, 'goldDiff15'),
          },
        })
      }),

    discoveries: (preferences: InsightPreferences = DEFAULT_INSIGHT_PREFERENCES) =>
      envelope({
        patterns: patterns(),
        insights: applyInsightPreferences(insights(), preferences),
        allInsightsCount: insights().length,
        preferences,
        coachQuestions: COACH_QUESTIONS,
      }),

    coach: (questionId: CoachQuestionId, championId?: number) =>
      envelope({
        answer: askCoach(
          questionId,
          games,
          population,
          championId === undefined ? {} : { championId },
          names
        ),
      }),

    progression: () =>
      memo('progression', () =>
        envelope({
          quests: quests(),
          masteryTree: tree(),
          questMetrics: Object.values(METRICS).map(metric => ({
            id: metric.id,
            label: metric.label,
            unit: metric.unit,
          })),
        })
      ),

    museum: () =>
      memo('museum', () =>
        envelope({
          records: museumRecords(games),
          year: yearInTheRift(games, names),
          memories: dataMemories(games, names),
          documentary: seasonDocumentary(games, names),
          storyteller: { generator: 'deterministic' as const, llm: 'disabled' as const },
        })
      ),

    lab: () =>
      memo('lab', () => {
        const sorted = [...games].sort((left, right) =>
          left.startedAt.localeCompare(right.startedAt)
        )
        return envelope({
          trajectories: trajectoryClusters(games),
          archetypes: gameArchetypes(games),
          ecosystem: (() => {
            const graph = ecosystemGraph(population, undefined, names)
            return { ...graph, edges: graph.edges.slice(0, 60) }
          })(),
          anomalies: metaAnomalies(population, dataset.patches, {}, names),
          nebula: sorted.map(game => ({
            matchId: game.matchId,
            championId: game.championId,
            win: game.win,
            goldDiff15: game.goldDiff.length > 15 ? (game.goldDiff[15] ?? 0) : null,
            csPerMin: r1(game.cs / Math.max(1, game.durationMin)),
            killParticipation: r3(game.killParticipation),
            patch: game.patch,
          })),
          ocean: sorted.map((game, index) => ({
            index,
            matchId: game.matchId,
            startedAt: game.startedAt,
            win: game.win,
            kda: r1((game.kills + game.assists) / Math.max(1, game.deaths)),
            goldDiff15: game.goldDiff.length > 15 ? (game.goldDiff[15] ?? 0) : null,
          })),
          wormhole: computeDnaEvolution(games, population, { by: 'patch' }),
          notebookPresets: NOTEBOOK_PRESETS.map(query => ({
            query,
            result: runNotebookQuery(games, query),
          })),
        })
      }),

    notebook: (query: NotebookQuery) => envelope({ result: runNotebookQuery(games, query) }),

    similar: (matchId: string) => {
      const game = gameById.get(matchId)
      if (!game) return null
      return envelope({
        matchId,
        items: similarGames(game, games, 8).map(item => ({
          matchId: item.matchId,
          championName: names(item.championId),
          win: item.win,
          distance: Math.round(item.distance),
          curve: item.curve,
        })),
      })
    },

    heatmap: (kind: HeatmapKind, championId?: number) =>
      memo(`heatmap:${kind}:${championId ?? ''}`, () => {
        const scoped = games
          .filter(game => championId === undefined || game.championId === championId)
          .slice(-120)
        const replays = scoped.flatMap(game => {
          const match = matchById.get(game.matchId)
          const timeline = dataset.timelines.get(game.matchId)
          return match && timeline
            ? [buildReplay(match, timeline, dataset.account.puuid, names)]
            : []
        })
        return envelope({
          championId: championId ?? null,
          games: replays.length,
          map: heatmap(replays, kind, { size: 32 }),
        })
      }),

    duo: () =>
      memo('duo', () =>
        envelope({
          consentRequired: true,
          partners: duoStats(
            dataset.matches,
            dataset.account.puuid,
            dataset.consentedDuoPuuids,
            dataset.duoLabels,
            names
          ).map(stats => ({
            partnerLabel: stats.partnerLabel,
            games: stats.games,
            wins: stats.wins,
            winRate: r3(stats.winRate),
            wilson: stats.wilson,
            withoutPartner: stats.withoutPartner,
            comparison: stats.comparison,
            championPairs: stats.championPairs,
            matchIds: stats.matchIds,
          })),
        })
      ),
  }
}

export type RiftViews = ReturnType<typeof createRiftViews>

export const NOTEBOOK_PRESETS: readonly NotebookQuery[] = [
  {
    title: 'Fin de session contre début de session',
    metric: 'winRate',
    left: { minSessionIndex: 3 },
    right: { maxSessionIndex: 2 },
  },
  {
    title: 'Farm en parties longues contre courtes',
    metric: 'csPerMin',
    left: { minDurationMin: 32 },
    right: { maxDurationMin: 25 },
  },
  {
    title: 'Écart d’or à 15 min, Mid contre Jungle',
    metric: 'goldDiff15',
    left: { role: 'MIDDLE' },
    right: { role: 'JUNGLE' },
  },
]
