import type { PositionFeatures } from './contracts/records'
import type { ChessGameView } from './game-view'
import { mean, seededRandom } from './stats'

/**
 * Chess Twin: structured feature vectors of positions before the player's moves and
 * an exact k-nearest-neighbour search (no vector database). Distance: Euclidean on
 * features scaled by fixed ranges, so every coordinate lies in [0, 1]:
 * phase/24, material balance/20 (clamped), mobility/60, king shield/3,
 * king attackers/6, passed, isolated and doubled pawns/4, and side to move.
 * Baseline for evaluation: a random neighbour, compared in tests by how often the
 * nearest neighbour shares the same move class family.
 */

export const TWIN_FEATURES = [
  'phase',
  'materialBalance',
  'mobilityOwn',
  'mobilityOpponent',
  'shieldOwn',
  'shieldOpponent',
  'attackersOnOwnKing',
  'attackersOnOpponentKing',
  'passedOwn',
  'passedOpponent',
  'isolatedOwn',
  'doubledOwn',
] as const

export type TwinVector = readonly number[]

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))

export const twinVector = (features: PositionFeatures, side: 'white' | 'black'): TwinVector => {
  const own = features[side]
  const opponent = features[side === 'white' ? 'black' : 'white']
  return [
    features.phase / 24,
    clamp01((own.material - opponent.material + 20) / 40),
    clamp01((own.mobility ?? 0) / 60),
    clamp01((opponent.mobility ?? 0) / 60),
    clamp01(own.kingShield / 3),
    clamp01(opponent.kingShield / 3),
    clamp01(own.kingAttackers / 6),
    clamp01(opponent.kingAttackers / 6),
    clamp01(own.passedPawns / 4),
    clamp01(opponent.passedPawns / 4),
    clamp01(own.isolatedPawns / 4),
    clamp01(own.doubledPawns / 4),
  ]
}

export const distance = (a: TwinVector, b: TwinVector): number => {
  let sum = 0
  for (let i = 0; i < a.length; i += 1) sum += ((a[i] ?? 0) - (b[i] ?? 0)) ** 2
  return Math.sqrt(sum)
}

export interface TwinEntry {
  readonly gameId: string
  readonly ply: number
  readonly fen: string
  readonly vector: TwinVector
  readonly esLoss: number | null
  readonly san: string
}

export const twinIndex = (views: readonly ChessGameView[]): TwinEntry[] =>
  views.flatMap(view =>
    view.moves.flatMap(move => {
      if (!move.isPlayer || !move.featuresBefore) return []
      return [
        {
          gameId: view.id,
          ply: move.ply,
          fen: move.fenBefore,
          vector: twinVector(move.featuresBefore, move.color),
          esLoss: move.esLoss,
          san: move.san,
        },
      ]
    })
  )

/** Exact kNN, excluding the query's own game. Ties are broken by game id then ply. */
export const nearestTwins = (index: readonly TwinEntry[], query: TwinEntry, k = 5) =>
  index
    .filter(entry => entry.gameId !== query.gameId)
    .map(entry => ({ entry, distance: distance(entry.vector, query.vector) }))
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        a.entry.gameId.localeCompare(b.entry.gameId) ||
        a.entry.ply - b.entry.ply
    )
    .slice(0, k)

/** A player move counts as an error from this expected-score loss (CHESS LAB "inaccuracy" bound). */
export const TWIN_ERROR_LOSS = 0.1

export type TwinMethodId = 'knn' | 'material' | 'random' | 'mean'

export interface TwinMethodScore {
  readonly id: TwinMethodId
  readonly label: string
  /** Mean absolute error of the predicted expected-score loss on held-out positions. */
  readonly mae: number | null
  /** Share of real errors among the 10 % held-out positions ranked most at risk. */
  readonly precisionAtTop: number | null
}

export interface TwinEvaluation {
  readonly k: number
  readonly trainGames: number
  readonly testGames: number
  readonly trainPositions: number
  readonly testPositions: number
  readonly errorLoss: number
  /** Share of held-out positions where the player erred (what a blind guess achieves). */
  readonly baseRate: number | null
  readonly methods: readonly TwinMethodScore[]
  readonly limits: string
}

const MATERIAL_ONLY = [0, 1] as const

const distanceOn = (a: TwinVector, b: TwinVector, dims: readonly number[] | null) => {
  if (!dims) return distance(a, b)
  let sum = 0
  for (const i of dims) sum += ((a[i] ?? 0) - (b[i] ?? 0)) ** 2
  return Math.sqrt(sum)
}

/** Mean loss of the k nearest training positions (insertion top-k, exact). */
const knnPrediction = (
  train: readonly { readonly vector: TwinVector; readonly loss: number }[],
  query: TwinVector,
  k: number,
  dims: readonly number[] | null
) => {
  const best: { d: number; loss: number }[] = []
  for (const entry of train) {
    const d = distanceOn(entry.vector, query, dims)
    if (best.length === k && d >= (best[k - 1]?.d ?? Number.POSITIVE_INFINITY)) continue
    let at = best.length
    while (at > 0 && (best[at - 1]?.d ?? 0) > d) at -= 1
    best.splice(at, 0, { d, loss: entry.loss })
    if (best.length > k) best.pop()
  }
  return mean(best.map(item => item.loss)) ?? 0
}

const scoreMethod = (
  id: TwinMethodId,
  label: string,
  predictions: readonly number[],
  actual: readonly number[],
  baseRate: number | null
): TwinMethodScore => {
  if (actual.length === 0) return { id, label, mae: null, precisionAtTop: null }
  const mae = mean(actual.map((value, i) => Math.abs(value - (predictions[i] ?? 0))))
  const constant = predictions.every(value => value === predictions[0])
  // A constant guess ranks nothing: its top decile is a random draw, i.e. the base rate.
  if (constant) return { id, label, mae, precisionAtTop: baseRate }
  const top = Math.max(1, Math.ceil(actual.length / 10))
  const ranked = actual
    .map((value, i) => ({ value, predicted: predictions[i] ?? 0, i }))
    .sort((a, b) => b.predicted - a.predicted || a.i - b.i)
    .slice(0, top)
  return {
    id,
    label,
    mae,
    precisionAtTop: ranked.filter(item => item.value >= TWIN_ERROR_LOSS).length / top,
  }
}

/**
 * Held-out evaluation of the Chess Twin: the oldest games form the index, the most
 * recent `testShare` of games are queries. Each method predicts the expected-score
 * loss of the player's move from its twins; kNN must beat the material-only kNN,
 * k random positions and the global mean to be worth showing as a signal.
 */
export const twinEvaluation = (
  views: readonly ChessGameView[],
  options: { readonly k?: number; readonly testShare?: number; readonly seed?: number } = {}
): TwinEvaluation => {
  const k = options.k ?? 10
  const sorted = [...views].sort(
    (a, b) => (a.playedAt ?? '').localeCompare(b.playedAt ?? '') || a.id.localeCompare(b.id)
  )
  const testGames = Math.ceil(sorted.length * (options.testShare ?? 0.2))
  const trainViews = sorted.slice(0, sorted.length - testGames)
  const testViews = sorted.slice(sorted.length - testGames)
  const usable = (list: readonly ChessGameView[]) =>
    twinIndex(list).flatMap(entry =>
      entry.esLoss === null ? [] : [{ vector: entry.vector, loss: entry.esLoss }]
    )
  const train = usable(trainViews)
  const test = usable(testViews)
  const actual = test.map(entry => entry.loss)
  const baseRate =
    actual.length === 0
      ? null
      : actual.filter(loss => loss >= TWIN_ERROR_LOSS).length / actual.length
  const trainMean = mean(train.map(entry => entry.loss)) ?? 0
  const random = seededRandom(options.seed ?? 7)
  const randomPrediction = () =>
    mean(Array.from({ length: k }, () => train[Math.floor(random() * train.length)]?.loss ?? 0)) ??
    0
  const ready = train.length >= k
  return {
    k,
    trainGames: trainViews.length,
    testGames: testViews.length,
    trainPositions: train.length,
    testPositions: test.length,
    errorLoss: TWIN_ERROR_LOSS,
    baseRate,
    methods: ready
      ? [
          scoreMethod(
            'knn',
            `kNN exact (${TWIN_FEATURES.length} traits)`,
            test.map(q => knnPrediction(train, q.vector, k, null)),
            actual,
            baseRate
          ),
          scoreMethod(
            'material',
            'kNN matériel seul (phase, bilan)',
            test.map(q => knnPrediction(train, q.vector, k, MATERIAL_ONLY)),
            actual,
            baseRate
          ),
          scoreMethod(
            'random',
            `${k} positions au hasard`,
            test.map(() => randomPrediction()),
            actual,
            baseRate
          ),
          scoreMethod(
            'mean',
            'Moyenne globale',
            test.map(() => trainMean),
            actual,
            baseRate
          ),
        ]
      : [],
    limits:
      'Un seul joueur, peu de parties : la séparation est chronologique (pas de fuite du futur) mais l’échantillon reste petit. Les traits sont structurels (matériel, mobilité, roi, pions) et ignorent la tactique concrète.',
  }
}

export interface TwinCase {
  readonly query: {
    readonly gameId: string
    readonly ply: number
    readonly fen: string
    readonly san: string
    readonly esLoss: number
  }
  readonly twins: readonly {
    readonly gameId: string
    readonly ply: number
    readonly fen: string
    readonly san: string
    readonly esLoss: number | null
    readonly distance: number
  }[]
  /** Share of twins where the player also erred. */
  readonly twinErrorShare: number | null
}

/** Twins of the player's costliest errors (one per game), from the exact kNN. */
export const twinCases = (
  views: readonly ChessGameView[],
  options: { readonly cases?: number; readonly k?: number } = {}
): TwinCase[] => {
  const index = twinIndex(views)
  const seen = new Set<string>()
  const queries = index
    .filter(
      (entry): entry is TwinEntry & { esLoss: number } =>
        entry.esLoss !== null && entry.esLoss >= 0.2
    )
    .sort((a, b) => b.esLoss - a.esLoss || a.gameId.localeCompare(b.gameId) || a.ply - b.ply)
    .filter(entry => (seen.has(entry.gameId) ? false : (seen.add(entry.gameId), true)))
    .slice(0, options.cases ?? 8)
  return queries.map(query => {
    const twins = nearestTwins(index, query, options.k ?? 5).map(({ entry, distance: d }) => ({
      gameId: entry.gameId,
      ply: entry.ply,
      fen: entry.fen,
      san: entry.san,
      esLoss: entry.esLoss,
      distance: d,
    }))
    const measured = twins.filter(twin => twin.esLoss !== null)
    return {
      query: {
        gameId: query.gameId,
        ply: query.ply,
        fen: query.fen,
        san: query.san,
        esLoss: query.esLoss,
      },
      twins,
      twinErrorShare:
        measured.length === 0
          ? null
          : measured.filter(twin => (twin.esLoss ?? 0) >= TWIN_ERROR_LOSS).length / measured.length,
    }
  })
}
