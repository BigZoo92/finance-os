/**
 * Source resolution for RIFT//OS read routes (contract §2):
 * - admin with collected data: the owner's private view (`private`, no-store);
 * - visitor with publication enabled and collected data: `published`;
 * - otherwise the synthetic showcase (`showcase`).
 * Fail soft: a store failure degrades to the showcase, never to an error page.
 */
import {
  createRiftViews,
  datasetFromRecords,
  datasetFromShowcase,
  type RiftViews,
} from '@finance-os/rift/dto'
import { getShowcaseDataset } from '@finance-os/rift/showcase'
import { Effect } from 'effect'
import { type OwnerRecords, RiftStore } from './store'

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

type OwnerCache = {
  loadedAt: number
  records: OwnerRecords | null
  views: Map<'published' | 'private', RiftViews>
}

export const createRiftResolver = (options: { now?: () => number } = {}) => {
  const now = options.now ?? Date.now
  let cache: OwnerCache | null = null

  const ownerViews = (
    records: OwnerRecords,
    provenance: 'published' | 'private',
    entry: OwnerCache
  ) => {
    const existing = entry.views.get(provenance)
    if (existing) return existing
    const views = createRiftViews(datasetFromRecords(records), provenance)
    entry.views.set(provenance, views)
    return views
  }

  const loadOwner = Effect.gen(function* () {
    if (cache && now() - cache.loadedAt < OWNER_TTL_MS) return cache
    const store = yield* RiftStore
    const records = yield* store.loadOwnerRecords
    cache = { loadedAt: now(), records, views: new Map() }
    return cache
  })

  const showcase = (degraded: boolean): ResolvedViews => ({
    views: getShowcaseViews(),
    provenance: 'showcase',
    degraded,
  })

  const resolve = (mode: 'admin' | 'demo') =>
    Effect.gen(function* () {
      const store = yield* RiftStore
      if (mode === 'admin') {
        const entry = yield* loadOwner
        if (entry.records && entry.records.matches.length > 0) {
          return {
            views: ownerViews(entry.records, 'private', entry),
            provenance: 'private',
            degraded: false,
          } satisfies ResolvedViews
        }
        return showcase(false)
      }
      const published = yield* store.getPublicationEnabled
      if (!published) return showcase(false)
      const entry = yield* loadOwner
      if (entry.records && entry.records.matches.length > 0) {
        return {
          views: ownerViews(entry.records, 'published', entry),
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
    return ownerViews(entry.records, 'published', entry)
  })

  return {
    resolve,
    preview,
    invalidate: () => {
      cache = null
    },
  }
}

export type RiftResolver = ReturnType<typeof createRiftResolver>
