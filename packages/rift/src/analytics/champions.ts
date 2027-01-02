import {
  betaPosterior,
  MIN_N,
  mean,
  type SampleStatus,
  sampleStatus,
  standardDeviation,
  wilsonInterval,
} from '../core/stats'
/**
 * Champion DNA feature space, similarity, Champion Soulmate recommender, matchup
 * and synergy statistics, and the Champion Pool Lab.
 *
 * Champion DNA (baseline, documented): for each champion with at least
 * `MIN_N.distribution` population games, the mean of nine per-game features.
 * Each feature is z-scored across champions (mean 0, sd 1). Similarity is the
 * cosine of two z-vectors (1 = same profile, 0 = unrelated, -1 = opposite).
 */
import type { ParticipantGame } from '../model'
import { championById, championName, type ChampionNamer, type Role } from '../static/champions'

export const CHAMPION_FEATURES = [
  { id: 'damageShare', label: 'Dégâts', value: (g: ParticipantGame) => g.damageShare },
  {
    id: 'damageTakenShare',
    label: 'Robustesse',
    value: (g: ParticipantGame) => g.damageTakenShare,
  },
  {
    id: 'killParticipation',
    label: 'Implication',
    value: (g: ParticipantGame) => g.killParticipation,
  },
  {
    id: 'csPerMin',
    label: 'Farm',
    value: (g: ParticipantGame) => g.cs / Math.max(1, g.durationMin),
  },
  {
    id: 'visionPerMin',
    label: 'Vision',
    value: (g: ParticipantGame) => g.visionScore / Math.max(1, g.durationMin),
  },
  {
    id: 'objectiveParticipation',
    label: 'Objectifs',
    value: (g: ParticipantGame) => g.objectiveParticipation,
  },
  {
    id: 'early',
    label: 'Début de partie',
    value: (g: ParticipantGame) => (g.goldDiff.length > 10 ? (g.goldDiff[10] ?? 0) : null),
  },
  {
    id: 'deathsPer10',
    label: 'Exposition',
    value: (g: ParticipantGame) => (g.deaths * 10) / Math.max(1, g.durationMin),
  },
  {
    id: 'lateGame',
    label: 'Fin de partie',
    // Win indicator in games longer than 30 minutes (mean = late win rate).
    value: (g: ParticipantGame) => (g.durationMin > 30 ? (g.win ? 1 : 0) : null),
  },
] as const

export type ChampionFeatureId = (typeof CHAMPION_FEATURES)[number]['id']

export type ChampionProfile = {
  championId: number
  name: string
  n: number
  winRate: number
  /** Raw feature means. */
  raw: Record<ChampionFeatureId, number>
  /** Z-scored feature vector in CHAMPION_FEATURES order. */
  vector: number[]
}

export type ChampionSpace = {
  profiles: ChampionProfile[]
  featureMeans: number[]
  featureSds: number[]
  method: string
}

export const CHAMPION_SPACE_METHOD =
  'Moyenne de neuf indicateurs par champion (au moins 30 parties), centrés réduits entre champions. Similarité : cosinus entre vecteurs.'

const featureMean = (
  games: readonly ParticipantGame[],
  feature: (typeof CHAMPION_FEATURES)[number]
) => {
  const values: number[] = []
  for (const game of games) {
    const value = feature.value(game)
    if (value !== null && Number.isFinite(value)) values.push(value)
  }
  return values.length > 0 ? mean(values) : Number.NaN
}

export const buildChampionSpace = (
  population: readonly ParticipantGame[],
  minN: number = MIN_N.distribution,
  names: ChampionNamer = championName
): ChampionSpace => {
  const byChampion = new Map<number, ParticipantGame[]>()
  for (const row of population) {
    const list = byChampion.get(row.championId) ?? []
    list.push(row)
    byChampion.set(row.championId, list)
  }
  const rawProfiles = [...byChampion.entries()]
    .filter(([, games]) => games.length >= minN)
    .map(([championId, games]) => ({
      championId,
      games,
      raw: CHAMPION_FEATURES.map(feature => featureMean(games, feature)),
    }))
    .sort((left, right) => left.championId - right.championId)

  const featureMeans = CHAMPION_FEATURES.map((_, index) =>
    mean(rawProfiles.map(profile => profile.raw[index] ?? 0).filter(Number.isFinite))
  )
  const featureSds = CHAMPION_FEATURES.map((_, index) => {
    const sd = standardDeviation(
      rawProfiles.map(profile => profile.raw[index] ?? 0).filter(Number.isFinite)
    )
    return sd > 0 ? sd : 1
  })

  return {
    profiles: rawProfiles.map(profile => ({
      championId: profile.championId,
      name: names(profile.championId),
      n: profile.games.length,
      winRate: profile.games.filter(game => game.win).length / profile.games.length,
      raw: Object.fromEntries(
        CHAMPION_FEATURES.map((feature, index) => [feature.id, profile.raw[index] ?? 0])
      ) as Record<ChampionFeatureId, number>,
      vector: profile.raw.map((value, index) =>
        Number.isFinite(value) ? (value - (featureMeans[index] ?? 0)) / (featureSds[index] ?? 1) : 0
      ),
    })),
    featureMeans,
    featureSds,
    method: CHAMPION_SPACE_METHOD,
  }
}

export const cosine = (left: readonly number[], right: readonly number[]) => {
  let dot = 0
  let normLeft = 0
  let normRight = 0
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0
    const b = right[index] ?? 0
    dot += a * b
    normLeft += a * a
    normRight += b * b
  }
  return normLeft === 0 || normRight === 0 ? 0 : dot / Math.sqrt(normLeft * normRight)
}

export const similarChampions = (space: ChampionSpace, championId: number, k = 5) => {
  const target = space.profiles.find(profile => profile.championId === championId)
  if (!target) return []
  return space.profiles
    .filter(profile => profile.championId !== championId)
    .map(profile => ({
      championId: profile.championId,
      name: profile.name,
      similarity: cosine(target.vector, profile.vector),
    }))
    .sort((left, right) => right.similarity - left.similarity)
    .slice(0, k)
}

/**
 * Deterministic PCA by power iteration with deflation (k components). Used to lay
 * out the champion galaxy; axes are linear combinations of the documented features.
 */
export const principalComponents = (vectors: readonly number[][], k = 3) => {
  const dimension = vectors[0]?.length ?? 0
  const columnMeans = Array.from({ length: dimension }, (_, column) =>
    mean(vectors.map(vector => vector[column] ?? 0))
  )
  const centred = vectors.map(vector =>
    vector.map((value, column) => value - (columnMeans[column] ?? 0))
  )
  let covariance = Array.from({ length: dimension }, (_, row) =>
    Array.from(
      { length: dimension },
      (_, column) =>
        centred.reduce((sum, vector) => sum + (vector[row] ?? 0) * (vector[column] ?? 0), 0) /
        Math.max(1, centred.length - 1)
    )
  )
  const components: number[][] = []
  const eigenvalues: number[] = []
  for (let component = 0; component < Math.min(k, dimension); component += 1) {
    let vector = Array.from(
      { length: dimension },
      (_, index) => 1 / Math.sqrt(dimension) + index * 1e-3
    )
    let eigenvalue = 0
    for (let iteration = 0; iteration < 200; iteration += 1) {
      const next = covariance.map(row =>
        row.reduce((sum, value, index) => sum + value * (vector[index] ?? 0), 0)
      )
      const norm = Math.sqrt(next.reduce((sum, value) => sum + value * value, 0)) || 1
      eigenvalue = norm
      vector = next.map(value => value / norm)
    }
    // Sign convention: largest absolute loading positive (deterministic orientation).
    const pivot = vector.reduce(
      (best, value, index) => (Math.abs(value) > Math.abs(vector[best] ?? 0) ? index : best),
      0
    )
    if ((vector[pivot] ?? 0) < 0) vector = vector.map(value => -value)
    components.push(vector)
    eigenvalues.push(eigenvalue)
    covariance = covariance.map((row, rowIndex) =>
      row.map(
        (value, columnIndex) =>
          value - eigenvalue * (vector[rowIndex] ?? 0) * (vector[columnIndex] ?? 0)
      )
    )
  }
  const projections = centred.map(vector =>
    components.map(component =>
      component.reduce((sum, loading, index) => sum + loading * (vector[index] ?? 0), 0)
    )
  )
  return { components, eigenvalues, projections }
}

export type GalaxyPoint = {
  championId: number
  name: string
  tags: readonly string[]
  x: number
  y: number
  z: number
  n: number
  winRate: number
}

export const championGalaxy = (space: ChampionSpace) => {
  const { projections, components, eigenvalues } = principalComponents(
    space.profiles.map(profile => profile.vector),
    3
  )
  const total = eigenvalues.reduce((sum, value) => sum + value, 0) || 1
  return {
    points: space.profiles.map((profile, index): GalaxyPoint => ({
      championId: profile.championId,
      name: profile.name,
      tags: championById(profile.championId)?.tags ?? [],
      x: projections[index]?.[0] ?? 0,
      y: projections[index]?.[1] ?? 0,
      z: projections[index]?.[2] ?? 0,
      n: profile.n,
      winRate: profile.winRate,
    })),
    axes: components.map((component, index) => ({
      explainedVariance: (eigenvalues[index] ?? 0) / total,
      topLoadings: component
        .map((loading, featureIndex) => ({
          feature: CHAMPION_FEATURES[featureIndex]?.label ?? '',
          loading,
        }))
        .sort((left, right) => Math.abs(right.loading) - Math.abs(left.loading))
        .slice(0, 3),
    })),
  }
}

/** Player style vector in the champion space (same features, same normalization). */
export const playerStyleVector = (space: ChampionSpace, games: readonly ParticipantGame[]) =>
  CHAMPION_FEATURES.map((feature, index) => {
    const value = featureMean(games, feature)
    return Number.isFinite(value)
      ? (value - (space.featureMeans[index] ?? 0)) / (space.featureSds[index] ?? 1)
      : 0
  })

export type SoulmateRecommendation = {
  championId: number
  name: string
  similarity: number
  populationN: number
  populationWinRate: number
  reasons: { feature: string; player: number; champion: number }[]
  divergence: { feature: string; player: number; champion: number } | null
  personalGames: number
}

export type SoulmateResult = {
  status: SampleStatus
  n: number
  roles: Role[]
  recommendations: SoulmateRecommendation[]
  method: string
  limits: string[]
}

/**
 * Champion Soulmate: champions of the player's roles, not yet in the pool (< 3 games),
 * ranked by cosine similarity between the player's style vector and the champion vector.
 */
export const championSoulmates = (
  space: ChampionSpace,
  games: readonly ParticipantGame[],
  k = 5
): SoulmateResult => {
  const roleCounts = new Map<Role, number>()
  const champCounts = new Map<number, number>()
  for (const game of games) {
    roleCounts.set(game.role, (roleCounts.get(game.role) ?? 0) + 1)
    champCounts.set(game.championId, (champCounts.get(game.championId) ?? 0) + 1)
  }
  const roles = [...roleCounts.entries()]
    .filter(([, count]) => count >= games.length * 0.2)
    .map(([role]) => role)
  const status = sampleStatus(games.length, MIN_N.distribution)
  const vector = playerStyleVector(space, games)
  const recommendations = space.profiles
    .filter(profile => (champCounts.get(profile.championId) ?? 0) < 3)
    .filter(profile => championById(profile.championId)?.roles.some(role => roles.includes(role)))
    .map(profile => {
      const contributions = CHAMPION_FEATURES.map((feature, index) => ({
        feature: feature.label,
        player: vector[index] ?? 0,
        champion: profile.vector[index] ?? 0,
        product: (vector[index] ?? 0) * (profile.vector[index] ?? 0),
      })).sort((left, right) => right.product - left.product)
      const worst = contributions[contributions.length - 1]
      return {
        championId: profile.championId,
        name: profile.name,
        similarity: cosine(vector, profile.vector),
        populationN: profile.n,
        populationWinRate: profile.winRate,
        reasons: contributions
          .slice(0, 3)
          .map(({ feature, player, champion }) => ({ feature, player, champion })),
        divergence:
          worst && worst.product < 0
            ? { feature: worst.feature, player: worst.player, champion: worst.champion }
            : null,
        personalGames: champCounts.get(profile.championId) ?? 0,
      }
    })
    .sort((left, right) => right.similarity - left.similarity)
    .slice(0, k)
  return {
    status,
    n: games.length,
    roles,
    recommendations: status === 'ok' ? recommendations : [],
    method:
      'Cosinus entre le profil du joueur et le profil moyen de chaque champion, dans le même espace normalisé.',
    limits: [
      'Recommandation exploratoire fondée sur la ressemblance de style, pas sur une performance prédite.',
      'Profils de champions calculés sur la population de référence.',
    ],
  }
}

export type PairStat = {
  championId: number
  otherChampionId: number
  otherName: string
  n: number
  wins: number
  winRate: number
  wilson: { low: number; high: number }
  /** Beta-binomial shrinkage toward the champion's overall win rate (prior strength 20). */
  posterior: { mean: number; low: number; high: number }
  status: SampleStatus
}

const pairStats = (
  rows: readonly ParticipantGame[],
  championId: number,
  other: (game: ParticipantGame) => number | null,
  minN: number,
  names: ChampionNamer
): PairStat[] => {
  const own = rows.filter(row => row.championId === championId)
  const base = own.length > 0 ? own.filter(row => row.win).length / own.length : 0.5
  const groups = new Map<number, { n: number; wins: number }>()
  for (const row of own) {
    const key = other(row)
    if (key === null) continue
    const group = groups.get(key) ?? { n: 0, wins: 0 }
    group.n += 1
    if (row.win) group.wins += 1
    groups.set(key, group)
  }
  return [...groups.entries()]
    .map(([otherChampionId, group]) => ({
      championId,
      otherChampionId,
      otherName: names(otherChampionId),
      n: group.n,
      wins: group.wins,
      winRate: group.wins / group.n,
      wilson: wilsonInterval(group.wins, group.n),
      posterior: betaPosterior(group.wins, group.n, base, 20),
      status: sampleStatus(group.n, minN),
    }))
    .sort((left, right) => right.n - left.n)
}

/** Lane matchups of a champion (opponent in the same role). */
export const matchupStats = (
  rows: readonly ParticipantGame[],
  championId: number,
  minN: number = MIN_N.rate,
  names: ChampionNamer = championName
) => pairStats(rows, championId, row => row.opponentChampionId, minN, names)

/** Bot lane synergy (BOTTOM with UTILITY partner). */
export const synergyStats = (
  rows: readonly ParticipantGame[],
  championId: number,
  minN: number = MIN_N.rate,
  names: ChampionNamer = championName
) => pairStats(rows, championId, row => row.partnerChampionId, minN, names)

export type PoolLabResult = {
  role: Role
  pool: { championId: number; name: string; personalGames: number }[]
  coverage: number
  covered: {
    enemyChampionId: number
    name: string
    pickRate: number
    answer: number
    posterior: number
    n: number
  }[]
  gaps: { enemyChampionId: number; name: string; pickRate: number; bestPosterior: number | null }[]
  redundancy: { a: number; b: number; similarity: number }[]
  suggestion: {
    championId: number
    name: string
    gapsCovered: number
    pickRateCovered: number
  } | null
  method: string
  limits: string[]
}

/**
 * Champion Pool Lab. An enemy pick counts as covered when at least one pool champion
 * has a shrunk matchup win rate of 50 % or more against it with n ≥ minN in the
 * reference population. Coverage is the pick-rate weighted share of covered enemies.
 */
export const poolLab = (
  population: readonly ParticipantGame[],
  playerGames: readonly ParticipantGame[],
  role: Role,
  space: ChampionSpace,
  options: { pool?: number[]; minN?: number } = {},
  names: ChampionNamer = championName
): PoolLabResult => {
  const minN = options.minN ?? 8
  const personal = new Map<number, number>()
  for (const game of playerGames) {
    if (game.role === role) personal.set(game.championId, (personal.get(game.championId) ?? 0) + 1)
  }
  const pool =
    options.pool ??
    [...personal.entries()]
      .filter(([, count]) => count >= 5)
      .sort((left, right) => right[1] - left[1])
      .map(([id]) => id)
  const roleRows = population.filter(row => row.role === role)
  const enemyCounts = new Map<number, number>()
  for (const row of roleRows) {
    if (row.opponentChampionId !== null)
      enemyCounts.set(row.opponentChampionId, (enemyCounts.get(row.opponentChampionId) ?? 0) + 1)
  }
  const totalEnemies = [...enemyCounts.values()].reduce((sum, value) => sum + value, 0) || 1
  const matchupTables = new Map<number, Map<number, PairStat>>()
  const tableFor = (championId: number) => {
    const cached = matchupTables.get(championId)
    if (cached) return cached
    const table = new Map(
      matchupStats(roleRows, championId, minN).map(stat => [stat.otherChampionId, stat])
    )
    matchupTables.set(championId, table)
    return table
  }

  const covered: PoolLabResult['covered'] = []
  const gaps: PoolLabResult['gaps'] = []
  for (const [enemy, count] of [...enemyCounts.entries()].sort(
    (left, right) => right[1] - left[1]
  )) {
    if (pool.includes(enemy)) continue
    let best: { answer: number; posterior: number; n: number } | null = null
    for (const championId of pool) {
      const stat = tableFor(championId).get(enemy)
      if (!stat || stat.n < minN) continue
      if (!best || stat.posterior.mean > best.posterior)
        best = { answer: championId, posterior: stat.posterior.mean, n: stat.n }
    }
    const pickRate = count / totalEnemies
    if (best && best.posterior >= 0.5) {
      covered.push({ enemyChampionId: enemy, name: names(enemy), pickRate, ...best })
    } else {
      gaps.push({
        enemyChampionId: enemy,
        name: names(enemy),
        pickRate,
        bestPosterior: best?.posterior ?? null,
      })
    }
  }

  const redundancy: PoolLabResult['redundancy'] = []
  for (let left = 0; left < pool.length; left += 1) {
    for (let right = left + 1; right < pool.length; right += 1) {
      const a = space.profiles.find(profile => profile.championId === pool[left])
      const b = space.profiles.find(profile => profile.championId === pool[right])
      if (a && b)
        redundancy.push({
          a: a.championId,
          b: b.championId,
          similarity: cosine(a.vector, b.vector),
        })
    }
  }
  redundancy.sort((left, right) => right.similarity - left.similarity)

  let suggestion: PoolLabResult['suggestion'] = null
  const candidates = [...new Set(roleRows.map(row => row.championId))].filter(
    id => !pool.includes(id)
  )
  for (const candidate of candidates) {
    const table = tableFor(candidate)
    let gapsCovered = 0
    let pickRateCovered = 0
    for (const gap of gaps) {
      const stat = table.get(gap.enemyChampionId)
      if (stat && stat.n >= minN && stat.posterior.mean >= 0.5) {
        gapsCovered += 1
        pickRateCovered += gap.pickRate
      }
    }
    if (gapsCovered > 0 && (!suggestion || pickRateCovered > suggestion.pickRateCovered)) {
      suggestion = {
        championId: candidate,
        name: names(candidate),
        gapsCovered,
        pickRateCovered,
      }
    }
  }

  return {
    role,
    pool: pool.map(id => ({
      championId: id,
      name: names(id),
      personalGames: personal.get(id) ?? 0,
    })),
    coverage: covered.reduce((sum, item) => sum + item.pickRate, 0),
    covered,
    gaps,
    redundancy,
    suggestion,
    method:
      'Un adversaire est couvert si un champion du pool a un taux de victoire réduit vers sa moyenne (a priori de force 20) d’au moins 50 % contre lui, sur au moins 8 parties de la population.',
    limits: [
      'Matchups calculés sur la population de référence, pas sur vos seules parties.',
      'Un taux de 50 % ne garantit pas une partie gagnée.',
    ],
  }
}
