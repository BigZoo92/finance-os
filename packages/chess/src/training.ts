import type { ChessGameView } from './game-view'
import { type Motif, museumPieces } from './museum'
import { mean } from './stats'

/**
 * Training Forge: exercises built only from positions of the player's completed
 * games (the decision before a mistake), scheduled with SM-2 (SuperMemo 2,
 * Wozniak 1990): EF' = EF + (0.1 − (5 − q)(0.08 + (5 − q)0.02)), EF ≥ 1.3,
 * intervals 1, 6, then I × EF. A grade below 3 restarts the repetitions.
 * Mastery = share of exercises with at least 3 successful repetitions.
 * Transfer evidence compares the rate of the same motif in games played after
 * an exercise was first mastered with the rate before it.
 */

export interface Exercise {
  readonly id: string
  readonly gameId: string
  readonly ply: number
  readonly fen: string
  /** Engine first choice in SAN: hidden until the attempt (practice mode). */
  readonly solutionSan: string
  readonly motif: Motif
  /** 1 (easy) to 5 (hard), from the ES loss of the original mistake. */
  readonly difficulty: number
}

export const buildExercises = (views: readonly ChessGameView[]): Exercise[] =>
  museumPieces(views)
    .filter(piece => piece.bestSan !== null)
    .map(piece => ({
      id: `${piece.gameId}#${piece.ply}`,
      gameId: piece.gameId,
      ply: piece.ply,
      fen: piece.fenBefore,
      solutionSan: piece.bestSan ?? '',
      motif: piece.motif,
      difficulty: Math.min(5, Math.max(1, Math.round(piece.esLoss * 10))),
    }))

export interface CardState {
  readonly exerciseId: string
  readonly repetitions: number
  readonly easiness: number
  readonly intervalDays: number
  /** `YYYY-MM-DD` */
  readonly dueOn: string
  readonly masteredOn: string | null
  readonly history: readonly { readonly on: string; readonly grade: number }[]
}

export const newCard = (exerciseId: string, today: string): CardState => ({
  exerciseId,
  repetitions: 0,
  easiness: 2.5,
  intervalDays: 0,
  dueOn: today,
  masteredOn: null,
  history: [],
})

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** SM-2 review. `grade` 0..5 (5 = instant correct, < 3 = failed). */
export const review = (card: CardState, grade: number, today: string): CardState => {
  const q = Math.max(0, Math.min(5, Math.round(grade)))
  const easiness = Math.max(1.3, card.easiness + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
  const repetitions = q < 3 ? 0 : card.repetitions + 1
  const intervalDays =
    q < 3
      ? 1
      : repetitions === 1
        ? 1
        : repetitions === 2
          ? 6
          : Math.round(card.intervalDays * easiness)
  return {
    exerciseId: card.exerciseId,
    repetitions,
    easiness,
    intervalDays,
    dueOn: addDays(today, intervalDays),
    masteredOn: card.masteredOn ?? (repetitions >= 3 ? today : null),
    history: [...card.history, { on: today, grade: q }],
  }
}

/** Adaptive difficulty: target the level where recent success rate is near 70 %. */
export const nextDifficulty = (recentGrades: readonly number[], current: number): number => {
  const recent = recentGrades.slice(-10)
  if (recent.length < 5) return current
  const success = recent.filter(g => g >= 3).length / recent.length
  if (success > 0.8) return Math.min(5, current + 1)
  if (success < 0.6) return Math.max(1, current - 1)
  return current
}

export const dueExercises = (
  exercises: readonly Exercise[],
  cards: ReadonlyMap<string, CardState>,
  today: string,
  limit = 10
) =>
  exercises
    .filter(exercise => {
      const card = cards.get(exercise.id)
      return !card || card.dueOn <= today
    })
    .slice(0, limit)

export const mastery = (exercises: readonly Exercise[], cards: ReadonlyMap<string, CardState>) => {
  const mastered = exercises.filter(e => (cards.get(e.id)?.masteredOn ?? null) !== null).length
  return {
    total: exercises.length,
    mastered,
    share: exercises.length === 0 ? null : mastered / exercises.length,
  }
}

/** Transfer: per motif, mistakes per game before vs after the first mastered exercise of that motif. */
export const transferEvidence = (
  views: readonly ChessGameView[],
  exercises: readonly Exercise[],
  cards: ReadonlyMap<string, CardState>
) => {
  const pieces = museumPieces(views)
  const motifs = [...new Set(exercises.map(e => e.motif))]
  return motifs.flatMap(motif => {
    const masteredDates = exercises
      .filter(e => e.motif === motif)
      .map(e => cards.get(e.id)?.masteredOn ?? null)
      .filter((d): d is string => d !== null)
      .sort()
    const pivot = masteredDates[0]
    if (!pivot) return []
    const before = views.filter(v => v.date !== null && v.date < pivot)
    const after = views.filter(v => v.date !== null && v.date >= pivot)
    const rate = (list: readonly ChessGameView[]) => {
      const ids = new Set(list.map(v => v.id))
      return list.length === 0
        ? null
        : pieces.filter(p => p.motif === motif && ids.has(p.gameId)).length / list.length
    }
    return [
      {
        motif,
        masteredOn: pivot,
        gamesBefore: before.length,
        gamesAfter: after.length,
        rateBefore: rate(before),
        rateAfter: rate(after),
      },
    ]
  })
}

/** Minimum games on each side of the mastery date before a transfer is read. */
export const TRANSFER_MIN_GAMES = 5

/**
 * Transfer to real games with a control: per mastered motif, the change in its rate
 * per game after mastery, minus the change of every other motif over the same split
 * (difference in differences). A negative `effect` means fewer of these mistakes
 * than the general trend predicts; it is an association, not a proof of causality.
 */
export const transferReport = (
  views: readonly ChessGameView[],
  exercises: readonly Exercise[],
  cards: ReadonlyMap<string, CardState>
) => {
  const pieces = museumPieces(views)
  return transferEvidence(views, exercises, cards).map(row => {
    const ids = (after: boolean) =>
      new Set(
        views
          .filter(
            v => v.date !== null && (after ? v.date >= row.masteredOn : v.date < row.masteredOn)
          )
          .map(v => v.id)
      )
    const before = ids(false)
    const after = ids(true)
    const controlRate = (set: ReadonlySet<string>) =>
      set.size === 0
        ? null
        : pieces.filter(p => p.motif !== row.motif && set.has(p.gameId)).length / set.size
    const controlBefore = controlRate(before)
    const controlAfter = controlRate(after)
    const enough = row.gamesBefore >= TRANSFER_MIN_GAMES && row.gamesAfter >= TRANSFER_MIN_GAMES
    const effect =
      !enough ||
      row.rateBefore === null ||
      row.rateAfter === null ||
      controlBefore === null ||
      controlAfter === null
        ? null
        : row.rateAfter - row.rateBefore - (controlAfter - controlBefore)
    return {
      ...row,
      controlBefore,
      controlAfter,
      effect,
      status: enough ? ('measured' as const) : ('insufficient' as const),
    }
  })
}

export const averageDifficulty = (exercises: readonly Exercise[]) =>
  mean(exercises.map(e => e.difficulty))
