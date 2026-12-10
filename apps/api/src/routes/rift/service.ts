import { createHmac, randomBytes } from 'node:crypto'
/**
 * Source resolution for RIFT//OS read routes (contract §2):
 * - admin with collected data: the owner's private view (`private`, no-store);
 * - visitor with publication enabled, a production Riot key on the last collector run and
 *   a recorded production-key start: `published`, built only from records fetched since
 *   that start (dev/personal-key history stays owner-only);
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
  /** Keyed by `private` or `published:<salt fingerprint>:<since>`; null when nothing is publishable. */
  views: Map<string, RiftViews | null>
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
): state is PublicationState & { publicIdSalt: string; productionKeySince: string } =>
  state.enabled &&
  state.riotKeyType === PUBLIC_RIOT_KEY_TYPE &&
  state.publicIdSalt !== null &&
  state.productionKeySince !== null

/**
 * Contract §9 per record, not per run: keep only records whose source document was
 * fetched at or after `since` (the production-key start). A record with no source
 * document stays owner-only. Every published aggregate is computed from this subset.
 */
export const productionEraRecords = (records: OwnerRecords, since: string): OwnerRecords => {
  const cutoff = Date.parse(since)
  const eligible = (at: string | undefined) => at !== undefined && Date.parse(at) >= cutoff
  const fetched = records.sourceFetchedAt
  const matches = records.matches.filter(match => eligible(fetched.matches.get(match.matchId)))
  const kept = new Set(matches.map(match => match.matchId))
  return {
    ...records,
    ranks: records.ranks.filter(rank => eligible(fetched.ranks.get(rank.queueType))),
    masteries: records.masteries.filter(mastery =>
      eligible(fetched.masteries.get(mastery.championId))
    ),
    matches,
    timelines: new Map(
      [...records.timelines].filter(
        ([matchId]) => kept.has(matchId) && eligible(fetched.timelines.get(matchId))
      )
    ),
  }
}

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
    if (existing != null) return existing
    const views = createRiftViews(datasetFromRecords(records), 'private')
    entry.views.set('private', views)
    return views
  }

  /**
   * Published views never carry a real Riot match id (see `publicMatchId`) and, given a
   * production-key start, only records collected since then. Null when nothing remains.
   */
  const publishedViews = (
    records: OwnerRecords,
    entry: OwnerCache,
    salt: string,
    since: string | null
  ) => {
    const key = `published:${publicMatchId(salt, 'views-cache-key')}:${since ?? 'all'}`
    const existing = entry.views.get(key)
    if (existing !== undefined) return existing
    const scoped = since === null ? records : productionEraRecords(records, since)
    const views =
      scoped.matches.length === 0
        ? null
        : createRiftViews(
            datasetFromRecords(
              pseudonymizeMatchIds(scoped, matchId => publicMatchId(salt, matchId))
            ),
            'published'
          )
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
      const views = entry.records
        ? publishedViews(entry.records, entry, state.publicIdSalt, state.productionKeySince)
        : null
      return views
        ? ({ views, provenance: 'published', degraded: false } satisfies ResolvedViews)
        : showcase(false)
    }).pipe(
      // Fail soft (AGENTS.md): any source failure, typed or not, degrades to the labelled
      // showcase; the route logs `degraded`. A broken store never takes RIFT//OS down.
      Effect.catchAllCause(() => Effect.succeed(showcase(true)))
    )

  /**
   * Owner preview of what visitors would see once publication is enabled: limited to the
   * production era when it is known (stored, or the last run used a production key);
   * otherwise a format preview of every record (owner-only, never served to visitors).
   */
  const preview = Effect.gen(function* () {
    const entry = yield* loadOwner
    if (!entry.records || entry.records.matches.length === 0) return null
    const state = yield* publication.get
    const since =
      state.productionKeySince ??
      (state.riotKeyType === PUBLIC_RIOT_KEY_TYPE ? state.riotRunStartedAt : null)
    return publishedViews(entry.records, entry, state.publicIdSalt ?? PREVIEW_SALT, since)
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
