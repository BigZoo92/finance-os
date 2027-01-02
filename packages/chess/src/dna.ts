import type { ChessGameView, MoveView } from './game-view'
import { gameAccuracy } from './game-view'
import { mean } from './stats'

/**
 * Chess DNA: descriptive dimensions in [0, 100], each with its formula, the games
 * it rests on, n and its limits. A dimension below its minimum sample is null.
 * Archetypes are playful labels picked from the two strongest dimensions; they are
 * descriptions of past games, not judgements of a person.
 */

export interface DnaDimension {
  readonly id: DnaDimensionId
  readonly label: string
  readonly value: number | null
  readonly formula: string
  readonly n: number
  readonly evidenceGameIds: readonly string[]
  readonly limits: string
}

export type DnaDimensionId =
  | 'precision'
  | 'tactics'
  | 'endurance'
  | 'clock'
  | 'conversion'
  | 'resilience'
  | 'initiative'
  | 'openings'
  | 'endgames'

const MIN_GAMES = 5
const clamp = (value: number) => Math.max(0, Math.min(100, value))
const playerMoves = (view: ChessGameView) => view.moves.filter(move => move.isPlayer)
const analysed = (moves: readonly MoveView[]) => moves.filter(move => move.esLoss !== null)

const dimension = (
  id: DnaDimensionId,
  label: string,
  formula: string,
  limits: string,
  games: readonly ChessGameView[],
  value: number | null,
  n: number
): DnaDimension => ({
  id,
  label,
  formula,
  limits,
  n,
  value: n < MIN_GAMES || value === null ? null : clamp(value),
  evidenceGameIds: games.map(game => game.id),
})

const accuracyOf = (moves: readonly MoveView[]) =>
  mean(analysed(moves).map(move => move.accuracy ?? 0))

export const computeDna = (views: readonly ChessGameView[]): DnaDimension[] => {
  const analysedGames = views.filter(view => gameAccuracy(view) !== null)
  const accuracies = analysedGames.map(view => gameAccuracy(view) ?? 0)

  const allPlayer = analysedGames.flatMap(view => analysed(playerMoves(view)))
  const errors = allPlayer.filter(
    move => move.moveClass === 'mistake' || move.moveClass === 'blunder'
  )
  const missed = errors.filter(move => move.missedTactic || move.missedMate)

  const early = analysedGames.flatMap(view => analysed(playerMoves(view)).filter(m => m.ply <= 40))
  const late = analysedGames.flatMap(view => analysed(playerMoves(view)).filter(m => m.ply > 60))
  const earlyAcc = accuracyOf(early)
  const lateAcc = accuracyOf(late)

  const clocked = views.filter(view => playerMoves(view).some(move => move.clockMs !== null))
  const timeTrouble = clocked.filter(view => {
    const base = (view.baseSeconds ?? 0) * 1000
    return base > 0 && playerMoves(view).some(m => m.clockMs !== null && m.clockMs < base * 0.1)
  })

  const winning = analysedGames.filter(view =>
    playerMoves(view).some(m => (m.esAfter ?? 0) >= 0.85)
  )
  const converted = winning.filter(view => view.outcome === 'win')
  const losing = analysedGames.filter(view =>
    playerMoves(view).some(m => m.esAfter !== null && m.esAfter <= 0.15)
  )
  const saved = losing.filter(view => view.outcome !== 'loss')

  const forcing = allPlayer.filter(m => m.check || m.capture !== null).length

  const openingMoves = analysedGames.flatMap(view =>
    analysed(playerMoves(view)).filter(m => m.ply <= 24)
  )
  const endgameMoves = analysedGames.flatMap(view =>
    analysed(playerMoves(view)).filter(m => (m.featuresBefore?.phase ?? 24) <= 6)
  )

  return [
    dimension(
      'precision',
      'Précision',
      'Moyenne des précisions par partie (100 × exp(−5 × perte d’espérance))',
      'Mesure moteur rapide, budget fixe. Pas comparable aux scores d’autres sites.',
      analysedGames,
      mean(accuracies),
      analysedGames.length
    ),
    dimension(
      'tactics',
      'Vigilance tactique',
      '100 × (1 − erreurs où le meilleur coup était une prise, un échec ou un mat ÷ erreurs)',
      'Heuristique sur la nature du meilleur coup, pas une détection complète de motifs.',
      analysedGames,
      errors.length === 0 ? 100 : 100 * (1 - missed.length / errors.length),
      analysedGames.length
    ),
    dimension(
      'endurance',
      'Endurance',
      '50 + (précision après le coup 30 − précision avant le coup 20)',
      'Les longues parties sont plus rares. Biais de sélection possible.',
      analysedGames,
      earlyAcc === null || lateAcc === null ? null : 50 + (lateAcc - earlyAcc),
      late.length >= 20 ? analysedGames.length : 0
    ),
    dimension(
      'clock',
      'Maîtrise de la pendule',
      '100 × (1 − parties avec moins de 10 % du temps initial ÷ parties chronométrées)',
      'Pendules synthétisées pour la vitrine. Sans pendule, la dimension reste vide.',
      clocked,
      clocked.length === 0 ? null : 100 * (1 - timeTrouble.length / clocked.length),
      clocked.length
    ),
    dimension(
      'conversion',
      'Conversion',
      '100 × parties gagnées ÷ parties où l’espérance a atteint 85 %',
      'Un abandon adverse précoce compte comme conversion.',
      winning,
      winning.length === 0 ? null : (100 * converted.length) / winning.length,
      winning.length
    ),
    dimension(
      'resilience',
      'Ressource',
      '100 × parties non perdues ÷ parties où l’espérance est tombée sous 15 %',
      'Dépend aussi des erreurs adverses.',
      losing,
      losing.length === 0 ? null : (100 * saved.length) / losing.length,
      losing.length
    ),
    dimension(
      'initiative',
      'Initiative',
      '100 × coups forçants (prises et échecs) ÷ coups joués × 2,5',
      'Proxy de style, pas de qualité.',
      analysedGames,
      allPlayer.length === 0 ? null : (250 * forcing) / allPlayer.length,
      analysedGames.length
    ),
    dimension(
      'openings',
      'Ouvertures',
      'Précision moyenne des 12 premiers coups du joueur',
      'Les coups de livre comptent comme coups joués.',
      analysedGames,
      accuracyOf(openingMoves),
      analysedGames.length
    ),
    dimension(
      'endgames',
      'Finales',
      'Précision moyenne quand la phase matérielle est ≤ 6',
      'Peu de parties atteignent la finale. Lire avec n.',
      analysedGames,
      accuracyOf(endgameMoves),
      endgameMoves.length >= 15
        ? new Set(
            analysedGames
              .filter(v => playerMoves(v).some(m => (m.featuresBefore?.phase ?? 24) <= 6))
              .map(v => v.id)
          ).size
        : 0
    ),
  ]
}

export interface Archetype {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly basedOn: readonly DnaDimensionId[]
}

const ARCHETYPES: Record<DnaDimensionId, { readonly name: string; readonly description: string }> =
  {
    precision: {
      name: 'Le Sculpteur',
      description: 'Taille ses coups au plus juste et laisse peu d’éclats.',
    },
    tactics: {
      name: 'Le Guetteur',
      description: 'Voit passer les coups forçants avant qu’ils ne frappent.',
    },
    endurance: { name: 'Le Marathonien', description: 'Gagne en netteté quand la partie s’étire.' },
    clock: { name: 'L’Horloger', description: 'Garde du temps pour les moments qui comptent.' },
    conversion: {
      name: 'Le Notaire',
      description: 'Un avantage obtenu devient presque toujours un point.',
    },
    resilience: { name: 'Le Funambule', description: 'Trouve des ressources au bord du vide.' },
    initiative: { name: 'L’Incendiaire', description: 'Préfère les positions où ça brûle.' },
    openings: {
      name: 'L’Architecte',
      description: 'Pose des fondations solides dès les premiers coups.',
    },
    endgames: { name: 'L’Alchimiste', description: 'Transforme les finales arides en or.' },
  }

export const pickArchetype = (dimensions: readonly DnaDimension[]): Archetype | null => {
  const ranked = dimensions
    .filter((d): d is DnaDimension & { value: number } => d.value !== null)
    .sort((a, b) => b.value - a.value)
  const top = ranked[0]
  if (!top) return null
  const second = ranked[1]
  const base = ARCHETYPES[top.id]
  return {
    id: top.id,
    name: base.name,
    description: second
      ? `${base.description} Trait secondaire : ${second.label.toLowerCase()}.`
      : base.description,
    basedOn: second ? [top.id, second.id] : [top.id],
  }
}

export interface DnaPeriod {
  /** Calendar month `YYYY-MM` (UTC game date). */
  readonly id: string
  readonly games: number
  readonly dimensions: readonly {
    readonly id: DnaDimensionId
    readonly value: number | null
    readonly n: number
  }[]
}

/**
 * DNA per calendar month, for time comparisons (scrubber and ghost window). Months
 * with fewer than `minGames` dated games are left out rather than shown as noise;
 * inside a kept month each dimension still applies its own minimum sample.
 */
export const dnaPeriods = (views: readonly ChessGameView[], minGames = MIN_GAMES): DnaPeriod[] => {
  const months = new Map<string, ChessGameView[]>()
  for (const view of views) {
    if (!view.date) continue
    const month = view.date.slice(0, 7)
    months.set(month, [...(months.get(month) ?? []), view])
  }
  return [...months.entries()]
    .filter(([, list]) => list.length >= minGames)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, list]) => ({
      id,
      games: list.length,
      dimensions: computeDna(list).map(d => ({ id: d.id, value: d.value, n: d.n })),
    }))
}
