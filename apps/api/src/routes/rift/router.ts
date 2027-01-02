import { COACH_QUESTIONS, type HeatmapKind, type NotebookQuery } from '@finance-os/rift/analytics'
import {
  riftDuoConsentInputSchema,
  riftNotebookInputSchema,
  riftNoteInputSchema,
  riftPreferencesInputSchema,
  riftPublicationInputSchema,
  riftTargetInputSchema,
} from '@finance-os/rift/contracts'
import { RANK_TIERS, type RankTier, type Role, ROLES } from '@finance-os/rift/static'
import { Effect, Layer } from 'effect'
import { Elysia } from 'elysia'
import { getAuth, getRequestMeta } from '../../auth/context'
import { requireAdmin } from '../../auth/guard'
import { logApiEvent } from '../../observability/logger'
import type { ApiDb } from '../dashboard/types'
import { createRiftResolver, PUBLIC_RIOT_KEY_TYPE, type ResolvedViews } from './service'
import { RiftStore, RiftStoreError, type RiftStoreShape, RiftStoreLive } from './store'

/**
 * Rift domain routes (BigZoo-OS contract v1, docs/bigzoo-os/contract.md).
 * Public reads in both modes serve allowlist DTOs with `provenance`; owner routes
 * require the admin session. No route here calls Riot, a model or a paid API.
 */

type Deps = { db?: ApiDb; store?: RiftStoreShape }

const PUBLIC_CACHE = 'public, max-age=60, stale-while-revalidate=300'
const PRIVATE_CACHE = 'private, no-store'

const unavailableStore = (): RiftStoreShape => {
  const fail = (operation: string) =>
    Effect.fail(new RiftStoreError({ operation, cause: 'not-configured' }))
  return {
    loadOwnerRecords: fail('owner.load'),
    getPublicationState: fail('publication.read'),
    ensurePublicIdSalt: fail('publication.salt'),
    getSettings: fail('settings.read'),
    setTarget: () => fail('target.write'),
    setPublication: () => fail('publication.write'),
    setPreferences: () => fail('preferences.write'),
    listNotes: fail('notes.read'),
    addNote: () => fail('notes.write'),
    deleteNote: () => fail('notes.delete'),
    listNotebook: fail('notebook.read'),
    addNotebook: () => fail('notebook.write'),
    deleteNotebook: () => fail('notebook.delete'),
    addDuoConsent: () => fail('duo.write'),
    revokeDuoConsent: () => fail('duo.revoke'),
  }
}

const toInt = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : undefined
}
const toRole = (value: unknown): Role | undefined =>
  typeof value === 'string' && (ROLES as readonly string[]).includes(value)
    ? (value as Role)
    : undefined
const toTier = (value: unknown): RankTier | undefined =>
  typeof value === 'string' && (RANK_TIERS as readonly string[]).includes(value)
    ? (value as RankTier)
    : undefined
const toPatch = (value: unknown) =>
  typeof value === 'string' && /^\d+\.\d+$/.test(value) ? value : undefined
const HEATMAP_KINDS: readonly HeatmapKind[] = ['presence', 'kills', 'deaths', 'objectives']

const compact = <T extends Record<string, unknown>>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>
  }

export const createRiftRoutes = (deps: Deps = {}) => {
  const store = deps.store ?? (deps.db ? null : unavailableStore())
  const layer = store ? Layer.succeed(RiftStore, store) : RiftStoreLive(deps.db as ApiDb)
  const resolver = createRiftResolver()
  const run = <A, E>(program: Effect.Effect<A, E, RiftStore>) =>
    Effect.runPromise(Effect.either(program.pipe(Effect.provide(layer))))

  const errorBody = (context: object, code: string, message: string) => ({
    ok: false as const,
    code,
    message,
    requestId: getRequestMeta(context).requestId,
  })

  const modeOf = (context: object) =>
    getAuth(context).mode === 'admin' ? ('admin' as const) : ('demo' as const)

  /**
   * Resolve the source, set cache headers, and log a degraded resolution. A response
   * is publicly cacheable only when it carries no owner field: private provenance or
   * `ownerFields` (owner preferences merged in) makes it `private, no-store`.
   */
  const read = async <T>(
    context: { set: { headers: Record<string, string | number>; status?: number | string } },
    build: (resolved: ResolvedViews) => T | null,
    options: { readonly ownerFields?: boolean } = {}
  ) => {
    const result = await run(resolver.resolve(modeOf(context)))
    const resolved = result._tag === 'Right' ? result.right : null
    if (!resolved) {
      context.set.status = 503
      return errorBody(context, 'UNAVAILABLE', 'RIFT//OS indisponible')
    }
    if (resolved.degraded) {
      logApiEvent({
        level: 'warn',
        msg: 'rift source degraded to showcase',
        requestId: getRequestMeta(context).requestId,
      })
    }
    // Owner only: a storage failure serves the labelled showcase, and the owner is told.
    const ownerDegraded = resolved.degraded && modeOf(context) === 'admin'
    context.set.headers['cache-control'] =
      resolved.provenance === 'private' || options.ownerFields === true || ownerDegraded
        ? PRIVATE_CACHE
        : PUBLIC_CACHE
    context.set.headers.vary = 'cookie'
    const body = build(resolved)
    if (body === null) {
      context.set.status = 404
      return errorBody(context, 'NOT_FOUND', 'Élément introuvable')
    }
    return ownerDegraded && typeof body === 'object' ? { ...body, degraded: true as const } : body
  }

  /** Owner-only action: admin guard first (DEMO_MODE_FORBIDDEN), private headers, store errors mapped to 503. */
  const owner = async <A>(
    context: { set: { headers: Record<string, string | number>; status?: number | string } },
    operation: string,
    program: Effect.Effect<A, RiftStoreError, RiftStore>
  ) => {
    requireAdmin(context)
    context.set.headers['cache-control'] = PRIVATE_CACHE
    const result = await run(program)
    if (result._tag === 'Left') {
      logApiEvent({
        level: 'warn',
        msg: 'rift owner operation failed',
        operation,
        storeOperation: result.left.operation,
        requestId: getRequestMeta(context).requestId,
      })
      context.set.status = 503
      return errorBody(context, 'NOT_CONFIGURED', 'Stockage RIFT//OS indisponible ou non migré')
    }
    return result.right
  }

  /**
   * Drops the memoized owner data once a write that changes what it holds has completed.
   * Invalidating before the write would let a load running during the write memoize the
   * pre-write state (a revoked duo consent would reappear); loads that started before the
   * invalidation are discarded by the resolver's generation counter.
   */
  const invalidateAfterWrite = <A, E, R>(write: Effect.Effect<A, E, R>) =>
    Effect.ensuring(write, Effect.sync(resolver.invalidate))

  const invalid = (context: { set: { status?: number | string } }, issues: unknown) => {
    context.set.status = 400
    return { ...errorBody(context, 'INVALID_INPUT', 'Entrée invalide'), details: issues }
  }

  return (
    new Elysia({ prefix: '/rift' })
      .get('/status', context => ({
        ok: true as const,
        domain: 'rift' as const,
        scope: getAuth(context).mode === 'admin' ? ('owner' as const) : ('visitor' as const),
      }))
      .get('/overview', context => read(context, ({ views }) => views.overview()))
      .get('/story', context => read(context, ({ views }) => views.story()))
      .get('/games', context =>
        read(context, ({ views }) =>
          views.games(
            compact({
              championId: toInt(context.query.championId),
              role: toRole(context.query.role),
              patch: toPatch(context.query.patch),
              result:
                context.query.result === 'win' || context.query.result === 'loss'
                  ? context.query.result
                  : undefined,
              limit: toInt(context.query.limit),
              offset: toInt(context.query.offset),
            })
          )
        )
      )
      .get('/games/:matchId', context =>
        read(context, ({ views }) =>
          views.game(context.params.matchId, toInt(context.query.minute) ?? 10)
        )
      )
      .get('/games/:matchId/similar', context =>
        read(context, ({ views }) => views.similar(context.params.matchId))
      )
      .get('/identity', context => read(context, ({ views }) => views.identity()))
      .get('/champions', context =>
        read(context, ({ views }) => views.champions(toRole(context.query.role)))
      )
      .get('/champions/:championId', context =>
        read(context, ({ views }) => {
          const championId = toInt(context.params.championId)
          return championId === undefined ? null : views.champion(championId)
        })
      )
      .get('/meta', context =>
        read(context, ({ views }) =>
          views.meta(
            compact({
              patch: toPatch(context.query.patch),
              rankTier: toTier(context.query.tier),
              role: toRole(context.query.role),
            })
          )
        )
      )
      .get('/meta/builds', context =>
        read(context, ({ views }) =>
          views.builds(
            compact({
              championId: toInt(context.query.championId),
              role: toRole(context.query.role),
              patch: toPatch(context.query.patch),
            })
          )
        )
      )
      .get('/meta/patches', context => read(context, ({ views }) => views.patches()))
      .get('/discoveries', async context => {
        const preferences =
          modeOf(context) === 'admin'
            ? await run(Effect.flatMap(RiftStore, store => store.getSettings)).then(result =>
                result._tag === 'Right' ? result.right.preferences : undefined
              )
            : undefined
        return read(context, ({ views }) => views.discoveries(preferences), {
          ownerFields: preferences !== undefined,
        })
      })
      .get('/coach', context =>
        read(context, ({ views }) => {
          const question = COACH_QUESTIONS.find(item => item.id === context.query.question)?.id
          return question ? views.coach(question, toInt(context.query.championId)) : null
        })
      )
      .get('/progression', context => read(context, ({ views }) => views.progression()))
      .get('/museum', context => read(context, ({ views }) => views.museum()))
      .get('/lab', context => read(context, ({ views }) => views.lab()))
      .get('/lab/notebook', context => {
        let parsed: unknown = null
        try {
          parsed = {
            title: typeof context.query.title === 'string' ? context.query.title : 'Comparaison',
            metric: context.query.metric,
            left: JSON.parse(String(context.query.left ?? '{}')),
            right: JSON.parse(String(context.query.right ?? '{}')),
          }
        } catch {
          return invalid(context, ['left/right: JSON attendu'])
        }
        const query = riftNotebookInputSchema.safeParse(parsed)
        if (!query.success)
          return invalid(
            context,
            query.error.issues.map(issue => issue.message)
          )
        return read(context, ({ views }) => views.notebook(query.data as NotebookQuery))
      })
      .get('/heatmap', context =>
        read(context, ({ views }) => {
          const kind = HEATMAP_KINDS.find(item => item === context.query.kind) ?? 'presence'
          return views.heatmap(kind, toInt(context.query.championId))
        })
      )
      .get('/duo', context => read(context, ({ views }) => views.duo()))

      // Owner routes (admin session only).
      .get('/owner/settings', context =>
        owner(
          context,
          'settings.read',
          Effect.flatMap(RiftStore, store => store.getSettings)
        )
      )
      .put('/owner/target', context => {
        requireAdmin(context)
        const input = riftTargetInputSchema.safeParse(context.body)
        if (!input.success)
          return invalid(
            context,
            input.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)
          )
        logApiEvent({
          level: 'info',
          msg: 'rift owner target updated',
          enabled: input.data.enabled,
          platform: input.data.platform,
          requestId: getRequestMeta(context).requestId,
        })
        return owner(
          context,
          'target.write',
          Effect.flatMap(RiftStore, store => store.setTarget(input.data)).pipe(
            Effect.as({ ok: true as const })
          )
        )
      })
      .put('/owner/publication', async context => {
        requireAdmin(context)
        const input = riftPublicationInputSchema.safeParse(context.body)
        if (!input.success)
          return invalid(
            context,
            input.error.issues.map(issue => issue.message)
          )
        let productionKeySince: string | null = null
        if (input.data.enabled) {
          // Contract §9: a development or personal Riot key never powers a public feature.
          // The production run's start time bounds what is published (records fetched since).
          const state = await owner(
            context,
            'publication.read',
            Effect.flatMap(RiftStore, store => store.getPublicationState)
          )
          if ('ok' in state) return state
          productionKeySince = state.riotRunStartedAt
          if (state.riotKeyType !== PUBLIC_RIOT_KEY_TYPE || productionKeySince === null) {
            context.set.status = 409
            return {
              ...errorBody(
                context,
                'RIFT_PRODUCTION_KEY_REQUIRED',
                'La publication RIFT//OS exige que la dernière collecte Riot ait utilisé une clé de production (clé development ou personal : usage privé uniquement). L’aperçu privé reste disponible.'
              ),
              riotKeyType: state.riotKeyType,
            }
          }
        }
        logApiEvent({
          level: 'info',
          msg: 'rift publication changed',
          enabled: input.data.enabled,
          requestId: getRequestMeta(context).requestId,
        })
        return owner(
          context,
          'publication.write',
          // The installation salt of the opaque public match ids exists before anything is published.
          Effect.flatMap(RiftStore, store =>
            productionKeySince === null
              ? store.setPublication({ enabled: false })
              : Effect.zipRight(
                  store.ensurePublicIdSalt,
                  store.setPublication({ enabled: true, productionKeySince })
                )
          ).pipe(
            invalidateAfterWrite,
            Effect.as({ ok: true as const, enabled: input.data.enabled })
          )
        )
      })
      .get('/owner/publication/preview', async context => {
        const views = await owner(context, 'preview', resolver.preview)
        if (views && 'ok' in views) return views
        if (!views) return { ok: true as const, available: false as const, overview: null }
        return { ok: true as const, available: true as const, overview: views.overview() }
      })
      .put('/owner/preferences', context => {
        requireAdmin(context)
        const input = riftPreferencesInputSchema.safeParse(context.body)
        if (!input.success)
          return invalid(
            context,
            input.error.issues.map(issue => issue.message)
          )
        return owner(
          context,
          'preferences.write',
          Effect.flatMap(RiftStore, store => store.setPreferences(input.data)).pipe(
            Effect.as({ ok: true as const })
          )
        )
      })
      .get('/owner/notes', context =>
        owner(
          context,
          'notes.read',
          Effect.flatMap(RiftStore, store => store.listNotes).pipe(Effect.map(items => ({ items })))
        )
      )
      .post('/owner/notes', context => {
        requireAdmin(context)
        const input = riftNoteInputSchema.safeParse(context.body)
        if (!input.success)
          return invalid(
            context,
            input.error.issues.map(issue => issue.message)
          )
        return owner(
          context,
          'notes.write',
          Effect.flatMap(RiftStore, store => store.addNote(input.data))
        )
      })
      .delete('/owner/notes/:id', context => {
        requireAdmin(context)
        const id = toInt(context.params.id)
        if (id === undefined) return invalid(context, ['id'])
        return owner(
          context,
          'notes.delete',
          Effect.flatMap(RiftStore, store => store.deleteNote(id)).pipe(
            Effect.map(deleted => ({ ok: true as const, deleted }))
          )
        )
      })
      .get('/owner/notebook', context =>
        owner(
          context,
          'notebook.read',
          Effect.flatMap(RiftStore, store => store.listNotebook).pipe(
            Effect.map(items => ({ items }))
          )
        )
      )
      .post('/owner/notebook', context => {
        requireAdmin(context)
        const input = riftNotebookInputSchema.safeParse(context.body)
        if (!input.success)
          return invalid(
            context,
            input.error.issues.map(issue => issue.message)
          )
        return owner(
          context,
          'notebook.write',
          Effect.flatMap(RiftStore, store => store.addNotebook(input.data as NotebookQuery))
        )
      })
      .delete('/owner/notebook/:id', context => {
        requireAdmin(context)
        const id = toInt(context.params.id)
        if (id === undefined) return invalid(context, ['id'])
        return owner(
          context,
          'notebook.delete',
          Effect.flatMap(RiftStore, store => store.deleteNotebook(id)).pipe(
            Effect.map(deleted => ({ ok: true as const, deleted }))
          )
        )
      })
      .post('/owner/duo-consent', context => {
        requireAdmin(context)
        const input = riftDuoConsentInputSchema.safeParse(context.body)
        if (!input.success)
          return invalid(
            context,
            input.error.issues.map(issue => issue.message)
          )
        return owner(
          context,
          'duo.write',
          Effect.flatMap(RiftStore, store => store.addDuoConsent(input.data)).pipe(
            invalidateAfterWrite,
            Effect.as({ ok: true as const })
          )
        )
      })
      .delete('/owner/duo-consent/:id', context => {
        requireAdmin(context)
        const id = toInt(context.params.id)
        if (id === undefined) return invalid(context, ['id'])
        return owner(
          context,
          'duo.revoke',
          Effect.flatMap(RiftStore, store => store.revokeDuoConsent(id)).pipe(
            invalidateAfterWrite,
            Effect.map(revoked => ({ ok: true as const, revoked }))
          )
        )
      })
  )
}
