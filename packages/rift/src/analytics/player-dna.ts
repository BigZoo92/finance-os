import {
  type Confidence,
  clamp,
  confidenceFromWidth,
  entropyBits,
  mean,
  MIN_N,
  type SampleStatus,
  sampleStatus,
  standardDeviation,
  wilsonInterval,
  Z95,
} from '../core/stats'
/**
 * Player DNA: four dimensions (combat, economy, macro, adaptation) scored 0..100
 * against a reference population of the same role.
 *
 * Normalization (documented, baseline): for every game and every component, the
 * player's value is converted to its mid-rank percentile among population games
 * of the same role (direction flipped when lower is better). A component score is
 * the mean percentile over the window, its uncertainty the standard error of that
 * mean. A dimension score is the mean of its component scores. Adaptation
 * components are rates compared to the population rate (see `adaptationScore`).
 */
import type { ParticipantGame } from '../model'
import type { Role } from '../static/champions'
import { createPercentile, METRICS, type MetricId } from './metrics'

export type DnaDimensionId = 'combat' | 'economy' | 'macro' | 'adaptation'

export const DNA_DIMENSIONS: Readonly<
  Record<
    DnaDimensionId,
    { label: string; components: readonly (MetricId | AdaptationComponentId)[] }
  >
> = {
  combat: {
    label: 'Combat',
    components: ['kda', 'killParticipation', 'damageShare', 'deathsPer10'],
  },
  economy: { label: 'Économie', components: ['csPerMin', 'goldPerMin', 'goldDiff10', 'csDiff10'] },
  macro: { label: 'Macro', components: ['visionPerMin', 'objectiveParticipation', 'goldDiff15'] },
  adaptation: { label: 'Adaptation', components: ['comebackRate', 'resilience', 'poolBreadth'] },
}

export type AdaptationComponentId = 'comebackRate' | 'resilience' | 'poolBreadth'

const ADAPTATION: Readonly<Record<AdaptationComponentId, { label: string; formula: string }>> = {
  comebackRate: {
    label: 'Remontées',
    formula:
      'victoires / parties avec un retard d’équipe de plus de 1 000 or à 15 min, comparé à la population',
  },
  resilience: {
    label: 'Résilience',
    formula:
      'taux de victoire après une défaite dans la même session, comparé au taux global du joueur',
  },
  poolBreadth: {
    label: 'Largeur du pool',
    formula: 'entropie (bits) de la répartition des champions joués, 3 bits = 100',
  },
}

export type DnaComponent = {
  id: MetricId | AdaptationComponentId
  label: string
  unit: string
  formula: string
  /** 0..100, null when not computable. */
  score: number | null
  /** Raw player value (mean over the window, or rate). */
  value: number | null
  /** Population median for the same roles (Statistical Mirror). */
  populationMedian: number | null
  n: number
  interval: { low: number; high: number } | null
  status: SampleStatus
}

export type DnaDimension = {
  id: DnaDimensionId
  label: string
  score: number | null
  n: number
  confidence: Confidence
  status: SampleStatus
  components: DnaComponent[]
}

export type PlayerDna = {
  n: number
  window: { from: string | null; to: string | null }
  dimensions: DnaDimension[]
  method: string
}

export const DNA_METHOD =
  'Percentile de chaque partie parmi les parties de la population au même rôle, moyenné sur la fenêtre. Intervalle : ± 1,96 erreur standard. Sous 10 parties : échantillon insuffisant.'

type PopulationIndex = Map<string, ReturnType<typeof createPercentile>>

/** Precompute sorted population references per role and metric (reuse across windows). */
export const indexPopulation = (population: readonly ParticipantGame[]): PopulationIndex => {
  const byRole = new Map<Role, ParticipantGame[]>()
  for (const row of population) {
    const list = byRole.get(row.role) ?? []
    list.push(row)
    byRole.set(row.role, list)
  }
  const index: PopulationIndex = new Map()
  for (const [role, rows] of byRole) {
    for (const metric of Object.values(METRICS)) {
      const values: number[] = []
      for (const row of rows) {
        const value = metric.value(row)
        if (value !== null && Number.isFinite(value)) values.push(value)
      }
      index.set(`${role}:${metric.id}`, createPercentile(values))
    }
  }
  return index
}

const metricComponent = (
  games: readonly ParticipantGame[],
  metricId: MetricId,
  index: PopulationIndex
): DnaComponent => {
  const metric = METRICS[metricId]
  const percentiles: number[] = []
  const values: number[] = []
  const medians: number[] = []
  for (const game of games) {
    const value = metric.value(game)
    const reference = index.get(`${game.role}:${metricId}`)
    if (value === null || !Number.isFinite(value) || !reference || reference.size === 0) continue
    const rank = reference.rank(value)
    percentiles.push(metric.higherIsBetter ? rank : 1 - rank)
    values.push(value)
    medians.push(reference.sorted[Math.floor(reference.size / 2)] ?? Number.NaN)
  }
  const n = percentiles.length
  const status = sampleStatus(n, MIN_N.personal)
  if (n === 0) {
    return {
      id: metricId,
      label: metric.label,
      unit: metric.unit,
      formula: metric.formula,
      score: null,
      value: null,
      populationMedian: null,
      n,
      interval: null,
      status,
    }
  }
  const average = mean(percentiles)
  const se = n > 1 ? standardDeviation(percentiles) / Math.sqrt(n) : 0.5
  return {
    id: metricId,
    label: metric.label,
    unit: metric.unit,
    formula: metric.formula,
    score: Math.round(average * 100),
    value: mean(values),
    populationMedian: mean(medians),
    n,
    interval: {
      low: clamp(average - Z95 * se, 0, 1) * 100,
      high: clamp(average + Z95 * se, 0, 1) * 100,
    },
    status,
  }
}

/** Rate compared to a reference rate: 50 + 100 × (rate − reference), clamped to 0..100. */
export const adaptationScore = (rate: number, reference: number) =>
  Math.round(clamp(50 + 100 * (rate - reference), 0, 100))

const adaptationComponents = (
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[]
): DnaComponent[] => {
  const behind = (game: ParticipantGame) =>
    (game.teamGoldDiff[15] ?? 0) < -1000 && game.teamGoldDiff.length > 15
  const behindGames = games.filter(behind)
  const behindWins = behindGames.filter(game => game.win).length
  const populationBehind = population.filter(behind)
  const populationRate =
    populationBehind.length > 0
      ? populationBehind.filter(game => game.win).length / populationBehind.length
      : 0.3
  const comebackInterval = wilsonInterval(behindWins, behindGames.length)
  const comebackRate = behindGames.length > 0 ? behindWins / behindGames.length : null

  const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  let afterLoss = 0
  let afterLossWins = 0
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]
    const current = sorted[index]
    if (!previous || !current || previous.sessionId !== current.sessionId || previous.win) continue
    afterLoss += 1
    if (current.win) afterLossWins += 1
  }
  const overallRate = games.length > 0 ? games.filter(game => game.win).length / games.length : 0.5
  const resilienceRate = afterLoss > 0 ? afterLossWins / afterLoss : null
  const resilienceInterval = wilsonInterval(afterLossWins, afterLoss)

  const counts = new Map<number, number>()
  for (const game of games) counts.set(game.championId, (counts.get(game.championId) ?? 0) + 1)
  const bits = entropyBits([...counts.values()])

  return [
    {
      id: 'comebackRate',
      label: ADAPTATION.comebackRate.label,
      unit: '%',
      formula: ADAPTATION.comebackRate.formula,
      score: comebackRate === null ? null : adaptationScore(comebackRate, populationRate),
      value: comebackRate,
      populationMedian: populationRate,
      n: behindGames.length,
      interval:
        comebackRate === null
          ? null
          : {
              low: adaptationScore(comebackInterval.low, populationRate),
              high: adaptationScore(comebackInterval.high, populationRate),
            },
      status: sampleStatus(behindGames.length, MIN_N.personal),
    },
    {
      id: 'resilience',
      label: ADAPTATION.resilience.label,
      unit: '%',
      formula: ADAPTATION.resilience.formula,
      score: resilienceRate === null ? null : adaptationScore(resilienceRate, overallRate),
      value: resilienceRate,
      populationMedian: overallRate,
      n: afterLoss,
      interval:
        resilienceRate === null
          ? null
          : {
              low: adaptationScore(resilienceInterval.low, overallRate),
              high: adaptationScore(resilienceInterval.high, overallRate),
            },
      status: sampleStatus(afterLoss, MIN_N.personal),
    },
    {
      id: 'poolBreadth',
      label: ADAPTATION.poolBreadth.label,
      unit: 'bits',
      formula: ADAPTATION.poolBreadth.formula,
      score: games.length > 0 ? Math.round(clamp(bits / 3, 0, 1) * 100) : null,
      value: bits,
      populationMedian: null,
      n: games.length,
      interval: null,
      status: sampleStatus(games.length, MIN_N.personal),
    },
  ]
}

export const computePlayerDna = (
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[],
  index: PopulationIndex = indexPopulation(population)
): PlayerDna => {
  const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  const adaptation = adaptationComponents(sorted, population)
  const dimensions: DnaDimension[] = (Object.keys(DNA_DIMENSIONS) as DnaDimensionId[]).map(id => {
    const components =
      id === 'adaptation'
        ? adaptation
        : DNA_DIMENSIONS[id].components.map(component =>
            metricComponent(sorted, component as MetricId, index)
          )
    const scored = components.filter(
      component => component.score !== null && component.status === 'ok'
    )
    const score =
      scored.length > 0 ? Math.round(mean(scored.map(component => component.score ?? 0))) : null
    const widths = scored
      .filter(component => component.interval)
      .map(component => ((component.interval?.high ?? 0) - (component.interval?.low ?? 0)) / 100)
    const n = Math.max(0, ...components.map(component => component.n))
    return {
      id,
      label: DNA_DIMENSIONS[id].label,
      score,
      n,
      confidence: confidenceFromWidth(widths.length > 0 ? mean(widths) : 1),
      status: score === null ? 'insufficient-sample' : sampleStatus(n, MIN_N.personal),
      components,
    }
  })
  return {
    n: sorted.length,
    window: {
      from: sorted[0]?.startedAt ?? null,
      to: sorted[sorted.length - 1]?.startedAt ?? null,
    },
    dimensions,
    method: DNA_METHOD,
  }
}

export type DnaEvolutionPoint = {
  label: string
  from: string | null
  to: string | null
  n: number
  scores: Record<DnaDimensionId, number | null>
  status: SampleStatus
}

/** DNA per window: by patch (default) or by consecutive blocks of `blockSize` games. */
export const computeDnaEvolution = (
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[],
  options: { by: 'patch' } | { by: 'block'; blockSize: number } = { by: 'patch' }
): DnaEvolutionPoint[] => {
  const index = indexPopulation(population)
  const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  const windows: { label: string; games: ParticipantGame[] }[] = []
  if (options.by === 'patch') {
    for (const game of sorted) {
      const last = windows[windows.length - 1]
      if (last && last.label === game.patch) last.games.push(game)
      else windows.push({ label: game.patch, games: [game] })
    }
  } else {
    for (let start = 0; start < sorted.length; start += options.blockSize) {
      windows.push({
        label: `${start + 1} à ${Math.min(sorted.length, start + options.blockSize)}`,
        games: sorted.slice(start, start + options.blockSize),
      })
    }
  }
  return windows.map(window => {
    const dna = computePlayerDna(window.games, population, index)
    const scores = Object.fromEntries(
      dna.dimensions.map(dimension => [dimension.id, dimension.score])
    ) as Record<DnaDimensionId, number | null>
    return {
      label: window.label,
      from: dna.window.from,
      to: dna.window.to,
      n: window.games.length,
      scores,
      status: sampleStatus(window.games.length, MIN_N.personal),
    }
  })
}

/** Per component percentile of one game (used by quests, mastery tree, Statistical Mirrors). */
export const componentPercentiles = (
  games: readonly ParticipantGame[],
  index: PopulationIndex,
  metricId: MetricId
) => {
  const metric = METRICS[metricId]
  const values: number[] = []
  for (const game of games) {
    const value = metric.value(game)
    const reference = index.get(`${game.role}:${metricId}`)
    if (value === null || !reference || reference.size === 0) continue
    const rank = reference.rank(value)
    values.push(metric.higherIsBetter ? rank : 1 - rank)
  }
  return values
}
