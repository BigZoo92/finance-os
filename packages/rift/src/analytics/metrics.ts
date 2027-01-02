/**
 * Per-game metrics shared by Player DNA, Champion DNA, quests, mastery tree and
 * the research notebook. Each metric documents its formula and direction.
 */
import type { ParticipantGame } from '../model'

export type MetricId =
  | 'kda'
  | 'killParticipation'
  | 'damageShare'
  | 'deathsPer10'
  | 'csPerMin'
  | 'goldPerMin'
  | 'goldDiff10'
  | 'csDiff10'
  | 'visionPerMin'
  | 'objectiveParticipation'
  | 'goldDiff15'
  | 'damageTakenShare'

export type MetricDefinition = {
  id: MetricId
  label: string
  unit: string
  formula: string
  /** True when a larger value is better for the player. */
  higherIsBetter: boolean
  value: (game: ParticipantGame) => number | null
}

const at = (series: readonly number[], minute: number) =>
  series.length > minute ? (series[minute] ?? null) : null

export const METRICS: Readonly<Record<MetricId, MetricDefinition>> = {
  kda: {
    id: 'kda',
    label: 'KDA',
    unit: 'ratio',
    formula: '(kills + assists) / max(1, morts)',
    higherIsBetter: true,
    value: game => (game.kills + game.assists) / Math.max(1, game.deaths),
  },
  killParticipation: {
    id: 'killParticipation',
    label: 'Participation aux kills',
    unit: '%',
    formula: '(kills + assists) / kills de l’équipe',
    higherIsBetter: true,
    value: game => game.killParticipation,
  },
  damageShare: {
    id: 'damageShare',
    label: 'Part des dégâts',
    unit: '%',
    formula: 'dégâts aux champions / dégâts de l’équipe',
    higherIsBetter: true,
    value: game => game.damageShare,
  },
  deathsPer10: {
    id: 'deathsPer10',
    label: 'Morts par 10 min',
    unit: 'morts',
    formula: 'morts × 10 / durée (min)',
    higherIsBetter: false,
    value: game => (game.deaths * 10) / Math.max(1, game.durationMin),
  },
  csPerMin: {
    id: 'csPerMin',
    label: 'CS par minute',
    unit: 'cs/min',
    formula: '(sbires + monstres) / durée (min)',
    higherIsBetter: true,
    value: game => game.cs / Math.max(1, game.durationMin),
  },
  goldPerMin: {
    id: 'goldPerMin',
    label: 'Or par minute',
    unit: 'or/min',
    formula: 'or gagné / durée (min)',
    higherIsBetter: true,
    value: game => game.gold / Math.max(1, game.durationMin),
  },
  goldDiff10: {
    id: 'goldDiff10',
    label: 'Écart d’or à 10 min',
    unit: 'or',
    formula: 'or total − or de l’adversaire direct, frame 10',
    higherIsBetter: true,
    value: game => at(game.goldDiff, 10),
  },
  csDiff10: {
    id: 'csDiff10',
    label: 'Écart de CS à 10 min',
    unit: 'cs',
    formula: 'cs − cs de l’adversaire direct, frame 10',
    higherIsBetter: true,
    value: game => at(game.csDiff, 10),
  },
  goldDiff15: {
    id: 'goldDiff15',
    label: 'Écart d’or à 15 min',
    unit: 'or',
    formula: 'or total − or de l’adversaire direct, frame 15',
    higherIsBetter: true,
    value: game => at(game.goldDiff, 15),
  },
  visionPerMin: {
    id: 'visionPerMin',
    label: 'Vision par minute',
    unit: 'pts/min',
    formula: 'score de vision / durée (min)',
    higherIsBetter: true,
    value: game => game.visionScore / Math.max(1, game.durationMin),
  },
  objectiveParticipation: {
    id: 'objectiveParticipation',
    label: 'Présence aux objectifs',
    unit: '%',
    formula: 'monstres épiques de l’équipe avec présence à moins de 3 000 unités / total',
    higherIsBetter: true,
    value: game => game.objectiveParticipation,
  },
  damageTakenShare: {
    id: 'damageTakenShare',
    label: 'Part des dégâts subis',
    unit: '%',
    formula: 'dégâts subis / dégâts subis de l’équipe',
    higherIsBetter: true,
    value: game => game.damageTakenShare,
  },
}

export const metricValues = (games: readonly ParticipantGame[], metric: MetricId) => {
  const definition = METRICS[metric]
  const values: number[] = []
  for (const game of games) {
    const value = definition.value(game)
    if (value !== null && Number.isFinite(value)) values.push(value)
  }
  return values
}

/** Sorted-array percentile with mid-ranks in O(log n). */
export const createPercentile = (reference: readonly number[]) => {
  const sorted = [...reference].sort((left, right) => left - right)
  const lowerBound = (value: number) => {
    let low = 0
    let high = sorted.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((sorted[middle] ?? 0) < value) low = middle + 1
      else high = middle
    }
    return low
  }
  const upperBound = (value: number) => {
    let low = 0
    let high = sorted.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((sorted[middle] ?? 0) <= value) low = middle + 1
      else high = middle
    }
    return low
  }
  return {
    size: sorted.length,
    sorted,
    rank: (value: number) => {
      if (sorted.length === 0) return Number.NaN
      const below = lowerBound(value)
      const ties = upperBound(value) - below
      return (below + ties / 2) / sorted.length
    },
  }
}
