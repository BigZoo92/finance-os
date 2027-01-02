import {
  compareMeans,
  compareProportions,
  MIN_N,
  mean,
  type Interval,
  wilsonInterval,
} from '../core/stats'
/**
 * Evidence-first Coach. Deterministic answers to a fixed set of questions: every
 * claim carries its kind (observed, computed, estimate, hypothesis), n, interval
 * when relevant and evidence ids. Says "données insuffisantes" instead of guessing.
 * Works without any LLM. Post-match only: never live advice.
 */
import type { ParticipantGame } from '../model'
import { championName, type ChampionNamer } from '../static/champions'
import { durationProfile } from './meta'
import { METRICS, type MetricId, metricValues } from './metrics'
import { detectPatterns } from './patterns'
import { componentPercentiles, indexPopulation } from './player-dna'

export const COACH_QUESTIONS = [
  { id: 'why-losing-champion', label: 'Pourquoi je perds avec ce champion ?', needsChampion: true },
  {
    id: 'early-vs-late',
    label: 'Suis-je meilleur en début ou en fin de partie ?',
    needsChampion: false,
  },
  { id: 'improvement-axes', label: 'Quels sont mes axes d’amélioration ?', needsChampion: false },
  {
    id: 'best-champions',
    label: 'Sur quels champions suis-je le plus solide ?',
    needsChampion: false,
  },
  { id: 'tilt', label: 'Est-ce que je joue moins bien en fin de session ?', needsChampion: false },
] as const

export type CoachQuestionId = (typeof COACH_QUESTIONS)[number]['id']

export type CoachClaim = {
  text: string
  kind: 'observed' | 'computed' | 'estimate' | 'hypothesis'
  n: number
  value?: number
  interval?: Interval
  evidenceIds: string[]
}

export type CoachAnswer = {
  questionId: CoachQuestionId
  question: string
  status: 'ok' | 'insufficient-data'
  summary: string
  claims: CoachClaim[]
  limits: string[]
  suggestedQuestMetric: MetricId | null
}

const pct = (value: number) => `${Math.round(value * 100)} %`
const INSUFFICIENT = 'Données insuffisantes pour répondre avec rigueur.'

const insufficient = (
  questionId: CoachQuestionId,
  question: string,
  n: number,
  needed: number
): CoachAnswer => ({
  questionId,
  question,
  status: 'insufficient-data',
  summary: INSUFFICIENT,
  claims: [
    {
      text: `${n} parties disponibles, ${needed} nécessaires.`,
      kind: 'observed',
      n,
      evidenceIds: [],
    },
  ],
  limits: ['Aucune conclusion n’est tirée sous le seuil d’échantillon.'],
  suggestedQuestMetric: null,
})

export const askCoach = (
  questionId: CoachQuestionId,
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[],
  options: { championId?: number } = {},
  names: ChampionNamer = championName
): CoachAnswer => {
  const question = COACH_QUESTIONS.find(item => item.id === questionId)?.label ?? questionId
  switch (questionId) {
    case 'why-losing-champion':
      return whyLosingWithChampion(question, games, population, options.championId, names)
    case 'early-vs-late':
      return earlyVsLate(question, games)
    case 'improvement-axes':
      return improvementAxes(question, games, population)
    case 'best-champions':
      return bestChampions(question, games, names)
    case 'tilt':
      return tilt(question, games)
  }
}

const whyLosingWithChampion = (
  question: string,
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[],
  championId: number | undefined,
  names: ChampionNamer
): CoachAnswer => {
  if (championId === undefined)
    return insufficient('why-losing-champion', question, 0, MIN_N.comparison)
  const own = games.filter(game => game.championId === championId)
  if (own.length < MIN_N.comparison)
    return insufficient('why-losing-champion', question, own.length, MIN_N.comparison)
  const name = names(championId)
  const others = games.filter(game => game.championId !== championId)
  const reference = population.filter(row => row.championId === championId)
  const wins = own.filter(game => game.win).length
  const claims: CoachClaim[] = [
    {
      text: `${wins} victoires sur ${own.length} parties avec ${name} (${pct(wins / own.length)}).`,
      kind: 'observed',
      n: own.length,
      value: wins / own.length,
      interval: wilsonInterval(wins, own.length),
      evidenceIds: own.map(game => game.matchId),
    },
  ]
  const axes: { id: MetricId; comparison: ReturnType<typeof compareMeans> }[] = (
    ['goldDiff10', 'deathsPer10', 'csPerMin', 'killParticipation'] as MetricId[]
  ).map(id => ({
    id,
    comparison: compareMeans(metricValues(own, id), metricValues(reference, id)),
  }))
  const worst = axes
    .filter(axis => axis.comparison.status === 'ok')
    .map(axis => ({
      ...axis,
      signed: METRICS[axis.id].higherIsBetter
        ? axis.comparison.effectSize
        : -axis.comparison.effectSize,
    }))
    .sort((left, right) => left.signed - right.signed)
  for (const axis of worst.slice(0, 2)) {
    const metric = METRICS[axis.id]
    const below = axis.signed < 0 && axis.comparison.pValue < 0.05
    claims.push({
      text: `${metric.label} : ${axis.comparison.mean1.toFixed(1)} contre ${axis.comparison.mean2.toFixed(1)} pour les joueurs de ${name} de la population${below ? ', écart net' : ', écart non significatif'}.`,
      kind: 'computed',
      n: axis.comparison.n1,
      value: axis.comparison.difference,
      interval: axis.comparison.interval,
      evidenceIds: own.slice(-10).map(game => game.matchId),
    })
  }
  const late = own.filter(game => game.durationMin > 30)
  const early = own.filter(game => game.durationMin <= 30)
  const lateComparison = compareProportions(
    late.filter(game => game.win).length,
    late.length,
    early.filter(game => game.win).length,
    early.length,
    8
  )
  if (lateComparison.status === 'ok') {
    claims.push({
      text: `Parties de plus de 30 min : ${pct(lateComparison.p1)} de victoires contre ${pct(lateComparison.p2)} pour les plus courtes.`,
      kind: 'computed',
      n: late.length + early.length,
      value: lateComparison.difference,
      interval: lateComparison.interval,
      evidenceIds: late.map(game => game.matchId),
    })
    if (lateComparison.interval.high < 0) {
      claims.push({
        text: `Hypothèse : avec ${name}, vos avances ne se convertissent pas en fin de partie.`,
        kind: 'hypothesis',
        n: late.length,
        evidenceIds: late.map(game => game.matchId),
      })
    }
  }
  const opponents = new Map<number, ParticipantGame[]>()
  for (const game of own) {
    if (game.opponentChampionId === null) continue
    const list = opponents.get(game.opponentChampionId) ?? []
    list.push(game)
    opponents.set(game.opponentChampionId, list)
  }
  const hardest = [...opponents.entries()]
    .filter(([, list]) => list.length >= 5)
    .map(([opponent, list]) => ({
      opponent,
      list,
      rate: list.filter(game => game.win).length / list.length,
    }))
    .sort((left, right) => left.rate - right.rate)[0]
  if (hardest) {
    claims.push({
      text: `Matchup le plus difficile observé : ${names(hardest.opponent)} (${hardest.list.filter(game => game.win).length} sur ${hardest.list.length}).`,
      kind: 'observed',
      n: hardest.list.length,
      value: hardest.rate,
      interval: wilsonInterval(hardest.list.filter(game => game.win).length, hardest.list.length),
      evidenceIds: hardest.list.map(game => game.matchId),
    })
  }
  const otherRate =
    others.length > 0 ? others.filter(game => game.win).length / others.length : null
  return {
    questionId: 'why-losing-champion',
    question,
    status: 'ok',
    summary:
      otherRate === null
        ? `${name} : ${pct(wins / own.length)} de victoires.`
        : `${name} : ${pct(wins / own.length)} de victoires contre ${pct(otherRate)} sur vos autres champions.`,
    claims,
    limits: [
      'Comparaison observationnelle avec la population : les adversaires et les patchs diffèrent.',
      'Une hypothèse doit être vérifiée sur les prochaines parties.',
    ],
    suggestedQuestMetric: worst[0]?.id ?? null,
  }
}

const earlyVsLate = (question: string, games: readonly ParticipantGame[]): CoachAnswer => {
  if (games.length < MIN_N.distribution)
    return insufficient('early-vs-late', question, games.length, MIN_N.distribution)
  const profile = durationProfile(games)
  const ahead = games.filter(game => (game.teamGoldDiff[15] ?? 0) > 1000)
  const behind = games.filter(
    game => game.teamGoldDiff.length > 15 && (game.teamGoldDiff[15] ?? 0) < -1000
  )
  const claims: CoachClaim[] = profile.map(bucket => ({
    text: `${bucket.label} : ${bucket.winRate === null ? 'aucune partie' : `${pct(bucket.winRate)} de victoires`} (${bucket.n} parties).`,
    kind: 'observed' as const,
    n: bucket.n,
    ...(bucket.winRate === null ? {} : { value: bucket.winRate }),
    interval: bucket.wilson,
    evidenceIds: [],
  }))
  claims.push({
    text: `Avec plus de 1 000 or d’avance d’équipe à 15 min, vous gagnez ${ahead.length > 0 ? pct(ahead.filter(game => game.win).length / ahead.length) : 'n/a'} des parties.`,
    kind: 'computed',
    n: ahead.length,
    interval: wilsonInterval(ahead.filter(game => game.win).length, ahead.length),
    evidenceIds: ahead.map(game => game.matchId),
  })
  claims.push({
    text: `En retard de plus de 1 000 or à 15 min, vous remontez ${behind.length > 0 ? pct(behind.filter(game => game.win).length / behind.length) : 'n/a'} des parties.`,
    kind: 'computed',
    n: behind.length,
    interval: wilsonInterval(behind.filter(game => game.win).length, behind.length),
    evidenceIds: behind.map(game => game.matchId),
  })
  const short = profile[0]
  const long = profile[2]
  const comparison =
    short && long
      ? compareProportions(
          Math.round((long.winRate ?? 0) * long.n),
          long.n,
          Math.round((short.winRate ?? 0) * short.n),
          short.n
        )
      : null
  const summary =
    comparison && comparison.status === 'ok' && comparison.pValue < 0.05
      ? comparison.difference > 0
        ? 'Vous êtes plus solide dans les parties longues.'
        : 'Vous êtes plus solide dans les parties courtes.'
      : 'Pas de différence nette entre parties courtes et longues.'
  return {
    questionId: 'early-vs-late',
    question,
    status: 'ok',
    summary,
    claims,
    limits: ['La durée d’une partie dépend aussi de son issue : corrélation, pas causalité.'],
    suggestedQuestMetric: null,
  }
}

const improvementAxes = (
  question: string,
  games: readonly ParticipantGame[],
  population: readonly ParticipantGame[]
): CoachAnswer => {
  if (games.length < MIN_N.distribution)
    return insufficient('improvement-axes', question, games.length, MIN_N.distribution)
  const recent = [...games]
    .sort((left, right) => left.startedAt.localeCompare(right.startedAt))
    .slice(-50)
  const index = indexPopulation(population)
  const ids: MetricId[] = [
    'csPerMin',
    'deathsPer10',
    'visionPerMin',
    'goldDiff10',
    'killParticipation',
    'objectiveParticipation',
    'damageShare',
  ]
  const ranked = ids
    .map(id => {
      const percentiles = componentPercentiles(recent, index, id)
      return {
        id,
        percentile: percentiles.length > 0 ? mean(percentiles) : Number.NaN,
        n: percentiles.length,
      }
    })
    .filter(item => Number.isFinite(item.percentile))
    .sort((left, right) => left.percentile - right.percentile)
  const claims: CoachClaim[] = ranked.slice(0, 3).map(item => ({
    text: `${METRICS[item.id].label} : percentile ${Math.round(item.percentile * 100)} face aux joueurs du même rôle.`,
    kind: 'computed',
    n: item.n,
    value: item.percentile,
    evidenceIds: recent.slice(-10).map(game => game.matchId),
  }))
  const strongest = ranked[ranked.length - 1]
  if (strongest) {
    claims.push({
      text: `Point fort : ${METRICS[strongest.id].label} (percentile ${Math.round(strongest.percentile * 100)}).`,
      kind: 'computed',
      n: strongest.n,
      value: strongest.percentile,
      evidenceIds: [],
    })
  }
  return {
    questionId: 'improvement-axes',
    question,
    status: 'ok',
    summary: `Priorité : ${ranked[0] ? METRICS[ranked[0].id].label.toLowerCase() : 'aucune'}.`,
    claims,
    limits: [
      'Percentiles calculés sur vos 50 dernières parties face à la population de référence.',
    ],
    suggestedQuestMetric: ranked[0]?.id ?? null,
  }
}

const bestChampions = (
  question: string,
  games: readonly ParticipantGame[],
  names: ChampionNamer
): CoachAnswer => {
  const groups = new Map<number, ParticipantGame[]>()
  for (const game of games)
    groups.set(game.championId, [...(groups.get(game.championId) ?? []), game])
  const eligible = [...groups.entries()].filter(([, list]) => list.length >= 10)
  if (eligible.length === 0) return insufficient('best-champions', question, games.length, 10)
  const ranked = eligible
    .map(([championId, list]) => {
      const wins = list.filter(game => game.win).length
      return { championId, list, wins, interval: wilsonInterval(wins, list.length) }
    })
    .sort((left, right) => right.interval.low - left.interval.low)
  return {
    questionId: 'best-champions',
    question,
    status: 'ok',
    summary: `Champion le plus fiable : ${names(ranked[0]!.championId)} (borne basse de l’intervalle la plus haute).`,
    claims: ranked.slice(0, 4).map(item => ({
      text: `${names(item.championId)} : ${item.wins} sur ${item.list.length}, intervalle ${pct(item.interval.low)} à ${pct(item.interval.high)}.`,
      kind: 'computed' as const,
      n: item.list.length,
      value: item.wins / item.list.length,
      interval: item.interval,
      evidenceIds: item.list.map(game => game.matchId),
    })),
    limits: ['Classement par borne basse de Wilson pour ne pas favoriser les petits échantillons.'],
    suggestedQuestMetric: null,
  }
}

const tilt = (question: string, games: readonly ParticipantGame[]): CoachAnswer => {
  if (games.length < MIN_N.distribution)
    return insufficient('tilt', question, games.length, MIN_N.distribution)
  const result = detectPatterns(games)
  const relevant = result.patterns.filter(
    pattern => pattern.family === 'session' || pattern.family === 'tilt'
  )
  const detected = relevant.filter(pattern => pattern.detected)
  return {
    questionId: 'tilt',
    question,
    status: 'ok',
    summary:
      detected.length > 0
        ? `Oui : ${detected.map(pattern => pattern.label.toLowerCase()).join(', ')}.`
        : 'Aucun effet de session détecté.',
    claims: relevant.map(pattern => ({
      text: `${pattern.groupLabel} : ${pct(pattern.comparison.p1)} contre ${pct(pattern.comparison.p2)} (${pattern.restLabel.toLowerCase()}), q = ${pattern.qValue.toFixed(3)}.`,
      kind: 'computed' as const,
      n: pattern.comparison.n1 + pattern.comparison.n2,
      value: pattern.comparison.difference,
      interval: pattern.comparison.interval,
      evidenceIds: pattern.groupMatchIds.slice(0, 30),
    })),
    limits: [
      `${result.tests} hypothèses testées, correction de Benjamini-Hochberg.`,
      'Corrélation, pas causalité.',
    ],
    suggestedQuestMetric: null,
  }
}
