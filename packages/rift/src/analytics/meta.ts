import {
  benjaminiHochberg,
  betaPosterior,
  compareMeans,
  compareProportions,
  type Interval,
  MIN_N,
  mean,
  type MeanComparison,
  type ProportionComparison,
  type SampleStatus,
  sampleStatus,
  standardDeviation,
  wilsonInterval,
} from '../core/stats'
/**
 * Meta analytics computed only from the lawfully collected (or synthetic) population:
 * meta table, Meta Weather, Meta Genome, Build Explorer, Patch Impact, Personal Patch
 * Impact, Patch Time Machine and meta anomalies. Never scraped third-party stats.
 */
import type { ParticipantGame } from '../model'
import { championName, type ChampionNamer, type Role } from '../static/champions'
import type { RankTier } from '../static/index'
import { BOOTS, itemName, keystoneName } from '../static/items'
import { CHAMPION_FEATURES, type ChampionSpace } from './champions'
import { METRICS, type MetricId, metricValues } from './metrics'

export type MetaFilter = { patch?: string; rankTier?: RankTier; role?: Role }

export type BanRecord = {
  matchId: string
  patch: string
  rankTier: RankTier
  championIds: number[]
}

export const filterRows = (rows: readonly ParticipantGame[], filter: MetaFilter) =>
  rows.filter(
    row =>
      (filter.patch === undefined || row.patch === filter.patch) &&
      (filter.rankTier === undefined || row.rankTier === filter.rankTier) &&
      (filter.role === undefined || row.role === filter.role)
  )

export type MetaRow = {
  championId: number
  name: string
  role: Role
  games: number
  pickRate: number
  banRate: number | null
  winRate: number
  wilson: Interval
  averageDurationMin: number
  status: SampleStatus
}

/**
 * Meta table. Pick rate = champion games in the role / matches in the filter.
 * Ban rate = matches where the champion was banned / matches (when bans are known).
 */
export const metaTable = (
  rows: readonly ParticipantGame[],
  filter: MetaFilter,
  bans: readonly BanRecord[] = [],
  names: ChampionNamer = championName
): MetaRow[] => {
  const scoped = filterRows(rows, filter)
  const matches = new Set(scoped.map(row => row.matchId)).size || 1
  const banScope = bans.filter(
    ban =>
      (filter.patch === undefined || ban.patch === filter.patch) &&
      (filter.rankTier === undefined || ban.rankTier === filter.rankTier)
  )
  const banCounts = new Map<number, number>()
  for (const ban of banScope)
    for (const id of ban.championIds) banCounts.set(id, (banCounts.get(id) ?? 0) + 1)
  const groups = new Map<string, ParticipantGame[]>()
  for (const row of scoped) {
    const key = `${row.championId}:${row.role}`
    const list = groups.get(key) ?? []
    list.push(row)
    groups.set(key, list)
  }
  return [...groups.values()]
    .map(games => {
      const first = games[0]!
      const wins = games.filter(game => game.win).length
      return {
        championId: first.championId,
        name: names(first.championId),
        role: first.role,
        games: games.length,
        pickRate: games.length / matches,
        banRate:
          banScope.length > 0 ? (banCounts.get(first.championId) ?? 0) / banScope.length : null,
        winRate: wins / games.length,
        wilson: wilsonInterval(wins, games.length),
        averageDurationMin: mean(games.map(game => game.durationMin)),
        status: sampleStatus(games.length, MIN_N.rate),
      }
    })
    .sort((left, right) => right.games - left.games)
}

export type WeatherLabel = 'rising' | 'falling' | 'stable' | 'insufficient-sample'

export type WeatherRow = {
  championId: number
  name: string
  role: Role
  previous: { games: number; winRate: number; pickRate: number }
  current: { games: number; winRate: number; pickRate: number }
  winRateChange: ProportionComparison
  pickRateChange: number
  qValue: number
  label: WeatherLabel
}

/**
 * Meta Weather: win rate change between two patches per champion and role, two-proportion
 * test, Benjamini-Hochberg across champions, volume guard (MIN_N.comparison per side).
 */
export const metaWeather = (
  rows: readonly ParticipantGame[],
  previousPatch: string,
  currentPatch: string,
  filter: Omit<MetaFilter, 'patch'> = {},
  fdr = 0.1
) => {
  const previous = new Map(
    metaTable(rows, { ...filter, patch: previousPatch }).map(row => [
      `${row.championId}:${row.role}`,
      row,
    ])
  )
  const current = metaTable(rows, { ...filter, patch: currentPatch })
  const draft = current
    .map(row => {
      const before = previous.get(`${row.championId}:${row.role}`)
      if (!before) return null
      const comparison = compareProportions(
        Math.round(row.winRate * row.games),
        row.games,
        Math.round(before.winRate * before.games),
        before.games
      )
      return { row, before, comparison }
    })
    .filter(item => item !== null)
  const qValues = benjaminiHochberg(draft.map(item => item.comparison.pValue))
  const climate = {
    previous: climateOf(filterRows(rows, { ...filter, patch: previousPatch })),
    current: climateOf(filterRows(rows, { ...filter, patch: currentPatch })),
  }
  return {
    previousPatch,
    currentPatch,
    climate,
    rows: draft
      .map((item, index): WeatherRow => {
        const qValue = qValues[index] ?? 1
        const label: WeatherLabel =
          item.comparison.status !== 'ok'
            ? 'insufficient-sample'
            : qValue < fdr
              ? item.comparison.difference > 0
                ? 'rising'
                : 'falling'
              : 'stable'
        return {
          championId: item.row.championId,
          name: item.row.name,
          role: item.row.role,
          previous: {
            games: item.before.games,
            winRate: item.before.winRate,
            pickRate: item.before.pickRate,
          },
          current: {
            games: item.row.games,
            winRate: item.row.winRate,
            pickRate: item.row.pickRate,
          },
          winRateChange: item.comparison,
          pickRateChange: item.row.pickRate - item.before.pickRate,
          qValue,
          label,
        }
      })
      .sort(
        (left, right) =>
          Math.abs(right.winRateChange.difference) - Math.abs(left.winRateChange.difference)
      ),
    method:
      'Test de deux proportions par champion, correction de Benjamini-Hochberg (FDR 10 %), au moins 15 parties par patch.',
  }
}

const climateOf = (rows: readonly ParticipantGame[]) => {
  const byMatch = new Map<string, { kills: number; duration: number }>()
  for (const row of rows) {
    const match = byMatch.get(row.matchId) ?? { kills: 0, duration: row.durationMin }
    match.kills += row.kills
    byMatch.set(row.matchId, match)
  }
  const matches = [...byMatch.values()]
  return {
    matches: matches.length,
    averageDurationMin: mean(matches.map(match => match.duration)),
    killsPerMinute: mean(matches.map(match => match.kills / Math.max(1, match.duration))),
  }
}

/**
 * Meta Genome: pick-weighted mean of champion DNA z-vectors per patch (and role).
 * Shows which profile dimensions the meta over-represents. Dimensions overlap
 * (a champion contributes to every dimension), hence "genome" rather than shares.
 */
export const metaGenome = (
  rows: readonly ParticipantGame[],
  space: ChampionSpace,
  patches: readonly string[],
  role?: Role
) => {
  const vectors = new Map(space.profiles.map(profile => [profile.championId, profile.vector]))
  return {
    features: CHAMPION_FEATURES.map(feature => feature.label),
    patches: patches.map(patch => {
      const scoped = filterRows(rows, role ? { patch, role } : { patch })
      const weights = new Map<number, number>()
      for (const row of scoped) weights.set(row.championId, (weights.get(row.championId) ?? 0) + 1)
      let total = 0
      const sumVector = CHAMPION_FEATURES.map(() => 0)
      for (const [championId, weight] of weights) {
        const vector = vectors.get(championId)
        if (!vector) continue
        total += weight
        vector.forEach((value, index) => {
          sumVector[index] = (sumVector[index] ?? 0) + value * weight
        })
      }
      return {
        patch,
        n: scoped.length,
        vector: sumVector.map(value => (total > 0 ? value / total : 0)),
      }
    }),
  }
}

export type BuildRow = {
  key: string
  items: { id: number; name: string }[]
  keystone: { id: number; name: string } | null
  n: number
  winRate: number
  wilson: Interval
  posterior: { mean: number; low: number; high: number }
  status: SampleStatus
}

/** Build Explorer: core build = first three non-boot items in purchase order. */
export const buildExplorer = (
  rows: readonly ParticipantGame[],
  filter: MetaFilter & { championId?: number },
  minN: number = MIN_N.rate
) => {
  const scoped = filterRows(rows, filter).filter(
    row => filter.championId === undefined || row.championId === filter.championId
  )
  const base = scoped.length > 0 ? scoped.filter(row => row.win).length / scoped.length : 0.5
  const groups = new Map<
    string,
    { items: number[]; keystone: number | null; n: number; wins: number }
  >()
  for (const row of scoped) {
    const core = row.items.filter(item => !BOOTS.includes(item)).slice(0, 3)
    if (core.length < 3) continue
    const key = `${core.join('-')}|${row.keystone ?? 0}`
    const group = groups.get(key) ?? { items: core, keystone: row.keystone, n: 0, wins: 0 }
    group.n += 1
    if (row.win) group.wins += 1
    groups.set(key, group)
  }
  return {
    n: scoped.length,
    builds: [...groups.entries()]
      .map(([key, group]): BuildRow => ({
        key,
        items: group.items.map(id => ({ id, name: itemName(id) })),
        keystone:
          group.keystone === null
            ? null
            : { id: group.keystone, name: keystoneName(group.keystone) },
        n: group.n,
        winRate: group.wins / group.n,
        wilson: wilsonInterval(group.wins, group.n),
        posterior: betaPosterior(group.wins, group.n, base, 20),
        status: sampleStatus(group.n, minN),
      }))
      .sort((left, right) => right.n - left.n),
    method:
      'Build principal : trois premiers objets hors bottes, avec la rune clé. Taux réduit vers la moyenne du champion (a priori 20).',
  }
}

/** Patch Impact for one champion: win rate post vs pre, plus pick rate change. */
export const patchImpact = (
  rows: readonly ParticipantGame[],
  championId: number,
  prePatch: string,
  postPatch: string,
  role?: Role,
  names: ChampionNamer = championName
) => {
  const pre = filterRows(rows, role ? { patch: prePatch, role } : { patch: prePatch })
  const post = filterRows(rows, role ? { patch: postPatch, role } : { patch: postPatch })
  const preChampion = pre.filter(row => row.championId === championId)
  const postChampion = post.filter(row => row.championId === championId)
  const preMatches = new Set(pre.map(row => row.matchId)).size || 1
  const postMatches = new Set(post.map(row => row.matchId)).size || 1
  return {
    championId,
    name: names(championId),
    prePatch,
    postPatch,
    winRate: compareProportions(
      postChampion.filter(row => row.win).length,
      postChampion.length,
      preChampion.filter(row => row.win).length,
      preChampion.length
    ),
    pickRate: { pre: preChampion.length / preMatches, post: postChampion.length / postMatches },
  }
}

/** Patch Impact for all champions, ranked by significance after BH correction. */
export const patchImpactAll = (
  rows: readonly ParticipantGame[],
  prePatch: string,
  postPatch: string,
  names: ChampionNamer = championName
) => {
  const champions = [...new Set(rows.map(row => row.championId))]
  const impacts = champions.map(championId =>
    patchImpact(rows, championId, prePatch, postPatch, undefined, names)
  )
  const qValues = benjaminiHochberg(impacts.map(impact => impact.winRate.pValue))
  return impacts
    .map((impact, index) => ({ ...impact, qValue: qValues[index] ?? 1 }))
    .filter(impact => impact.winRate.status === 'ok')
    .sort((left, right) => left.qValue - right.qValue)
}

export type PersonalPatchImpact = {
  prePatch: string
  postPatch: string
  winRate: ProportionComparison
  metrics: { id: MetricId; label: string; comparison: MeanComparison }[]
  limits: string[]
}

/** Personal Patch Impact: the player's own games before and after a patch boundary. */
export const personalPatchImpact = (
  games: readonly ParticipantGame[],
  prePatch: string,
  postPatch: string,
  metrics: readonly MetricId[] = ['csPerMin', 'goldDiff15', 'kda', 'killParticipation']
): PersonalPatchImpact => {
  const pre = games.filter(game => game.patch === prePatch)
  const post = games.filter(game => game.patch === postPatch)
  return {
    prePatch,
    postPatch,
    winRate: compareProportions(
      post.filter(game => game.win).length,
      post.length,
      pre.filter(game => game.win).length,
      pre.length
    ),
    metrics: metrics.map(id => ({
      id,
      label: METRICS[id].label,
      comparison: compareMeans(metricValues(post, id), metricValues(pre, id)),
    })),
    limits: [
      'Comparaison observationnelle : le patch n’est pas la seule chose qui change entre deux périodes.',
      'Pool de champions et rôles joués peuvent différer.',
    ],
  }
}

/** Patch Time Machine: per patch series with intervals for a champion or the player. */
export const patchTimeMachine = (
  rows: readonly ParticipantGame[],
  patches: readonly string[],
  select: (row: ParticipantGame) => boolean,
  metric: MetricId | 'winRate' = 'winRate'
) =>
  patches.map(patch => {
    const scoped = rows.filter(row => row.patch === patch && select(row))
    if (metric === 'winRate') {
      const wins = scoped.filter(row => row.win).length
      const interval = wilsonInterval(wins, scoped.length)
      return {
        patch,
        n: scoped.length,
        value: scoped.length > 0 ? wins / scoped.length : null,
        interval,
        status: sampleStatus(scoped.length, MIN_N.rate),
      }
    }
    const values = metricValues(scoped, metric)
    const average = values.length > 0 ? mean(values) : null
    const se = values.length > 1 ? standardDeviation(values) / Math.sqrt(values.length) : 0
    return {
      patch,
      n: values.length,
      value: average,
      interval:
        average === null
          ? { low: 0, high: 0 }
          : { low: average - 1.96 * se, high: average + 1.96 * se },
      status: sampleStatus(values.length, MIN_N.rate),
    }
  })

export type MetaAnomaly = {
  championId: number
  name: string
  patch: string
  n: number
  winRate: number
  baseline: number
  zScore: number
}

/**
 * Meta anomaly detection: a champion's win rate on a patch compared to its pooled
 * win rate on all previous patches. Flagged when |z| ≥ zThreshold AND n ≥ minN
 * (volume guard: small samples never raise an alert).
 */
export const metaAnomalies = (
  rows: readonly ParticipantGame[],
  patches: readonly string[],
  options: { minN?: number; zThreshold?: number } = {},
  names: ChampionNamer = championName
): MetaAnomaly[] => {
  const minN = options.minN ?? 50
  const zThreshold = options.zThreshold ?? 3
  const anomalies: MetaAnomaly[] = []
  const champions = [...new Set(rows.map(row => row.championId))]
  for (let index = 1; index < patches.length; index += 1) {
    const patch = patches[index]!
    const previous = new Set(patches.slice(0, index))
    for (const championId of champions) {
      const current = rows.filter(row => row.patch === patch && row.championId === championId)
      const history = rows.filter(row => previous.has(row.patch) && row.championId === championId)
      if (current.length < minN || history.length < minN) continue
      const baseline = history.filter(row => row.win).length / history.length
      const winRate = current.filter(row => row.win).length / current.length
      const se = Math.sqrt((baseline * (1 - baseline)) / current.length)
      const zScore = se > 0 ? (winRate - baseline) / se : 0
      if (Math.abs(zScore) >= zThreshold) {
        anomalies.push({
          championId,
          name: names(championId),
          patch,
          n: current.length,
          winRate,
          baseline,
          zScore,
        })
      }
    }
  }
  return anomalies.sort((left, right) => Math.abs(right.zScore) - Math.abs(left.zScore))
}

/** Win rate by game duration bucket (early vs late profile). */
export const durationProfile = (rows: readonly ParticipantGame[]) => {
  const buckets = [
    { id: 'short', label: 'Moins de 25 min', test: (minutes: number) => minutes < 25 },
    { id: 'mid', label: '25 à 32 min', test: (minutes: number) => minutes >= 25 && minutes <= 32 },
    { id: 'long', label: 'Plus de 32 min', test: (minutes: number) => minutes > 32 },
  ] as const
  return buckets.map(bucket => {
    const scoped = rows.filter(row => bucket.test(row.durationMin))
    const wins = scoped.filter(row => row.win).length
    return {
      id: bucket.id,
      label: bucket.label,
      n: scoped.length,
      winRate: scoped.length > 0 ? wins / scoped.length : null,
      wilson: wilsonInterval(wins, scoped.length),
      status: sampleStatus(scoped.length, MIN_N.comparison),
    }
  })
}
