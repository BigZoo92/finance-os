import { MIN_N, mean, quantile, type SampleStatus, sampleStatus } from '../core/stats'
/**
 * Progression: adaptive quests and the personal Mastery Tree (unofficial, personal,
 * never a Riot rank or MMR). Quest targets adapt to the player's own recent
 * distribution: target = 65th percentile of the last 30 games (easy 55th, hard 75th).
 */
import type { ParticipantGame } from '../model'
import { METRICS, type MetricId, metricValues } from './metrics'
import { componentPercentiles, indexPopulation } from './player-dna'

export type QuestDifficulty = 'easy' | 'medium' | 'hard'

const DIFFICULTY_QUANTILE: Record<QuestDifficulty, number> = {
  easy: 0.55,
  medium: 0.65,
  hard: 0.75,
}

export type Quest = {
  id: string
  metricId: MetricId
  title: string
  description: string
  difficulty: QuestDifficulty
  baseline: number
  target: number
  higherIsBetter: boolean
  windowGames: number
  startedAfter: string
  progress: {
    played: number
    met: number
    required: number
    status: 'active' | 'completed' | 'failed'
  }
  evidenceMatchIds: string[]
}

/** Metrics a quest may target, in priority order when percentiles tie. */
export const QUEST_METRICS: readonly MetricId[] = [
  'csPerMin',
  'deathsPer10',
  'visionPerMin',
  'goldDiff10',
  'killParticipation',
  'objectiveParticipation',
]

const formatTarget = (metricId: MetricId, value: number) => {
  const unit = METRICS[metricId].unit
  const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })
  return unit === '%' ? `${Math.round(value * 100)} %` : `${decimal.format(value)} ${unit}`
}

/**
 * Generate quests on the player's weakest axes (lowest percentile vs population),
 * starting after `startIndex` games (earlier games define the baseline), and
 * evaluate progress on the following games. Requires 30 baseline games.
 */
export const generateQuests = (
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[],
  options: {
    startIndex?: number
    count?: number
    windowGames?: number
    difficulty?: QuestDifficulty
  } = {}
): { status: SampleStatus; quests: Quest[] } => {
  const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  const startIndex = options.startIndex ?? Math.max(0, sorted.length - 20)
  const baselineGames = sorted.slice(Math.max(0, startIndex - 30), startIndex)
  const afterGames = sorted.slice(startIndex)
  const status = sampleStatus(baselineGames.length, MIN_N.distribution)
  if (status !== 'ok') return { status, quests: [] }
  const index = indexPopulation(population)
  const windowGames = options.windowGames ?? 10
  const difficulty = options.difficulty ?? 'medium'
  const ranked = QUEST_METRICS.map(metricId => ({
    metricId,
    percentile: mean(componentPercentiles(baselineGames, index, metricId)),
  }))
    .filter(item => Number.isFinite(item.percentile))
    .sort((left, right) => left.percentile - right.percentile)
    .slice(0, options.count ?? 3)

  const quests = ranked.map(({ metricId }) => {
    const metric = METRICS[metricId]
    const values = metricValues(baselineGames, metricId)
    const q = DIFFICULTY_QUANTILE[difficulty]
    const target = quantile(values, metric.higherIsBetter ? q : 1 - q)
    const window = afterGames.slice(0, windowGames)
    const metGames = window.filter(game => {
      const value = metric.value(game)
      return value !== null && (metric.higherIsBetter ? value >= target : value <= target)
    })
    const required = Math.ceil(windowGames * 0.6)
    const remaining = windowGames - window.length
    const progressStatus: Quest['progress']['status'] =
      metGames.length >= required
        ? 'completed'
        : metGames.length + remaining < required
          ? 'failed'
          : 'active'
    return {
      id: `quest-${metricId}-${baselineGames[baselineGames.length - 1]?.matchId ?? 'start'}`,
      metricId,
      title: `${metric.label} : ${metric.higherIsBetter ? 'au moins' : 'au plus'} ${formatTarget(metricId, target)}`,
      description: `Atteindre l’objectif dans ${required} des ${windowGames} prochaines parties.`,
      difficulty,
      baseline: quantile(values, 0.5),
      target,
      higherIsBetter: metric.higherIsBetter,
      windowGames,
      startedAfter: baselineGames[baselineGames.length - 1]?.startedAt ?? '',
      progress: { played: window.length, met: metGames.length, required, status: progressStatus },
      evidenceMatchIds: window.map(game => game.matchId),
    }
  })
  return { status, quests }
}

export type MasteryNode = {
  id: string
  label: string
  metricId: MetricId
  level: number
  percentile: number | null
  n: number
  requires: string[]
  unlocked: boolean
}

const TREE: readonly { id: string; label: string; metricId: MetricId; requires: string[] }[] = [
  { id: 'farm', label: 'Farm', metricId: 'csPerMin', requires: [] },
  { id: 'survival', label: 'Survie', metricId: 'deathsPer10', requires: [] },
  { id: 'lane', label: 'Phase de lane', metricId: 'goldDiff10', requires: ['farm'] },
  { id: 'vision', label: 'Vision', metricId: 'visionPerMin', requires: ['survival'] },
  { id: 'teamfight', label: 'Combats', metricId: 'killParticipation', requires: ['survival'] },
  { id: 'damage', label: 'Impact', metricId: 'damageShare', requires: ['lane'] },
  {
    id: 'objectives',
    label: 'Objectifs',
    metricId: 'objectiveParticipation',
    requires: ['vision', 'teamfight'],
  },
  { id: 'tempo', label: 'Tempo', metricId: 'goldDiff15', requires: ['lane', 'objectives'] },
]

/** Level thresholds on the mean population percentile: 20, 40, 60, 75, 90 → levels 1..5. */
export const MASTERY_THRESHOLDS = [0.2, 0.4, 0.6, 0.75, 0.9] as const

export const masteryTree = (
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[]
) => {
  const index = indexPopulation(population)
  const recent = [...games]
    .sort((left, right) => left.startedAt.localeCompare(right.startedAt))
    .slice(-50)
  const nodes: MasteryNode[] = TREE.map(node => {
    const percentiles = componentPercentiles(recent, index, node.metricId)
    const percentile = percentiles.length >= MIN_N.personal ? mean(percentiles) : null
    const level =
      percentile === null
        ? 0
        : MASTERY_THRESHOLDS.filter(threshold => percentile >= threshold).length
    return { ...node, level, percentile, n: percentiles.length, unlocked: false }
  })
  for (const node of nodes) {
    node.unlocked = node.requires.every(
      id => (nodes.find(other => other.id === id)?.level ?? 0) >= 2
    )
  }
  return {
    nodes,
    method:
      'Niveau 1 à 5 selon le percentile moyen des 50 dernières parties face à la population du même rôle. Une branche s’ouvre quand ses prérequis atteignent le niveau 2.',
    disclaimer:
      'Arbre personnel et non officiel. Ce n’est ni un rang Riot ni une estimation de MMR.',
  }
}
