import { createHmac, randomBytes } from 'node:crypto'
/**
 * Source resolution for RIFT//OS read routes (contract §2):
 * - admin with collected data: the owner's private view (`private`, no-store);
 * - visitor with publication enabled, collected data and a production Riot key on the
 *   last collector run: `published`;
 * - otherwise the synthetic showcase (`showcase`).
 * Fail soft: a store failure degrades to the showcase, never to an error page.
 */
import {
  createRiftViews,
  datasetFromRecords,
  datasetFromShowcase,
  pseudonymizeMatchIds,
  type RiftViews,
} from '@finance-os/rift/dto'
import { getShowcaseDataset } from '@finance-os/rift/showcase'
import { Deferred, Effect, FiberId } from 'effect'
import { type OwnerRecords, type PublicationState, RiftStore } from './store'

export type ResolvedViews = {
  views: RiftViews
  provenance: 'published' | 'showcase' | 'private'
  degraded: boolean
}

let showcaseViews: RiftViews | null = null

/** Built once per process (about a second), then memoized per endpoint. */
export const getShowcaseViews = () => {
  showcaseViews ??= createRiftViews(datasetFromShowcase(getShowcaseDataset()), 'showcase')
  return showcaseViews
}

const OWNER_TTL_MS = 5 * 60_000
const PUBLICATION_TTL_MS = 30_000

type OwnerCache = {
  records: OwnerRecords | null
  /** Keyed by `private` or `published:<salt fingerprint>`. */
  views: Map<string, RiftViews>
}

/**
 * Per-process TTL memo with single flight: concurrent misses share one load, a
 * failure is not memoized (the next request retries), and `invalidate` drops the
 * value and discards loads that started before it (generation counter).
 */
export const createSingleFlightMemo = <A, E, R>(
  load: Effect.Effect<A, E, R>,
  ttlMs: number,
  now: () => number
) => {
  let value: { readonly result: A; readonly at: number } | null = null
  let pending: Deferred.Deferred<A, E> | null = null
  let generation = 0

  const get = Effect.suspend((): Effect.Effect<A, E, R> => {
    if (value && now() - value.at < ttlMs) return Effect.succeed(value.result)
    if (pending) return Deferred.await(pending)
    const deferred = Deferred.unsafeMake<A, E>(FiberId.none)
    const started = generation
    pending = deferred
    return load.pipe(
      Effect.tap(result =>
        Effect.sync(() => {
          if (started === generation) value = { result, at: now() }
        })
      ),
      Effect.onExit(exit =>
        Deferred.done(deferred, exit).pipe(
          Effect.andThen(
            Effect.sync(() => {
              if (pending === deferred) pending = null
            })
          )
        )
      )
    )
  })

  return {
    get,
    invalidate: () => {
      generation += 1
      value = null
      pending = null
    },
  }
}

/** Riot key type that may power a public feature (contract §9). */
export const PUBLIC_RIOT_KEY_TYPE = 'production'

/**
 * Opaque public match id: keyed hash of the Riot match id with the installation salt
 * (server-only). Stable for a given salt and not reversible without it; routes resolve
 * it against the pseudonymized dataset (contract §9, no re-identification by match id).
 */
export const publicMatchId = (salt: string, matchId: string) =>
  `m${createHmac('sha256', salt).update(matchId).digest('base64url').slice(0, 22)}`

// Owner preview only, while the installation salt does not exist yet (never published).
const PREVIEW_SALT = randomBytes(32).toString('base64url')

export const isPublishable = (
  state: PublicationState
): state is PublicationState & { publicIdSalt: string } =>
  state.enabled && state.riotKeyType === PUBLIC_RIOT_KEY_TYPE && state.publicIdSalt !== null

export const createRiftResolver = (options: { now?: () => number } = {}) => {
  const now = options.now ?? Date.now

  const owner = createSingleFlightMemo(
    Effect.flatMap(RiftStore, store => store.loadOwnerRecords).pipe(
      Effect.map((records): OwnerCache => ({ records, views: new Map() }))
    ),
    OWNER_TTL_MS,
    now
  )
  const publication = createSingleFlightMemo(
    Effect.flatMap(RiftStore, store => store.getPublicationState),
    PUBLICATION_TTL_MS,
    now
  )

  const privateViews = (records: OwnerRecords, entry: OwnerCache) => {
    const existing = entry.views.get('private')
    if (existing) return existing
    const views = createRiftViews(datasetFromRecords(records), 'private')
    entry.views.set('private', views)
    return views
  }

  /** Published views never carry a real Riot match id (see `publicMatchId`). */
  const publishedViews = (records: OwnerRecords, entry: OwnerCache, salt: string) => {
    const key = `published:${publicMatchId(salt, 'views-cache-key')}`
    const existing = entry.views.get(key)
    if (existing) return existing
    const pseudonymized = pseudonymizeMatchIds(records, matchId => publicMatchId(salt, matchId))
    const views = createRiftViews(datasetFromRecords(pseudonymized), 'published')
    entry.views.set(key, views)
    return views
  }

  const loadOwner = owner.get

  const showcase = (degraded: boolean): ResolvedViews => ({
    views: getShowcaseViews(),
    provenance: 'showcase',
    degraded,
  })

  const resolve = (mode: 'admin' | 'demo') =>
    Effect.gen(function* () {
      if (mode === 'admin') {
        const entry = yield* loadOwner
        if (entry.records && entry.records.matches.length > 0) {
          return {
            views: privateViews(entry.records, entry),
            provenance: 'private',
            degraded: false,
          } satisfies ResolvedViews
        }
        return showcase(false)
      }
      // Contract §9: data collected with a development or personal Riot key never powers a
      // public feature, even when the owner enabled publication.
      const state = yield* publication.get
      if (!isPublishable(state)) return showcase(false)
      const entry = yield* loadOwner
      if (entry.records && entry.records.matches.length > 0) {
        return {
          views: publishedViews(entry.records, entry, state.publicIdSalt),
          provenance: 'published',
          degraded: false,
        } satisfies ResolvedViews
      }
      return showcase(false)
    }).pipe(Effect.catchTag('RiftStoreError', () => Effect.succeed(showcase(true))))

  /** Owner preview of what visitors would see once publication is enabled. */
  const preview = Effect.gen(function* () {
    const entry = yield* loadOwner
    if (!entry.records || entry.records.matches.length === 0) return null
    const state = yield* publication.get
    return publishedViews(entry.records, entry, state.publicIdSalt ?? PREVIEW_SALT)
  })

  return {
    resolve,
    preview,
    invalidate: () => {
      owner.invalidate()
      publication.invalidate()
    },
  }
}

export type RiftResolver = ReturnType<typeof createRiftResolver>
