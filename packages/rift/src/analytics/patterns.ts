import {
  benjaminiHochberg,
  compareProportions,
  MIN_N,
  type ProportionComparison,
} from '../core/stats'
/**
 * Pattern Detector. Each hypothesis splits the player's games into a group and
 * the rest, compares win rates (two-proportion test, Cohen's h, 95 % interval),
 * then the family of tests is corrected with Benjamini-Hochberg. A pattern is
 * reported as detected only when q < fdr and both groups reach MIN_N.comparison.
 */
import type { ParticipantGame } from '../model'
import { championName, type ChampionNamer } from '../static/champions'

export type PatternFamily =
  | 'session'
  | 'tilt'
  | 'duration'
  | 'matchup'
  | 'pool'
  | 'schedule'
  | 'role'

export type Pattern = {
  id: string
  family: PatternFamily
  label: string
  groupLabel: string
  restLabel: string
  comparison: ProportionComparison
  qValue: number
  detected: boolean
  groupMatchIds: string[]
}

type Hypothesis = {
  id: string
  family: PatternFamily
  label: string
  groupLabel: string
  restLabel: string
  inGroup: (game: ParticipantGame, context: GameContext) => boolean
}

type GameContext = {
  previous: ParticipantGame | null
  championGameNumber: number
  mainRole: string
}

const hourUtc = (iso: string) => new Date(iso).getUTCHours()

export const detectPatterns = (
  games: readonly ParticipantGame[],
  options: { fdr?: number; minN?: number } = {},
  names: ChampionNamer = championName
) => {
  const fdr = options.fdr ?? 0.1
  const minN = options.minN ?? MIN_N.comparison
  const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  const roleCounts = new Map<string, number>()
  for (const game of sorted) roleCounts.set(game.role, (roleCounts.get(game.role) ?? 0) + 1)
  const mainRole =
    [...roleCounts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? 'MIDDLE'
  const seen = new Map<number, number>()
  const contexts = sorted.map((game, index) => {
    const championGameNumber = (seen.get(game.championId) ?? 0) + 1
    seen.set(game.championId, championGameNumber)
    const previous = sorted[index - 1]
    return {
      game,
      context: {
        previous: previous && previous.sessionId === game.sessionId ? previous : null,
        championGameNumber,
        mainRole,
      },
    }
  })

  const hypotheses: Hypothesis[] = [
    {
      id: 'session-late',
      family: 'session',
      label: 'Fin de session',
      groupLabel: '3e partie de session ou plus',
      restLabel: '1re et 2e parties',
      inGroup: game => (game.sessionIndex ?? 1) >= 3,
    },
    {
      id: 'after-loss',
      family: 'tilt',
      label: 'Après une défaite',
      groupLabel: 'Partie qui suit une défaite',
      restLabel: 'Autres parties',
      inGroup: (_, context) => context.previous !== null && !context.previous.win,
    },
    {
      id: 'long-games',
      family: 'duration',
      label: 'Parties longues',
      groupLabel: 'Plus de 32 min',
      restLabel: '32 min ou moins',
      inGroup: game => game.durationMin > 32,
    },
    {
      id: 'new-champion',
      family: 'pool',
      label: 'Champion récent',
      groupLabel: '15 premières parties sur un champion',
      restLabel: 'Champions maîtrisés',
      inGroup: (_, context) => context.championGameNumber <= 15,
    },
    {
      id: 'late-night',
      family: 'schedule',
      label: 'Parties tardives',
      groupLabel: 'Début après 21 h UTC',
      restLabel: 'Avant 21 h UTC',
      inGroup: game => hourUtc(game.startedAt) >= 21,
    },
    {
      id: 'blue-side',
      family: 'schedule',
      label: 'Côté bleu',
      groupLabel: 'Équipe bleue',
      restLabel: 'Équipe rouge',
      inGroup: game => game.teamId === 100,
    },
    {
      id: 'off-role',
      family: 'role',
      label: 'Hors rôle principal',
      groupLabel: 'Rôle secondaire',
      restLabel: 'Rôle principal',
      inGroup: (game, context) => game.role !== context.mainRole,
    },
  ]
  const opponentCounts = new Map<number, number>()
  for (const game of sorted) {
    if (game.opponentChampionId !== null)
      opponentCounts.set(
        game.opponentChampionId,
        (opponentCounts.get(game.opponentChampionId) ?? 0) + 1
      )
  }
  for (const [opponent, count] of opponentCounts) {
    if (count < 8) continue
    hypotheses.push({
      id: `matchup-${opponent}`,
      family: 'matchup',
      label: `Face à ${names(opponent)}`,
      groupLabel: `Contre ${names(opponent)}`,
      restLabel: 'Autres adversaires',
      inGroup: game => game.opponentChampionId === opponent,
    })
  }

  const drafts = hypotheses.map(hypothesis => {
    const group = contexts
      .filter(({ game, context }) => hypothesis.inGroup(game, context))
      .map(({ game }) => game)
    const groupIds = new Set(group.map(game => game.matchId))
    const rest = sorted.filter(game => !groupIds.has(game.matchId))
    const comparison = compareProportions(
      group.filter(game => game.win).length,
      group.length,
      rest.filter(game => game.win).length,
      rest.length,
      minN
    )
    return { hypothesis, comparison, groupMatchIds: group.map(game => game.matchId) }
  })
  const qValues = benjaminiHochberg(drafts.map(draft => draft.comparison.pValue))
  const patterns: Pattern[] = drafts.map((draft, index) => {
    const qValue = qValues[index] ?? 1
    return {
      id: draft.hypothesis.id,
      family: draft.hypothesis.family,
      label: draft.hypothesis.label,
      groupLabel: draft.hypothesis.groupLabel,
      restLabel: draft.hypothesis.restLabel,
      comparison: draft.comparison,
      qValue,
      detected: draft.comparison.status === 'ok' && qValue < fdr,
      groupMatchIds: draft.groupMatchIds,
    }
  })
  return {
    n: sorted.length,
    tests: patterns.length,
    fdr,
    patterns: patterns.sort((left, right) => left.qValue - right.qValue),
    method:
      'Taux de victoire du groupe contre le reste, test de deux proportions, taille d’effet h de Cohen, correction de Benjamini-Hochberg sur toutes les hypothèses testées.',
    limits: [
      'Corrélation, pas causalité : un groupe peut différer sur d’autres facteurs.',
      'Seuil de 15 parties par groupe.',
    ],
  }
}
