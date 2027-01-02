import { z } from 'zod'
import { chessProvenanceSchema } from './dto'

/**
 * Transport contract of `GET /chess/story`: the figures behind the immersive chess page.
 * The window is the twelve months that end with the last game. `null` means unknown and is
 * never replaced by 0; an empty list means the scene has nothing to show. Moves of a game are
 * not carried here: the page reads them from `GET /chess/games/:gameId` when a game is opened.
 */

const count = z.number().int().nonnegative()
const share = z.number().min(0).max(1)
const rating = z.number().int().nullable()
const color = z.enum(['white', 'black'])
const outcome = z.enum(['win', 'loss', 'draw'])
const piece = z.enum(['p', 'n', 'b', 'r', 'q', 'k'])
/** Lower-case algebraic square, `a1` to `h8`. */
const square = z.string().regex(/^[a-h][1-8]$/)
const uci = z.string().regex(/^[a-h][1-8][a-h][1-8][nbrq]?$/)

export const CHESS_STORY_ENDINGS = [
  'checkmate',
  'resignation',
  'timeout',
  'abandoned',
  'draw',
  'unknown',
] as const
const ending = z.enum(CHESS_STORY_ENDINGS)

/**
 * Score of a group of games, a win counting 1 and a draw 0.5. `expected` is the mean Elo
 * expectation over the games where both ratings are known, `error` the standard error.
 */
export const chessStoryScoreSchema = z.object({
  games: count,
  score: share.nullable(),
  expected: share.nullable(),
  error: z.number().nonnegative().nullable(),
})
export type ChessStoryScore = z.infer<typeof chessStoryScoreSchema>

export const chessStoryGameSchema = z.object({
  gameId: z.string(),
  playedAt: z.string().nullable(),
  color,
  outcome,
  rating,
  opponentRating: rating,
  opening: z.string(),
  /** Full moves, a game of 57 plies counting 29. */
  moves: count,
  ending,
})
export type ChessStoryGame = z.infer<typeof chessStoryGameSchema>

const mateExampleSchema = z.object({
  gameId: z.string(),
  playedAt: z.string().nullable(),
  /** Placement field of the final position. */
  fen: z.string(),
  move: uci,
  piece,
  color,
  opponentRating: rating,
  moves: count,
})

const mateSquareSchema = z.object({
  square,
  count,
  byPiece: z.array(z.object({ piece, count })),
  /** Mated kings that had castled. */
  castled: count,
  /** Mated by a rook or a queen landing on the king's first rank. */
  backRank: count,
  /** Mated by a queen standing next to the king. */
  queenContact: count,
  averageMoves: count,
  /** Most recent first. */
  examples: z.array(mateExampleSchema),
})
export type ChessStoryMateSquare = z.infer<typeof mateSquareSchema>

const mateMapSchema = z.object({
  total: count,
  backRank: count,
  /** Most frequent square first. */
  squares: z.array(mateSquareSchema),
})
export type ChessStoryMateMap = z.infer<typeof mateMapSchema>

export type ChessStoryOpeningNode = {
  san: string
  uci: string
  opening: string
  score: ChessStoryScore
  children: ChessStoryOpeningNode[]
}
const openingNodeSchema: z.ZodType<ChessStoryOpeningNode> = z.lazy(() =>
  z.object({
    san: z.string(),
    uci,
    opening: z.string(),
    score: chessStoryScoreSchema,
    children: z.array(openingNodeSchema),
  })
)

const repertoireSchema = z.object({
  score: chessStoryScoreSchema,
  tree: z.array(openingNodeSchema),
  families: z.array(z.object({ name: z.string(), score: chessStoryScoreSchema })),
})
export type ChessStoryRepertoire = z.infer<typeof repertoireSchema>

const missedMateSchema = z.object({
  gameId: z.string(),
  playedAt: z.string().nullable(),
  fen: z.string(),
  color,
  mates: z.array(z.object({ uci, san: z.string() })).min(1),
  played: z.string(),
  opponentRating: rating,
  outcome,
  clockSeconds: count.nullable(),
  moveNumber: count,
  timeClass: z.string(),
})
export type ChessStoryMissedMate = z.infer<typeof missedMateSchema>

/** Rated games of the main time class, oldest first, as parallel columns of equal length. */
const ratingSchema = z
  .object({
    timeClass: z.string(),
    gameIds: z.array(z.string()),
    playedAt: z.array(z.string()),
    ratings: z.array(z.number().int()),
    opponentRatings: z.array(rating),
    outcomes: z.array(outcome),
  })
  .refine(
    value =>
      [value.playedAt, value.ratings, value.opponentRatings, value.outcomes].every(
        column => column.length === value.gameIds.length
      ),
    'Rating columns must have the same length'
  )

export const CHESS_STORY_ADVICE_IDS = [
  'back-rank',
  'missed-mate',
  'king-shield',
  'after-loss',
  'opening',
  'opening-tempo',
] as const

export const chessStoryAdviceSchema = z.object({
  id: z.enum(CHESS_STORY_ADVICE_IDS),
  title: z.string(),
  figure: z.string(),
  detail: z.string(),
  /** `solid` needs a large sample and a difference beyond chance, else `tentative`. */
  confidence: z.enum(['solid', 'tentative']),
  games: count,
})
export type ChessStoryAdvice = z.infer<typeof chessStoryAdviceSchema>

export const chessStorySchema = z.object({
  provenance: chessProvenanceSchema,
  generatedAt: z.string(),
  /** IANA zone used for hours, weekdays and session dates. */
  timezone: z.string(),
  span: z.object({ from: z.string(), to: z.string() }).nullable(),
  games: count,
  rating: ratingSchema.nullable(),
  /** Consecutive defeats that lead to the lowest rating of the window. */
  fall: z.object({ low: z.number().int(), games: z.array(chessStoryGameSchema).min(1) }).nullable(),
  /** Longest run of games less than an hour apart. */
  longestSession: z.array(chessStoryGameSchema),
  /** Hour of day in `timezone`, 24 entries. */
  hours: z.array(chessStoryScoreSchema).length(24),
  /** Monday first, 7 entries. */
  weekdays: z.array(chessStoryScoreSchema).length(7),
  mates: z.object({ suffered: mateMapSchema, given: mateMapSchema }),
  openings: z.object({ white: repertoireSchema, black: repertoireSchema }),
  /** Games won or lost against five points of material held for three full moves. */
  turnarounds: z.array(
    z.object({
      kind: z.enum(['comeback', 'collapse']),
      /** Worst (comeback) or best (collapse) sustained material balance of the player. */
      balance: z.number().int(),
      game: chessStoryGameSchema,
    })
  ),
  missedMates: z.object({
    /** Games with an engine analysis: the only ones where a missed mate can be known. */
    analysedGames: count,
    positions: count,
    games: count,
    lost: count,
    drawn: count,
    delivered: count,
    opponentGames: count,
    puzzles: z.array(missedMateSchema),
  }),
  /** After 0, 1, then 2 or more consecutive results in the same session. */
  streaks: z.object({
    afterLosses: z.array(chessStoryScoreSchema).length(3),
    afterWins: z.array(chessStoryScoreSchema).length(3),
  }),
  advice: z.array(chessStoryAdviceSchema),
})
export type ChessStoryDto = z.infer<typeof chessStorySchema>
