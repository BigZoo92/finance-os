import {
  answerAll,
  buildExercises,
  type ChessDataset,
  type ChessFilter,
  chessStoryDto,
  discoveriesDto,
  dueExercises,
  endgamesDto,
  galleryDto,
  gameDetailDto,
  gameListDto,
  identityDto,
  journeyDto,
  mastery,
  mindLabDto,
  newCard,
  openingsDto,
  overviewDto,
  posterSvg,
  review,
  spaceDto,
  trainingDto,
  transferReport,
} from '@finance-os/chess'
import {
  chessAnalysisRequestSchema,
  chessFilterSchema,
  chessJournalInputSchema,
  chessPublicationInputSchema,
  chessSettingsInputSchema,
  chessTrainingReviewSchema,
} from '@finance-os/chess/contracts'
import { loadShowcaseDataset } from '@finance-os/chess/showcase'
import { Elysia } from 'elysia'
import { getAuth, getRequestMeta } from '../../auth/context'
import { demoAccessDeniedResponse } from '../../auth/guard'
import { logApiEvent } from '../../observability/logger'
import type { ChessOwnerStore } from './store'

/**
 * Chess domain routes (BigZoo-OS contract v1).
 *
 * - Public reads (`/chess/overview`, `/chess/games`, ...) work in demo and admin
 *   mode, return allowlist DTOs with `provenance: 'published' | 'showcase'` and never
 *   trigger an engine, a provider or a model call.
 * - Owner routes (`/chess/owner/*`) require the admin session; anything else gets
 *   `DEMO_MODE_FORBIDDEN`. They are `private, no-store`.
 * - Fair play (§9): no route accepts a position. Analysis requests reference a
 *   stored, completed game and only enqueue a worker job.
 */

export interface ChessRouteDeps {
  /** Synthetic showcase loader; injected in tests. */
  readonly loadShowcase?: () => ChessDataset
  /** Owner storage; absent when the database is not wired (owner routes answer 503). */
  readonly store?: ChessOwnerStore | null
  readonly today?: () => string
  /** Monotonic-enough clock (ms) for the published-dataset memo; injected in tests. */
  readonly now?: () => number
  /** Test seam; defaults to the API JSON logger. */
  readonly log?: typeof logApiEvent
}

/** How long the published dataset is served without even checking its version. */
const PUBLISHED_TTL_MS = 30_000

type PublishedMemo = {
  readonly version: string | null
  readonly dataset: ChessDataset | null
  readonly checkedAt: number
}

/**
 * Per-process memo of the published dataset. Anonymous reads hit the database at most
 * once per TTL (a cheap version query) and rebuild the game views only when that version
 * changes. Concurrent misses share one load (single flight). `invalidate` (publication or
 * settings write) drops the memo and discards loads that started before it.
 */
const createPublishedMemo = (store: ChessOwnerStore, now: () => number) => {
  let memo: PublishedMemo | null = null
  let inflight: Promise<ChessDataset | null> | null = null
  let generation = 0

  const refresh = async (startedAt: number): Promise<ChessDataset | null> => {
    const previous = memo
    const version = await store.publishedVersion()
    const dataset =
      version === null
        ? null
        : previous && previous.version === version
          ? previous.dataset
          : await store.loadPublishedDataset()
    if (startedAt === generation) memo = { version, dataset, checkedAt: now() }
    return dataset
  }

  return {
    get(): Promise<ChessDataset | null> {
      if (memo && now() - memo.checkedAt < PUBLISHED_TTL_MS) return Promise.resolve(memo.dataset)
      if (inflight) return inflight
      const pending = refresh(generation)
      const clear = () => {
        if (inflight === pending) inflight = null
      }
      inflight = pending
      pending.then(clear, clear)
      return pending
    },
    invalidate() {
      generation += 1
      memo = null
      inflight = null
    },
  }
}

const PUBLIC_CACHE = 'public, max-age=60'
const PRIVATE_CACHE = 'private, no-store'

const notConfigured = {
  ok: false as const,
  code: 'CHESS_STORAGE_NOT_CONFIGURED' as const,
  message: 'Chess storage is not configured',
  retryable: false,
}

const readFilter = (query: Record<string, unknown>): ChessFilter | null => {
  const candidate: Record<string, unknown> = {}
  for (const key of ['timeClass', 'color', 'outcome', 'openingFamily', 'from', 'to']) {
    const value = query[key]
    if (typeof value === 'string' && value.length > 0) candidate[key] = value
  }
  const parsed = chessFilterSchema.safeParse(candidate)
  return parsed.success ? (parsed.data as ChessFilter) : null
}

const invalid = (requestId: string, message: string) => ({
  ok: false as const,
  code: 'INVALID_INPUT' as const,
  message,
  retryable: false,
  requestId,
})

export const createChessRoutes = (deps: ChessRouteDeps = {}) => {
  // The showcase is read from disk on first use only, then memoized.
  const loadShowcase = deps.loadShowcase ?? loadShowcaseDataset
  const store = deps.store ?? null
  const today = deps.today ?? (() => new Date().toISOString().slice(0, 10))
  const publishedMemo = store ? createPublishedMemo(store, deps.now ?? Date.now) : null
  const log = deps.log ?? logApiEvent

  /** Published owner data when enabled, otherwise the synthetic showcase. Fail-soft. */
  const publicDataset = async (requestId: string): Promise<ChessDataset> => {
    if (publishedMemo) {
      try {
        const published = await publishedMemo.get()
        if (published) return published
      } catch (error) {
        // Class and request id only: a database error message carries SQL and parameters.
        log({
          level: 'warn',
          msg: 'chess published dataset unavailable, serving showcase',
          requestId,
          errName: error instanceof Error ? error.name : typeof error,
        })
      }
    }
    return loadShowcase()
  }

  const isAdmin = (context: object) => getAuth(context).mode === 'admin'

  type HeaderContext = { set: { headers: Record<string, string | number | undefined> } }

  /**
   * Dataset behind a main-page read. An admin session sees its own games (provenance
   * `private`, `private, no-store`, `vary: cookie`); an empty or failing owner store falls
   * back to the public dataset. A visitor never reaches the owner store.
   */
  const readDataset = async (context: HeaderContext): Promise<ChessDataset> => {
    const { requestId } = getRequestMeta(context)
    if (store && isAdmin(context)) {
      context.set.headers['cache-control'] = PRIVATE_CACHE
      context.set.headers.vary = 'cookie'
      try {
        const owned = await store.loadOwnerDataset()
        if (owned && owned.views.length > 0) return owned
      } catch (error) {
        log({
          level: 'warn',
          msg: 'chess owner dataset unavailable, serving public data',
          requestId,
          errName: error instanceof Error ? error.name : typeof error,
        })
      }
    }
    return publicDataset(requestId)
  }

  /** Public cache header, never downgrading an owner response already marked private. */
  const setPublicCache = (context: HeaderContext) => {
    if (context.set.headers['cache-control'] !== PRIVATE_CACHE)
      context.set.headers['cache-control'] = PUBLIC_CACHE
  }

  /**
   * Owner storage call. A failure (database down, query error) answers the retryable 503
   * envelope Rift and Maison use, never the global 500, and logs the request id and the
   * error class only: the message of a database error carries SQL and parameters.
   */
  const ownerCall = async <T>(
    context: { set: { status?: number | string } },
    operation: string,
    run: () => Promise<T>
  ) => {
    try {
      return await run()
    } catch (error) {
      const { requestId } = getRequestMeta(context)
      log({
        level: 'warn',
        msg: 'chess owner operation failed',
        operation,
        requestId,
        errName: error instanceof Error ? error.name : typeof error,
      })
      context.set.status = 503
      return {
        ok: false as const,
        code: 'CHESS_STORAGE_UNAVAILABLE' as const,
        message: 'Chess storage is temporarily unavailable',
        retryable: true,
        requestId,
      }
    }
  }

  return (
    new Elysia({ prefix: '/chess' })
      .get('/status', context => ({
        ok: true as const,
        domain: 'chess' as const,
        scope: isAdmin(context) ? ('owner' as const) : ('visitor' as const),
      }))
      // Public reads.
      .get('/overview', async context => {
        const filter = readFilter(context.query)
        const { requestId } = getRequestMeta(context)
        if (!filter) {
          context.set.status = 400
          return invalid(requestId, 'Invalid filter')
        }
        setPublicCache(context)
        return overviewDto(await readDataset(context), filter)
      })
      .get('/games', async context => {
        const filter = readFilter(context.query)
        const { requestId } = getRequestMeta(context)
        const limit = Math.min(100, Math.max(1, Number(context.query.limit ?? 50) || 50))
        const offset = Math.max(0, Number(context.query.offset ?? 0) || 0)
        if (!filter) {
          context.set.status = 400
          return invalid(requestId, 'Invalid filter')
        }
        setPublicCache(context)
        return gameListDto(await readDataset(context), filter, limit, offset)
      })
      .get('/games/:gameId', async context => {
        const { requestId } = getRequestMeta(context)
        const detail = gameDetailDto(await readDataset(context), context.params.gameId)
        if (!detail) {
          context.set.status = 404
          return {
            ok: false as const,
            code: 'CHESS_GAME_NOT_FOUND' as const,
            message: 'Game not found',
            retryable: false,
            requestId,
          }
        }
        setPublicCache(context)
        return detail
      })
      .get('/games/:gameId/poster.svg', async context => {
        const { requestId } = getRequestMeta(context)
        const dataset = await readDataset(context)
        const view = dataset.views.find(v => v.id === context.params.gameId)
        if (!view) {
          context.set.status = 404
          return {
            ok: false as const,
            code: 'CHESS_GAME_NOT_FOUND' as const,
            message: 'Game not found',
            retryable: false,
            requestId,
          }
        }
        context.set.headers['content-type'] = 'image/svg+xml; charset=utf-8'
        setPublicCache(context)
        return posterSvg(view)
      })
      .get('/identity', async context => {
        const filter = readFilter(context.query) ?? {}
        setPublicCache(context)
        return identityDto(await readDataset(context), filter)
      })
      .get('/mind', async context => {
        const filter = readFilter(context.query) ?? {}
        setPublicCache(context)
        return mindLabDto(await readDataset(context), filter)
      })
      .get('/story', async context => {
        setPublicCache(context)
        return chessStoryDto(await readDataset(context))
      })
      .get('/openings', async context => {
        const filter = readFilter(context.query) ?? {}
        setPublicCache(context)
        return openingsDto(await readDataset(context), filter)
      })
      .get('/space', async context => {
        const filter = readFilter(context.query) ?? {}
        const piece =
          typeof context.query.piece === 'string' && /^[pnbrqk]$/.test(context.query.piece)
            ? (context.query.piece as 'p')
            : undefined
        const side = context.query.side === 'opponent' ? 'opponent' : 'player'
        const orientation = context.query.orientation === 'absolute' ? 'absolute' : 'player'
        setPublicCache(context)
        return spaceDto(
          await readDataset(context),
          piece ? { piece, side, orientation } : { side, orientation },
          filter
        )
      })
      .get('/endgames', async context => {
        setPublicCache(context)
        return endgamesDto(await readDataset(context), readFilter(context.query) ?? {})
      })
      .get('/discoveries', async context => {
        setPublicCache(context)
        return discoveriesDto(await readDataset(context), readFilter(context.query) ?? {})
      })
      .get('/training', async context => {
        setPublicCache(context)
        return trainingDto(await readDataset(context))
      })
      .get('/journey', async context => {
        setPublicCache(context)
        return journeyDto(await readDataset(context))
      })
      .get('/gallery', async context => {
        setPublicCache(context)
        return galleryDto(await readDataset(context))
      })
      // Owner routes: admin session only, private and never cached.
      .group('/owner', owner =>
        owner
          .onBeforeHandle(context => {
            context.set.headers['cache-control'] = PRIVATE_CACHE
            if (!isAdmin(context)) {
              context.set.status = 403
              return demoAccessDeniedResponse
            }
            if (!store) {
              context.set.status = 503
              return notConfigured
            }
            return undefined
          })
          .get('/settings', context =>
            ownerCall(context, 'settings.read', async () =>
              store ? store.getSettings() : notConfigured
            )
          )
          .put('/settings', async context => {
            const parsed = chessSettingsInputSchema.safeParse(context.body)
            if (!parsed.success || !store) {
              context.set.status = 400
              return invalid(getRequestMeta(context).requestId, 'Invalid settings')
            }
            return ownerCall(context, 'settings.write', async () => {
              const saved = await store.saveSettings(parsed.data)
              publishedMemo?.invalidate()
              return saved
            })
          })
          .put('/publication', async context => {
            const parsed = chessPublicationInputSchema.safeParse(context.body)
            if (!parsed.success || !store) {
              context.set.status = 400
              return invalid(getRequestMeta(context).requestId, 'Invalid publication toggle')
            }
            return ownerCall(context, 'publication.write', async () => {
              const saved = await store.setPublication(parsed.data.enabled)
              publishedMemo?.invalidate()
              return saved
            })
          })
          .get('/journal', context =>
            ownerCall(context, 'journal.list', async () => ({
              items: store ? await store.listJournal() : [],
            }))
          )
          .post('/journal', async context => {
            const parsed = chessJournalInputSchema.safeParse(context.body)
            if (!parsed.success || !store) {
              context.set.status = 400
              return invalid(getRequestMeta(context).requestId, 'Invalid journal entry')
            }
            return ownerCall(context, 'journal.add', async () => {
              const entry = await store.addJournal(parsed.data)
              context.set.status = 201
              return entry
            })
          })
          .delete('/journal/:entryId', context =>
            ownerCall(context, 'journal.delete', async () => {
              const deleted = store ? await store.deleteJournal(context.params.entryId) : false
              if (!deleted) context.set.status = 404
              return { ok: deleted }
            })
          )
          .get('/training', context =>
            ownerCall(context, 'training.read', async () => {
              const dataset =
                (store ? await store.loadOwnerDataset() : null) ??
                (await publicDataset(getRequestMeta(context).requestId))
              const exercises = buildExercises(dataset.views)
              const cards = new Map(
                (store ? await store.listTrainingCards() : []).map(card => [card.exerciseId, card])
              )
              return {
                provenance: dataset.provenance,
                due: dueExercises(exercises, cards, today()).map(e => ({
                  id: e.id,
                  gameId: e.gameId,
                  ply: e.ply,
                  fen: e.fen,
                  motif: e.motif,
                  difficulty: e.difficulty,
                  solutionSan: e.solutionSan,
                })),
                mastery: mastery(exercises, cards),
                // C-21: does mastering a motif reduce it in real games? Owner view only.
                transfer: transferReport(dataset.views, exercises, cards),
              }
            })
          )
          .post('/training/review', async context => {
            const parsed = chessTrainingReviewSchema.safeParse(context.body)
            if (!parsed.success || !store) {
              context.set.status = 400
              return invalid(getRequestMeta(context).requestId, 'Invalid review')
            }
            return ownerCall(context, 'training.review', async () => {
              const cards = new Map(
                (await store.listTrainingCards()).map(card => [card.exerciseId, card])
              )
              const day = today()
              const card = review(
                cards.get(parsed.data.exerciseId) ?? newCard(parsed.data.exerciseId, day),
                parsed.data.grade,
                day
              )
              await store.saveTrainingCard(card)
              return card
            })
          })
          .post('/analysis-requests', async context => {
            const parsed = chessAnalysisRequestSchema.safeParse(context.body)
            if (!parsed.success || !store) {
              context.set.status = 400
              return invalid(getRequestMeta(context).requestId, 'Invalid analysis request')
            }
            return ownerCall(context, 'analysis.request', async () => {
              const result = await store.requestAnalysis(parsed.data.gameId, parsed.data.depth)
              context.set.status = result.status === 'game_not_found' ? 404 : 202
              return result
            })
          })
          .get('/coach', context =>
            ownerCall(context, 'coach.read', async () => {
              const dataset =
                (store ? await store.loadOwnerDataset() : null) ??
                (await publicDataset(getRequestMeta(context).requestId))
              return {
                provenance: dataset.provenance,
                llm: 'disabled' as const,
                answers: answerAll(dataset.views),
              }
            })
          )
      )
  )
}
