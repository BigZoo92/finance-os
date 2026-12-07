/**
 * Known-truth tests: the synthetic showcase plants documented effects (see
 * showcase/dataset.ts); each analysis must recover the planted ones and must
 * not flag the null controls.
 */
import { describe, expect, it } from 'bun:test'
import {
  getShowcaseDataset,
  SHOWCASE_DUO_CONSENTED,
  SHOWCASE_DUO_NOT_CONSENTED,
  SHOWCASE_PLAYER,
} from '../showcase/dataset'
import { championById } from '../static/champions'
import { SHOWCASE_PATCHES } from '../static/index'
import {
  buildChampionSpace,
  championGalaxy,
  championSoulmates,
  poolLab,
  similarChampions,
} from './champions'
import { askCoach } from './coach'
import { applyInsightPreferences, duoStats, generateInsights } from './insights'
import { ecosystemGraph, runNotebookQuery, similarGames, trajectoryClusters } from './lab'
import {
  buildExplorer,
  metaAnomalies,
  metaTable,
  metaWeather,
  patchImpact,
  personalPatchImpact,
} from './meta'
import { detectPatterns } from './patterns'
import { computeDnaEvolution, computePlayerDna } from './player-dna'
import { generateQuests, masteryTree } from './progression'
import {
  buildReplay,
  buildWinProbabilityTable,
  heatmap,
  momentExplorer,
  positionsAt,
} from './replay'
import { dataMemories, museumRecords, narrateMatch, seasonDocumentary } from './story'
import { findTwins, multiverse } from './twin'

const data = getShowcaseDataset()
const games = data.playerGames
const population = data.population

describe('showcase dataset', () => {
  it('flows ~300 Riot-shaped games through the normalizer without rejection', () => {
    expect(games.length).toBe(300)
    expect(data.rejectedPayloads).toBe(0)
    expect(data.timelines.size).toBe(300)
    expect(population.length).toBe(20_000)
    expect(new Set(games.map(game => game.patch)).size).toBe(SHOWCASE_PATCHES.length)
    expect(new Set(games.map(game => game.role)).size).toBeGreaterThanOrEqual(3)
  })

  it('assigns sessions with 1-based indexes', () => {
    expect(games.every(game => (game.sessionIndex ?? 0) >= 1)).toBe(true)
    expect(games.some(game => (game.sessionIndex ?? 0) >= 4)).toBe(true)
  })

  it('reports the official rank only from League-V4', () => {
    expect(data.ranks[0]).toMatchObject({ tier: 'EMERALD', queueType: 'RANKED_SOLO_5x5' })
  })
})

describe('Pattern Detector', () => {
  const result = detectPatterns(games)
  const byId = new Map(result.patterns.map(pattern => [pattern.id, pattern]))

  it('recovers the planted session fatigue', () => {
    const session = byId.get('session-late')!
    expect(session.detected).toBe(true)
    expect(session.comparison.difference).toBeLessThan(0)
  })

  it('recovers the planted Zed matchup', () => {
    const zed = byId.get('matchup-238')
    expect(zed?.comparison.difference).toBeLessThan(0)
  })

  it('does not flag the null control (side of the map)', () => {
    expect(byId.get('blue-side')?.detected).toBe(false)
  })

  it('corrects for multiple comparisons', () => {
    for (const pattern of result.patterns)
      expect(pattern.qValue).toBeGreaterThanOrEqual(pattern.comparison.pValue - 1e-12)
  })
})

describe('Player DNA', () => {
  it('scores four dimensions with n, interval and method', () => {
    const dna = computePlayerDna(games, population)
    expect(dna.dimensions.map(dimension => dimension.id)).toEqual([
      'combat',
      'economy',
      'macro',
      'adaptation',
    ])
    for (const dimension of dna.dimensions) {
      expect(dimension.n).toBeGreaterThan(0)
      if (dimension.score !== null) expect(dimension.score).toBeGreaterThanOrEqual(0)
    }
    expect(dna.method.length).toBeGreaterThan(20)
  })

  it('shows the planted farming improvement in the evolution', () => {
    const evolution = computeDnaEvolution(games, population, { by: 'block', blockSize: 100 })
    expect(evolution).toHaveLength(3)
    expect(evolution[2]!.scores.economy!).toBeGreaterThan(evolution[0]!.scores.economy!)
  })

  it('marks a tiny window as insufficient-sample', () => {
    const dna = computePlayerDna(games.slice(0, 4), population)
    expect(dna.dimensions.every(dimension => dimension.status === 'insufficient-sample')).toBe(true)
  })
})

describe('Champion DNA, Soulmate and Pool Lab', () => {
  const space = buildChampionSpace(population)

  it('places marksmen next to marksmen', () => {
    const neighbour = similarChampions(space, 222, 1)[0]!
    expect(championById(neighbour.championId)?.tags).toContain('Marksman')
  })

  it('places engage supports next to tanks or supports', () => {
    const neighbour = similarChampions(space, 89, 1)[0]!
    const tags = championById(neighbour.championId)?.tags ?? []
    expect(tags.includes('Tank') || tags.includes('Support')).toBe(true)
  })

  it('projects a 3D galaxy with explained variance', () => {
    const galaxy = championGalaxy(space)
    expect(galaxy.points.length).toBe(space.profiles.length)
    expect(galaxy.axes[0]!.explainedVariance).toBeGreaterThan(galaxy.axes[1]!.explainedVariance)
  })

  it('recommends unplayed champions of the player roles with reasons', () => {
    const result = championSoulmates(space, games)
    expect(result.status).toBe('ok')
    expect(result.recommendations.length).toBeGreaterThan(0)
    for (const recommendation of result.recommendations) {
      expect(recommendation.personalGames).toBeLessThan(3)
      expect(recommendation.reasons).toHaveLength(3)
    }
  })

  it('partitions enemy picks into covered and gaps', () => {
    const lab = poolLab(population, games, 'MIDDLE', space)
    expect(lab.coverage).toBeGreaterThanOrEqual(0)
    expect(lab.coverage).toBeLessThanOrEqual(1)
    const total =
      lab.covered.reduce((sum, item) => sum + item.pickRate, 0) +
      lab.gaps.reduce((sum, item) => sum + item.pickRate, 0)
    expect(total).toBeLessThanOrEqual(1.0001)
    expect(lab.pool.length).toBeGreaterThan(1)
  })
})

describe('Meta, builds and patches', () => {
  it('computes pick rates per role that sum to one per match', () => {
    const table = metaTable(population, { patch: '16.21', role: 'MIDDLE' }, data.populationBans)
    expect(table.reduce((sum, row) => sum + row.pickRate, 0)).toBeCloseTo(2, 6)
  })

  it('recovers the planted Ahri nerf and Jinx buff', () => {
    expect(patchImpact(population, 103, '16.20', '16.21').winRate.interval.high).toBeLessThan(0)
    expect(patchImpact(population, 222, '16.21', '16.22').winRate.interval.low).toBeGreaterThan(0)
  })

  it('labels weather with FDR and volume guard', () => {
    const weather = metaWeather(population, '16.21', '16.22', { role: 'BOTTOM' })
    const jinx = weather.rows.find(row => row.championId === 222)
    expect(jinx?.label).toBe('rising')
    expect(weather.rows.every(row => row.qValue >= 0 && row.qValue <= 1)).toBe(true)
  })

  it('recovers the planted Kraken Slayer build advantage on bot lane', () => {
    const { builds } = buildExplorer(population, { role: 'BOTTOM' }, 20)
    const kraken = builds.filter(build => build.items[0]?.id === 6672 && build.n >= 20)
    const others = builds.filter(build => build.items[0]?.id !== 6672 && build.n >= 20)
    const rate = (rows: typeof builds) =>
      rows.reduce((sum, row) => sum + row.winRate * row.n, 0) /
      rows.reduce((sum, row) => sum + row.n, 0)
    expect(rate(kraken)).toBeGreaterThan(rate(others))
  })

  it('never raises an anomaly below the volume guard', () => {
    expect(metaAnomalies(population, SHOWCASE_PATCHES, { minN: 10_000 })).toEqual([])
  })

  it('compares personal metrics around a patch', () => {
    const impact = personalPatchImpact(games, '16.20', '16.21')
    expect(impact.metrics).toHaveLength(4)
    expect(impact.limits.length).toBeGreaterThan(0)
  })
})

describe('Statistical Twin and Multiverse', () => {
  const ahead = population.find(
    row =>
      row.role === 'MIDDLE' && (row.goldDiff[10] ?? 0) > 1500 && (row.teamGoldDiff[10] ?? 0) > 3000
  )!
  const behind = population.find(
    row =>
      row.role === 'MIDDLE' &&
      (row.goldDiff[10] ?? 0) < -1500 &&
      (row.teamGoldDiff[10] ?? 0) < -3000
  )!

  it('returns n, distribution bands and context', () => {
    const twins = findTwins(
      games.find(game => game.role === 'MIDDLE')!,
      10,
      population
    )
    expect(twins.status).toBe('ok')
    expect(twins.n).toBe(60)
    expect(twins.goldBands.length).toBeGreaterThan(5)
    expect(twins.goldBands[0]!.p10).toBeLessThanOrEqual(twins.goldBands[0]!.p90)
  })

  it('twins of a leading state win more than twins of a trailing state', () => {
    expect(findTwins(ahead, 10, population).winRate!).toBeGreaterThan(
      findTwins(behind, 10, population).winRate!
    )
  })

  it('splits twins into exhaustive observational branches', () => {
    const tree = multiverse(ahead, 10, population)
    const [alive, died] = tree.root.children
    expect(alive!.n + died!.n).toBe(tree.root.n)
    expect(alive!.children.reduce((sum, child) => sum + child.n, 0)).toBe(alive!.n)
    expect(tree.disclaimer).toContain('causal')
  })
})

describe('Coach', () => {
  it('answers with claims, n and evidence', () => {
    const answer = askCoach('why-losing-champion', games, population, { championId: 103 })
    expect(answer.status).toBe('ok')
    expect(answer.claims.length).toBeGreaterThan(1)
    expect(answer.claims[0]!.evidenceIds.length).toBeGreaterThan(0)
  })

  it('says data is insufficient instead of guessing', () => {
    const answer = askCoach('why-losing-champion', games.slice(0, 5), population, {
      championId: 103,
    })
    expect(answer.status).toBe('insufficient-data')
    expect(answer.summary).toContain('insuffisantes')
  })

  it('detects the planted fatigue through the tilt question', () => {
    expect(askCoach('tilt', games, population).summary.startsWith('Oui')).toBe(true)
  })
})

describe('Quests and Mastery Tree', () => {
  it('builds adaptive quests with progress on later games', () => {
    const { status, quests } = generateQuests(games, population, { startIndex: 280 })
    expect(status).toBe('ok')
    expect(quests).toHaveLength(3)
    for (const quest of quests) {
      expect(quest.progress.played).toBe(10)
      expect(['active', 'completed', 'failed']).toContain(quest.progress.status)
    }
  })

  it('refuses quests without a baseline', () => {
    expect(generateQuests(games.slice(0, 10), population, { startIndex: 5 }).status).toBe(
      'insufficient-sample'
    )
  })

  it('levels the tree from 0 to 5 and states it is unofficial', () => {
    const tree = masteryTree(games, population)
    expect(tree.nodes.every(node => node.level >= 0 && node.level <= 5)).toBe(true)
    expect(tree.disclaimer).toContain('non officiel')
  })
})

describe('Lab', () => {
  it('clusters trajectories deterministically', () => {
    const first = trajectoryClusters(games)
    const second = trajectoryClusters(games)
    expect(first.clusters.map(cluster => cluster.n)).toEqual(
      second.clusters.map(cluster => cluster.n)
    )
    expect(first.clusters.reduce((sum, cluster) => sum + cluster.n, 0)).toBe(first.n)
  })

  it('finds similar curves, nearest first', () => {
    const result = similarGames(games[10]!, games)
    expect(result[0]!.distance).toBeLessThanOrEqual(result[result.length - 1]!.distance)
  })

  it('builds an ecosystem graph above the volume threshold only', () => {
    const graph = ecosystemGraph(population)
    expect(graph.edges.every(edge => edge.n >= 25)).toBe(true)
  })

  it('runs a saved notebook comparison', () => {
    const result = runNotebookQuery(games, {
      title: 'Fin de session',
      metric: 'winRate',
      left: { minSessionIndex: 3 },
      right: { maxSessionIndex: 2 },
    })
    expect(result.comparison.difference).toBeLessThan(0)
  })
})

describe('Replay, heatmaps and moments', () => {
  const match = data.matches[0]!
  const timeline = data.timelines.get(match.matchId)!
  const replay = buildReplay(match, timeline, SHOWCASE_PLAYER.puuid)

  it('flags observed frames and interpolated positions', () => {
    const atFrame = positionsAt(replay, 60_000)
    expect(atFrame.every(sample => sample.observed)).toBe(true)
    const between = positionsAt(replay, 90_000)
    expect(between.every(sample => !sample.observed)).toBe(true)
    const [fromX] = replay.frames[1]![0]!
    const [toX] = replay.frames[2]![0]!
    expect(between[0]!.x).toBeCloseTo((fromX + toX) / 2, 6)
  })

  it('bins heatmaps on the map grid', () => {
    const map = heatmap([replay], 'presence', { size: 16 })
    expect(map.cells.reduce((sum, value) => sum + value, 0)).toBe(map.samples)
  })

  it('ranks moments with evidence ids', () => {
    const moments = momentExplorer(
      replay,
      match,
      timeline,
      buildWinProbabilityTable(population),
      100
    )
    expect(moments.length).toBeGreaterThan(0)
    expect(moments.every(moment => moment.eventIds.length > 0)).toBe(true)
  })
})

describe('Museum and Storyteller', () => {
  const ids = new Set(games.map(game => game.matchId))

  it('only cites real matches', () => {
    for (const record of museumRecords(games)) expect(ids.has(record.matchId)).toBe(true)
    for (const memory of dataMemories(games)) expect(ids.has(memory.matchId)).toBe(true)
  })

  it('attaches evidence to every sentence', () => {
    const game = games[0]!
    const match = data.matches.find(item => item.matchId === game.matchId)!
    const story = narrateMatch(match, data.timelines.get(match.matchId)!, game)
    expect(story.generator).toBe('deterministic')
    for (const chapter of story.chapters)
      for (const sentence of chapter.sentences) expect(sentence.evidence.length).toBeGreaterThan(0)
    for (const chapter of seasonDocumentary(games))
      for (const sentence of chapter.sentences) expect(sentence.evidence.length).toBeGreaterThan(0)
  })
})

describe('Insights and duo consent', () => {
  it('generates insights with continuity links and honours preferences', () => {
    const insights = generateInsights(games, population, SHOWCASE_PATCHES)
    expect(insights.some(insight => insight.id === 'pattern:session-late')).toBe(true)
    const muted = applyInsightPreferences(insights, {
      mutedCategories: ['pattern'],
      minStrength: 'low',
    })
    expect(muted.some(insight => insight.category === 'pattern')).toBe(false)
  })

  it('analyses consented partners only', () => {
    const duos = duoStats(data.matches, SHOWCASE_PLAYER.puuid, data.consentedDuoPuuids)
    expect(duos.map(duo => duo.partnerPuuid)).toEqual([SHOWCASE_DUO_CONSENTED.puuid])
    expect(JSON.stringify(duos)).not.toContain(SHOWCASE_DUO_NOT_CONSENTED.puuid)
    expect(duoStats(data.matches, SHOWCASE_PLAYER.puuid, [])).toEqual([])
  })
})
