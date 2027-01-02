import { z } from 'zod'

/**
 * Transport contracts of `/chess/*` (Zod, one schema per contract). `null` means
 * unknown and is never replaced by 0. Public payloads carry `provenance` and are
 * built by explicit allowlist projections (`public-dto.ts`); owner-only data
 * (journal, private notes, coach answers, settings) has its own schemas and never
 * appears in a public payload.
 */

export const chessProvenanceSchema = z.enum(['published', 'showcase', 'private'])
export type ChessProvenance = z.infer<typeof chessProvenanceSchema>

const nullableNumber = z.number().nullable()

export const chessFilterSchema = z
  .object({
    timeClass: z.enum(['bullet', 'blitz', 'rapid', 'classical', 'daily', 'unknown']).optional(),
    color: z.enum(['white', 'black']).optional(),
    outcome: z.enum(['win', 'loss', 'draw', 'unknown']).optional(),
    openingFamily: z.string().max(60).optional(),
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict()

export const chessGameSummarySchema = z.object({
  id: z.string(),
  date: z.string().nullable(),
  playedAt: z.string().nullable(),
  opponent: z.string(),
  playerColor: z.enum(['white', 'black']),
  playerRating: nullableNumber,
  opponentRating: nullableNumber,
  outcome: z.enum(['win', 'loss', 'draw', 'unknown']),
  result: z.string(),
  termination: z.string(),
  timeClass: z.string(),
  opening: z.string(),
  openingFamily: z.string(),
  plies: z.number().int(),
  accuracy: nullableNumber,
  chaos: nullableNumber,
  engine: z.string().nullable(),
  coverage: z.number(),
})
export type ChessGameSummaryDto = z.infer<typeof chessGameSummarySchema>

const scoreSchema = z.union([
  z.object({ cp: z.number().int() }),
  z.object({ mate: z.number().int() }),
])

export const chessMoveDtoSchema = z.object({
  ply: z.number().int(),
  color: z.enum(['white', 'black']),
  isPlayer: z.boolean(),
  san: z.string(),
  uci: z.string(),
  fen: z.string(),
  clockMs: nullableNumber,
  spentMs: nullableNumber,
  evalAfter: scoreSchema.nullable(),
  expectedScore: nullableNumber,
  esLoss: nullableNumber,
  accuracy: nullableNumber,
  moveClass: z.string().nullable(),
  bestSan: z.string().nullable(),
  missedMate: z.boolean(),
  missedTactic: z.boolean(),
})

export const chessGameDetailSchema = z.object({
  provenance: chessProvenanceSchema,
  game: chessGameSummarySchema,
  initialFen: z.string(),
  moves: z.array(chessMoveDtoSchema),
  critical: z.array(
    z.object({ ply: z.number().int(), san: z.string(), isPlayer: z.boolean(), swing: z.number() })
  ),
  multiverse: z.array(
    z.object({
      ply: z.number().int(),
      fen: z.string(),
      playedSan: z.string(),
      playedExpectedScore: nullableNumber,
      branches: z.array(
        z.object({
          rank: z.number().int(),
          firstSan: z.string(),
          line: z.array(z.string()),
          expectedScore: z.number(),
          isPlayed: z.boolean(),
          fenAfter: z.string().nullable(),
        })
      ),
    })
  ),
  chronoscope: z.object({
    hasClocks: z.boolean(),
    baseSeconds: nullableNumber,
    incrementSeconds: nullableNumber,
    timeLossCorrelation: nullableNumber,
    longestThinkPly: nullableNumber,
    lowestClockMs: nullableNumber,
  }),
  genome: z.array(z.string().nullable()),
  methodology: z.string(),
})
export type ChessGameDetailDto = z.infer<typeof chessGameDetailSchema>

export const chessOverviewSchema = z.object({
  provenance: chessProvenanceSchema,
  player: z.string(),
  generatedAt: z.string(),
  engine: z.string().nullable(),
  summary: z.object({
    games: z.number().int(),
    wins: z.number().int(),
    draws: z.number().int(),
    losses: z.number().int(),
    score: nullableNumber,
    accuracy: nullableNumber,
    analysedGames: z.number().int(),
    coverage: nullableNumber,
    firstDate: z.string().nullable(),
    lastDate: z.string().nullable(),
    ratingLast: nullableNumber,
    ratingDelta: nullableNumber,
  }),
  comparisons: z.record(
    z.string(),
    z.array(
      z.object({
        key: z.string(),
        games: z.number().int(),
        score: nullableNumber,
        accuracy: nullableNumber,
      })
    )
  ),
  ratingSeries: z.array(z.object({ date: z.string(), rating: z.number(), timeClass: z.string() })),
  accuracySeries: z.array(
    z.object({ gameId: z.string(), date: z.string().nullable(), accuracy: z.number() })
  ),
  openingFamilies: z.array(z.string()),
  recent: z.array(chessGameSummarySchema),
  notices: z.array(z.string()),
})
export type ChessOverviewDto = z.infer<typeof chessOverviewSchema>

// Owner inputs.

export const chessSettingsInputSchema = z
  .object({
    chesscomUsername: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{3,25}$/)
      .nullable(),
    syncEnabled: z.boolean(),
    timezone: z.string().min(1).max(64),
  })
  .strict()
export type ChessSettingsInput = z.infer<typeof chessSettingsInputSchema>

export const chessPublicationInputSchema = z.object({ enabled: z.boolean() }).strict()

export const chessJournalInputSchema = z
  .object({
    entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    gameId: z.string().max(200).nullable(),
    note: z.string().trim().min(1).max(4000),
    tags: z.array(z.string().trim().min(1).max(32)).max(10),
  })
  .strict()
export type ChessJournalInput = z.infer<typeof chessJournalInputSchema>

export const chessTrainingReviewSchema = z
  .object({ exerciseId: z.string().min(3).max(240), grade: z.number().int().min(0).max(5) })
  .strict()

/**
 * Owner analysis request. Only a completed game already stored can be referenced:
 * there is no field for an arbitrary position (fair play, contract §9).
 */
export const chessAnalysisRequestSchema = z
  .object({ gameId: z.string().min(1).max(200), depth: z.enum(['fast', 'deep']) })
  .strict()
