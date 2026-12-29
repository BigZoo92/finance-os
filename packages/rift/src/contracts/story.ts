import { z } from 'zod'
import { riftProvenanceSchema } from './index'

/**
 * Transport contract of `GET /rift/story`: the figures behind the immersive Rift page.
 * Only games between players on Summoner's Rift are counted; games against the AI and
 * other modes are reported as separate totals. `null` means unknown, never 0.
 */

const count = z.number().int().nonnegative()
const amount = z.number().nonnegative()

/** Champions with their own scene: Jax, Gwen, Qiyana and Twitch. */
export const RIFT_STORY_CHAMPION_IDS = [24, 887, 246, 29] as const

export const riftStoryGameSchema = z.object({
  matchId: z.string(),
  /** ISO instant, or a UTC day once published. */
  startedAt: z.string(),
  win: z.boolean(),
  kills: count,
  deaths: count,
  assists: count,
  opponent: z.string().nullable(),
})
export type RiftStoryGame = z.infer<typeof riftStoryGameSchema>

const tally = z.object({ games: count, wins: count })
const duelSchema = tally.extend({ championId: z.number().int(), name: z.string() })
export type RiftStoryDuel = z.infer<typeof duelSchema>

export const riftStoryRecordSchema = tally.extend({
  hours: amount,
  kda: amount,
  csPerMin: amount,
  damagePerMin: amount,
  /** Casts per game of Q, W, E and R; null when no game carries them. */
  abilityCasts: z.tuple([amount, amount, amount, amount]).nullable(),
  /** Last thirty games, oldest first. */
  recent: z.array(riftStoryGameSchema),
  /** Lane opponents met three times or more, best win rate first. */
  duels: z.array(duelSchema),
  best: riftStoryGameSchema,
})
export type RiftStoryRecord = z.infer<typeof riftStoryRecordSchema>

export const RIFT_STORY_ZONES = [
  'base',
  'enemy-base',
  'top-lane',
  'middle-lane',
  'bottom-lane',
  'river',
  'jungle',
  'enemy-jungle',
] as const
export type RiftStoryZone = (typeof RIFT_STORY_ZONES)[number]

export const RIFT_STORY_EVENT_KINDS = ['kill', 'death', 'assist'] as const
export type RiftStoryEventKind = (typeof RIFT_STORY_EVENT_KINDS)[number]

/** Map events in Riot map units, as parallel columns of equal length. */
const eventsSchema = z
  .object({
    x: z.array(z.number()),
    y: z.array(z.number()),
    second: z.array(count),
    kind: z.array(z.enum(RIFT_STORY_EVENT_KINDS)),
    championId: z.array(z.number().int()),
  })
  .refine(
    value =>
      [value.y, value.second, value.kind, value.championId].every(
        column => column.length === value.x.length
      ),
    'Event columns must have the same length'
  )

export const RIFT_STORY_ADVICE_IDS = [
  'dangerous-zone',
  'early-deaths',
  'cs-lead',
  'after-loss',
  'late-night',
  'role',
  'champion',
  'control-wards',
] as const

export const riftStoryAdviceSchema = z.object({
  id: z.enum(RIFT_STORY_ADVICE_IDS),
  title: z.string(),
  figure: z.string(),
  detail: z.string(),
  /** `solid` needs a large sample and a difference beyond chance, else `tentative`. */
  confidence: z.enum(['solid', 'tentative']),
})
export type RiftStoryAdvice = z.infer<typeof riftStoryAdviceSchema>

/** Minutes 0 to 30, null below eight games at that minute. */
const goldCurve = z.array(z.number().nullable()).length(31)

export const riftStorySchema = z.object({
  provenance: riftProvenanceSchema,
  notice: z.string(),
  span: z.object({ from: z.string(), to: z.string() }).nullable(),
  /** Null when no eligible game exists: the page then shows the official champion data only. */
  record: riftStoryRecordSchema.nullable(),
  excluded: z.object({ aiGames: count, otherModes: count }),
  /** Monday first, 7 entries. */
  weekdays: z.array(tally).length(7),
  roles: z.array(tally.extend({ role: z.string() })),
  champions: z.array(duelSchema.extend({ kda: amount })),
  /** One entry per `RIFT_STORY_CHAMPION_IDS`, in that order. */
  signature: z.array(
    z.object({ championId: z.number().int(), record: riftStoryRecordSchema.nullable() })
  ),
  map: z.object({
    timelines: count,
    events: eventsSchema,
    /** Deaths before the fourteenth minute, own side always bottom left. */
    earlyDeaths: z.object({
      total: count,
      zones: z.array(z.object({ zone: z.enum(RIFT_STORY_ZONES), count })),
    }),
  }),
  /** Average gold lead over the lane opponent, per minute. */
  gold: z.object({ wins: goldCurve, losses: goldCurve, winGames: count, lossGames: count }),
  advice: z.array(riftStoryAdviceSchema),
})
export type RiftStoryDto = z.infer<typeof riftStorySchema>
