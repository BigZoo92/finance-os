import { createRng } from '../core/rng'
import {
  compareMeans,
  compareProportions,
  MIN_N,
  mean,
  sampleStatus,
  standardDeviation,
  wilsonInterval,
} from '../core/stats'
/**
 * Experimental Lab (exploratory, labelled as such in the UI): trajectory clustering,
 * archetypes, visual similarity search over gold difference curves, ecosystem graph
 * and the research notebook query engine.
 */
import type { ParticipantGame } from '../model'
import { championName, type ChampionNamer, type Role } from '../static/champions'
import { METRICS, type MetricId, metricValues } from './metrics'

/** Curve resampled to minutes 0..length-1, last value carried forward. */
export const resampleCurve = (series: readonly number[], length = 26) =>
  Array.from({ length }, (_, minute) => series[Math.min(minute, series.length - 1)] ?? 0)

const squaredDistance = (left: readonly number[], right: readonly number[]) => {
  let total = 0
  for (let index = 0; index < left.length; index += 1)
    total += ((left[index] ?? 0) - (right[index] ?? 0)) ** 2
  return total
}

/** Deterministic k-means (k-means++ seeding from a fixed seed, Lloyd iterations). */
export const kMeans = (vectors: readonly number[][], k: number, seed = 7, iterations = 60) => {
  if (vectors.length === 0) return { centroids: [] as number[][], assignments: [] as number[] }
  const rng = createRng(seed)
  const centroids: number[][] = [vectors[Math.floor(rng.next() * vectors.length)]!.slice()]
  while (centroids.length < Math.min(k, vectors.length)) {
    const distances = vectors.map(vector =>
      Math.min(...centroids.map(centroid => squaredDistance(vector, centroid)))
    )
    centroids.push(rng.weighted(vectors, distances).slice())
  }
  let assignments = vectors.map(() => 0)
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = vectors.map(vector => {
      let best = 0
      let bestDistance = Number.POSITIVE_INFINITY
      centroids.forEach((centroid, index) => {
        const distance = squaredDistance(vector, centroid)
        if (distance < bestDistance) {
          bestDistance = distance
          best = index
        }
      })
      return best
    })
    const changed = next.some((value, index) => value !== assignments[index])
    assignments = next
    centroids.forEach((centroid, index) => {
      const members = vectors.filter((_, vectorIndex) => assignments[vectorIndex] === index)
      if (members.length === 0) return
      for (let dimension = 0; dimension < centroid.length; dimension += 1) {
        centroid[dimension] = mean(members.map(member => member[dimension] ?? 0))
      }
    })
    if (!changed && iteration > 0) break
  }
  return { centroids, assignments }
}

const describeTrajectory = (centroid: readonly number[]) => {
  const early = centroid[10] ?? 0
  const late = centroid[centroid.length - 1] ?? 0
  if (early > 600 && late > 600) return 'Domination précoce'
  if (early < -600 && late > early + 1200) return 'Remontée'
  if (early > 300 && late < early - 1200) return 'Avance perdue'
  if (early < -600 && late < -600) return 'Retard installé'
  return 'Équilibre'
}

/** Trajectory clustering over lane gold difference curves (0 to 25 min). */
export const trajectoryClusters = (games: readonly ParticipantGame[], k = 4) => {
  const usable = games.filter(game => game.goldDiff.length > 10)
  const vectors = usable.map(game => resampleCurve(game.goldDiff))
  const { centroids, assignments } = kMeans(vectors, k)
  return {
    n: usable.length,
    clusters: centroids
      .map((centroid, index) => {
        const members = usable.filter((_, memberIndex) => assignments[memberIndex] === index)
        const wins = members.filter(member => member.win).length
        return {
          id: `trajectory-${index}`,
          label: describeTrajectory(centroid),
          centroid: centroid.map(value => Math.round(value)),
          n: members.length,
          winRate: members.length > 0 ? wins / members.length : null,
          wilson: wilsonInterval(wins, members.length),
          matchIds: members.slice(0, 30).map(member => member.matchId),
        }
      })
      .sort((left, right) => right.n - left.n),
    method:
      'K-moyennes (k = 4, initialisation k-means++ à graine fixe) sur les courbes d’écart d’or de lane, minute 0 à 25.',
    disclaimer:
      'Analyse exploratoire : les groupes décrivent des formes de parties, pas des causes.',
  }
}

const ARCHETYPE_FEATURES: readonly MetricId[] = [
  'damageShare',
  'killParticipation',
  'deathsPer10',
  'csPerMin',
  'visionPerMin',
  'goldDiff10',
]

/** Game archetypes: k-means over z-scored per-game features. */
export const gameArchetypes = (games: readonly ParticipantGame[], k = 4) => {
  const usable = games.filter(game =>
    ARCHETYPE_FEATURES.every(id => METRICS[id].value(game) !== null)
  )
  const columns = ARCHETYPE_FEATURES.map(id => usable.map(game => METRICS[id].value(game) ?? 0))
  const means = columns.map(column => mean(column))
  const sds = columns.map(column => standardDeviation(column) || 1)
  const vectors = usable.map(game =>
    ARCHETYPE_FEATURES.map(
      (id, index) => ((METRICS[id].value(game) ?? 0) - (means[index] ?? 0)) / (sds[index] ?? 1)
    )
  )
  const { centroids, assignments } = kMeans(vectors, k, 11)
  return {
    n: usable.length,
    archetypes: centroids.map((centroid, index) => {
      const members = usable.filter((_, memberIndex) => assignments[memberIndex] === index)
      const ranked = ARCHETYPE_FEATURES.map((id, featureIndex) => ({
        label: METRICS[id].label,
        z: centroid[featureIndex] ?? 0,
      })).sort((left, right) => Math.abs(right.z) - Math.abs(left.z))
      const wins = members.filter(member => member.win).length
      return {
        id: `archetype-${index}`,
        signature: ranked.slice(0, 2),
        n: members.length,
        winRate: members.length > 0 ? wins / members.length : null,
        wilson: wilsonInterval(wins, members.length),
        matchIds: members.slice(0, 30).map(member => member.matchId),
      }
    }),
    disclaimer: 'Archétypes exploratoires : regroupements statistiques sans étiquette officielle.',
  }
}

/** Visual similarity search: Euclidean distance between resampled gold difference curves. */
export const similarGames = (target: ParticipantGame, games: readonly ParticipantGame[], k = 6) => {
  const reference = resampleCurve(target.goldDiff)
  return games
    .filter(game => game.matchId !== target.matchId && game.goldDiff.length > 10)
    .map(game => ({
      matchId: game.matchId,
      championId: game.championId,
      win: game.win,
      distance: Math.sqrt(
        squaredDistance(reference, resampleCurve(game.goldDiff)) / reference.length
      ),
      curve: resampleCurve(game.goldDiff),
    }))
    .sort(
      (left, right) => left.distance - right.distance || left.matchId.localeCompare(right.matchId)
    )
    .slice(0, k)
}

export type EcosystemEdge = {
  source: number
  target: number
  kind: 'synergy' | 'counter'
  n: number
  winRate: number
  lift: number
}

/**
 * Ecosystem graph. Nodes: champions with pick counts. Synergy edges: bot lane pairs
 * whose joint win rate exceeds the mean of their individual win rates (lift) with
 * n ≥ minN. Counter edges: lane matchups with Wilson interval entirely above 50 %.
 */
export const ecosystemGraph = (
  population: readonly ParticipantGame[],
  minN = 25,
  names: ChampionNamer = championName
) => {
  const nodeCounts = new Map<number, { n: number; wins: number }>()
  for (const row of population) {
    const node = nodeCounts.get(row.championId) ?? { n: 0, wins: 0 }
    node.n += 1
    if (row.win) node.wins += 1
    nodeCounts.set(row.championId, node)
  }
  const winRateOf = (id: number) => {
    const node = nodeCounts.get(id)
    return node && node.n > 0 ? node.wins / node.n : 0.5
  }
  const pairs = new Map<
    string,
    { source: number; target: number; kind: EcosystemEdge['kind']; n: number; wins: number }
  >()
  for (const row of population) {
    if (row.role === 'BOTTOM' && row.partnerChampionId !== null) {
      const key = `s:${row.championId}:${row.partnerChampionId}`
      const pair = pairs.get(key) ?? {
        source: row.championId,
        target: row.partnerChampionId,
        kind: 'synergy' as const,
        n: 0,
        wins: 0,
      }
      pair.n += 1
      if (row.win) pair.wins += 1
      pairs.set(key, pair)
    }
    if (row.opponentChampionId !== null) {
      const key = `c:${row.championId}:${row.opponentChampionId}`
      const pair = pairs.get(key) ?? {
        source: row.championId,
        target: row.opponentChampionId,
        kind: 'counter' as const,
        n: 0,
        wins: 0,
      }
      pair.n += 1
      if (row.win) pair.wins += 1
      pairs.set(key, pair)
    }
  }
  const edges: EcosystemEdge[] = []
  for (const pair of pairs.values()) {
    if (pair.n < minN) continue
    const winRate = pair.wins / pair.n
    if (pair.kind === 'synergy') {
      const expected = (winRateOf(pair.source) + winRateOf(pair.target)) / 2
      if (winRate - expected > 0.04) edges.push({ ...pair, winRate, lift: winRate - expected })
    } else if (wilsonInterval(pair.wins, pair.n).low > 0.5) {
      edges.push({ ...pair, winRate, lift: winRate - 0.5 })
    }
  }
  return {
    nodes: [...nodeCounts.entries()].map(([championId, node]) => ({
      championId,
      name: names(championId),
      n: node.n,
      winRate: node.wins / node.n,
    })),
    edges: edges.sort((left, right) => right.lift - left.lift),
    method:
      'Synergies : paires ADC et support au taux de victoire supérieur d’au moins 4 points à la moyenne attendue. Contres : intervalle de Wilson au-dessus de 50 %. Au moins 25 parties.',
  }
}

export type NotebookFilter = {
  championId?: number
  role?: Role
  patch?: string
  opponentChampionId?: number
  minSessionIndex?: number
  maxSessionIndex?: number
  minDurationMin?: number
  maxDurationMin?: number
}

export type NotebookQuery = {
  title: string
  metric: MetricId | 'winRate'
  left: NotebookFilter
  right: NotebookFilter
}

export const applyNotebookFilter = (games: readonly ParticipantGame[], filter: NotebookFilter) =>
  games.filter(
    game =>
      (filter.championId === undefined || game.championId === filter.championId) &&
      (filter.role === undefined || game.role === filter.role) &&
      (filter.patch === undefined || game.patch === filter.patch) &&
      (filter.opponentChampionId === undefined ||
        game.opponentChampionId === filter.opponentChampionId) &&
      (filter.minSessionIndex === undefined ||
        (game.sessionIndex ?? 1) >= filter.minSessionIndex) &&
      (filter.maxSessionIndex === undefined ||
        (game.sessionIndex ?? 1) <= filter.maxSessionIndex) &&
      (filter.minDurationMin === undefined || game.durationMin >= filter.minDurationMin) &&
      (filter.maxDurationMin === undefined || game.durationMin <= filter.maxDurationMin)
  )

/** Research notebook: run a saved comparison deterministically on the player's games. */
export const runNotebookQuery = (games: readonly ParticipantGame[], query: NotebookQuery) => {
  const left = applyNotebookFilter(games, query.left)
  const right = applyNotebookFilter(games, query.right)
  if (query.metric === 'winRate') {
    const comparison = compareProportions(
      left.filter(game => game.win).length,
      left.length,
      right.filter(game => game.win).length,
      right.length
    )
    return {
      title: query.title,
      metric: query.metric,
      kind: 'proportion' as const,
      comparison,
      leftMatchIds: left.map(game => game.matchId),
      rightMatchIds: right.map(game => game.matchId),
    }
  }
  const comparison = compareMeans(
    metricValues(left, query.metric),
    metricValues(right, query.metric)
  )
  return {
    title: query.title,
    metric: query.metric,
    kind: 'mean' as const,
    comparison,
    leftMatchIds: left.map(game => game.matchId),
    rightMatchIds: right.map(game => game.matchId),
    status: sampleStatus(Math.min(left.length, right.length), MIN_N.comparison),
  }
}
