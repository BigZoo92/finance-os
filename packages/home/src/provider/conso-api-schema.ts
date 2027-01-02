import { z } from 'zod'

/**
 * Runtime contracts of the Conso API responses (https://conso.boris.sh, Enedis
 * "Mesure synchrone V2" bodies passed through unchanged). One schema per
 * contract. Only fields the adapter uses are declared; unknown fields are
 * stripped, so the raw body never travels past this module.
 * Source review: packages/home/PROVIDERS.md (seen 2026-12-07).
 */

const nullableValue = z.union([z.string(), z.number(), z.null()])

const dailyPointSchema = z.object({
  v: nullableValue.optional(),
  d: z.string(),
})

export const consoDailyResponseSchema = z.object({
  grandeur: z.array(
    z.object({
      grandeurMetier: z.string().optional(),
      grandeurPhysique: z.string().optional(),
      unite: z.string(),
      points: z.array(dailyPointSchema),
    })
  ),
})

export type ConsoDailyResponse = z.infer<typeof consoDailyResponseSchema>

const loadCurvePointSchema = z.object({
  v: nullableValue.optional(),
  d: z.string(),
  /** ISO-8601 step, e.g. `PT30M`. */
  p: z.string().optional(),
})

export const consoLoadCurveResponseSchema = z.object({
  grandeur: z.array(
    z.object({
      grandeurMetier: z.string().optional(),
      grandeurPhysique: z.string().optional(),
      unite: z.string(),
      points: z.array(loadCurvePointSchema),
    })
  ),
})

export type ConsoLoadCurveResponse = z.infer<typeof consoLoadCurveResponseSchema>

/**
 * Error envelope. Conso API's own errors are `{ status, message }`; Enedis
 * errors are wrapped as `{ status, message, error: <Enedis body> }` where the
 * Enedis body is `{ error, error_description }` or `{ code, message, description }`.
 */
export const consoErrorBodySchema = z.object({
  status: z.number().optional(),
  message: z.string().optional(),
  error: z
    .union([
      z.object({
        error: z.string().optional(),
        error_description: z.string().optional(),
        code: z.union([z.string(), z.number()]).optional(),
        message: z.string().optional(),
        description: z.string().optional(),
      }),
      z.string(),
      z.unknown(),
    ])
    .optional(),
})

export type ConsoErrorBody = z.infer<typeof consoErrorBodySchema>

/** Zod issues as safe paths only (never values). */
export const issuePaths = (error: z.ZodError) =>
  error.issues.slice(0, 10).map(issue => `${issue.path.join('.') || '(root)'}:${issue.code}`)
