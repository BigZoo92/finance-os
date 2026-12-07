/**
 * RiftStore: the only RIFT//OS access to PostgreSQL from the API. Effect service
 * (Context.Tag + Layer), typed failures, no provider call ever (the Go collector
 * fetches Riot, the worker normalizes). Raw SQL keeps the API independent of the
 * schema index export; table definitions live in packages/db/src/schema/rift.ts.
 */
import { randomBytes } from 'node:crypto'
import type { RiftAccount, RiftMastery, RiftMatch, RiftRank, RiftTimeline } from '@finance-os/rift'
import type { InsightPreferences, NotebookQuery } from '@finance-os/rift/analytics'
import {
  pendingTargetKey,
  type RiftTargetInput,
  toIngestTargetConfig,
} from '@finance-os/rift/contracts'
import { sql } from 'drizzle-orm'
import { Context, Data, Effect, Layer } from 'effect'
import type { ApiDb } from '../dashboard/types'

export class RiftStoreError extends Data.TaggedError('RiftStoreError')<{
  readonly operation: string
  readonly cause: unknown
}> {}

export type OwnerRecords = {
  account: RiftAccount
  ranks: RiftRank[]
  masteries: RiftMastery[]
  matches: RiftMatch[]
  timelines: Map<string, RiftTimeline>
  consentedDuoPuuids: string[]
  duoLabels: Record<string, string>
}

export type OwnerTarget = {
  targetKey: string
  gameName: string
  tagLine: string
  platform: string
  region: string
  enabled: boolean
  resolved: boolean
  updatedAt: string
}

export type OwnerSettings = {
  publicationEnabled: boolean
  publishedAt: string | null
  preferences: InsightPreferences
  target: OwnerTarget | null
  duoConsents: {
    id: number
    label: string
    gameName: string
    tagLine: string
    resolved: boolean
    consentRecordedAt: string
  }[]
}

/** `riotKeyType` is `development`, `personal`, `production`, or null when no run was recorded. */
export type PublicationState = {
  enabled: boolean
  riotKeyType: string | null
  /** Per-installation secret keying the opaque public match ids; server-only, never serialized. */
  publicIdSalt: string | null
}

export type PrivateNote = {
  id: number
  matchId: string
  body: string
  createdAt: string
  updatedAt: string
}
export type NotebookEntry = { id: number; title: string; query: NotebookQuery; createdAt: string }

export type RiftStoreShape = {
  readonly loadOwnerRecords: Effect.Effect<OwnerRecords | null, RiftStoreError>
  /** Publication flag and the Riot key type recorded by the last collector run (`ingest_cursor` riot/run:last). */
  readonly getPublicationState: Effect.Effect<PublicationState, RiftStoreError>
  /** Returns the installation salt, creating it once (owner publication write only). */
  readonly ensurePublicIdSalt: Effect.Effect<string, RiftStoreError>
  readonly getSettings: Effect.Effect<OwnerSettings, RiftStoreError>
  readonly setTarget: (input: RiftTargetInput) => Effect.Effect<void, RiftStoreError>
  readonly setPublication: (enabled: boolean) => Effect.Effect<void, RiftStoreError>
  readonly setPreferences: (preferences: InsightPreferences) => Effect.Effect<void, RiftStoreError>
  readonly listNotes: Effect.Effect<PrivateNote[], RiftStoreError>
  readonly addNote: (input: {
    matchId: string
    body: string
  }) => Effect.Effect<PrivateNote, RiftStoreError>
  readonly deleteNote: (id: number) => Effect.Effect<boolean, RiftStoreError>
  readonly listNotebook: Effect.Effect<NotebookEntry[], RiftStoreError>
  readonly addNotebook: (query: NotebookQuery) => Effect.Effect<NotebookEntry, RiftStoreError>
  readonly deleteNotebook: (id: number) => Effect.Effect<boolean, RiftStoreError>
  readonly addDuoConsent: (input: {
    gameName: string
    tagLine: string
    label: string
    consentRecordedAt: string
  }) => Effect.Effect<void, RiftStoreError>
  readonly revokeDuoConsent: (id: number) => Effect.Effect<boolean, RiftStoreError>
}

export class RiftStore extends Context.Tag('@finance-os/api/RiftStore')<
  RiftStore,
  RiftStoreShape
>() {}

type Row = Record<string, unknown>

const str = (value: unknown) =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean'
      ? String(value)
      : ''

const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : str(value))

const DEFAULT_PREFERENCES: InsightPreferences = { mutedCategories: [], minStrength: 'medium' }

export const makeRiftStore = (db: ApiDb): RiftStoreShape => {
  const query = (operation: string, statement: ReturnType<typeof sql>) =>
    Effect.tryPromise({
      try: async () => (await db.execute(statement)) as unknown as Row[],
      catch: cause => new RiftStoreError({ operation, cause }),
    })

  const getSettings = Effect.gen(function* () {
    const settingsRows = yield* query(
      'settings.read',
      sql`select publication_enabled, published_at, insight_preferences from rift_owner_settings where id = 1`
    )
    const targetRows = yield* query(
      'target.read',
      sql`select target_key, config, enabled, updated_at from ingest_target where provider = 'riot' order by updated_at desc limit 1`
    )
    const consentRows = yield* query(
      'duo.read',
      sql`select id, label, game_name, tag_line, puuid, consent_recorded_at from rift_duo_consent where revoked_at is null order by id`
    )
    const settings = settingsRows[0]
    const target = targetRows[0]
    const config = (target?.config ?? {}) as Record<string, unknown>
    return {
      publicationEnabled: settings?.publication_enabled === true,
      publishedAt: settings?.published_at ? iso(settings.published_at) : null,
      preferences:
        (settings?.insight_preferences as InsightPreferences | undefined) ?? DEFAULT_PREFERENCES,
      target: target
        ? {
            targetKey: String(target.target_key),
            gameName: str(config.gameName),
            tagLine: str(config.tagLine),
            platform: str(config.platform),
            region: str(config.region),
            enabled: target.enabled === true,
            resolved: !String(target.target_key).startsWith('riotid:'),
            updatedAt: iso(target.updated_at),
          }
        : null,
      duoConsents: consentRows.map(row => ({
        id: Number(row.id),
        label: String(row.label),
        gameName: String(row.game_name),
        tagLine: String(row.tag_line),
        resolved: row.puuid !== null,
        consentRecordedAt: iso(row.consent_recorded_at),
      })),
    } satisfies OwnerSettings
  })

  return {
    loadOwnerRecords: Effect.gen(function* () {
      const accounts = yield* query(
        'owner.account',
        sql`select puuid, game_name, tag_line from rift_account where is_owner order by updated_at desc limit 1`
      )
      const account = accounts[0]
      if (!account) return null
      const puuid = String(account.puuid)
      const [ranks, masteries, matches, consents] = yield* Effect.all(
        [
          query(
            'owner.ranks',
            sql`select queue_type, tier, division, league_points, wins, losses from rift_rank where puuid = ${puuid}`
          ),
          query(
            'owner.masteries',
            sql`select champion_id, champion_level, champion_points, last_play_time from rift_mastery where puuid = ${puuid} order by champion_points desc`
          ),
          query(
            'owner.matches',
            sql`select m.payload as match, t.payload as timeline from rift_match m
                join rift_match_participant p on p.match_id = m.match_id and p.puuid = ${puuid}
                left join rift_timeline t on t.match_id = m.match_id
                order by m.started_at desc limit 1000`
          ),
          query(
            'owner.duo',
            sql`select puuid, label from rift_duo_consent where revoked_at is null and puuid is not null`
          ),
        ],
        { concurrency: 2 }
      )
      const timelines = new Map<string, RiftTimeline>()
      const matchList: RiftMatch[] = []
      for (const row of matches) {
        const match = row.match as RiftMatch | null
        if (!match?.matchId) continue
        matchList.push(match)
        const timeline = row.timeline as RiftTimeline | null
        if (timeline?.matchId) timelines.set(timeline.matchId, timeline)
      }
      return {
        account: { puuid, gameName: String(account.game_name), tagLine: String(account.tag_line) },
        ranks: ranks.map(row => ({
          queueType: String(row.queue_type),
          tier: String(row.tier) as RiftRank['tier'],
          division: String(row.division),
          leaguePoints: Number(row.league_points),
          wins: Number(row.wins),
          losses: Number(row.losses),
        })),
        masteries: masteries.map(row => ({
          championId: Number(row.champion_id),
          championLevel: Number(row.champion_level),
          championPoints: Number(row.champion_points),
          lastPlayTime: iso(row.last_play_time),
        })),
        matches: matchList,
        timelines,
        consentedDuoPuuids: consents.map(row => String(row.puuid)),
        duoLabels: Object.fromEntries(consents.map(row => [String(row.puuid), String(row.label)])),
      } satisfies OwnerRecords
    }),

    getPublicationState: query(
      'publication.read',
      sql`select
            (select publication_enabled from rift_owner_settings where id = 1) as publication_enabled,
            -- to_jsonb keeps this read valid before the public_id_salt column migration.
            (select to_jsonb(s) ->> 'public_id_salt' from rift_owner_settings s where id = 1) as public_id_salt,
            (select cursor->>'keyType' from ingest_cursor where provider = 'riot' and scope_key = 'run:last') as key_type`
    ).pipe(
      Effect.map(([row]) => ({
        enabled: row?.publication_enabled === true,
        riotKeyType: typeof row?.key_type === 'string' ? row.key_type : null,
        publicIdSalt:
          typeof row?.public_id_salt === 'string' && row.public_id_salt.length >= 32
            ? row.public_id_salt
            : null,
      }))
    ),

    // Suspended so every call proposes a fresh random value; the first stored one wins.
    ensurePublicIdSalt: Effect.suspend(() =>
      query(
        'publication.salt',
        sql`insert into rift_owner_settings (id, public_id_salt, updated_at)
          values (1, ${randomBytes(32).toString('base64url')}, now())
          on conflict (id) do update
            set public_id_salt = coalesce(rift_owner_settings.public_id_salt, excluded.public_id_salt)
          returning public_id_salt`
      ).pipe(
        Effect.flatMap(([row]) =>
          typeof row?.public_id_salt === 'string'
            ? Effect.succeed(row.public_id_salt)
            : Effect.fail(new RiftStoreError({ operation: 'publication.salt', cause: 'no-salt' }))
        )
      )
    ),

    getSettings,

    setTarget: input =>
      Effect.gen(function* () {
        const config = JSON.stringify(toIngestTargetConfig(input))
        const pendingKey = pendingTargetKey(input)
        // Keep a resolved PUUID key when the Riot ID did not change; otherwise start a pending key.
        yield* query(
          'target.write',
          sql`with current as (
                select target_key from ingest_target
                where provider = 'riot'
                  and lower(config->>'gameName') = lower(${input.gameName})
                  and lower(config->>'tagLine') = lower(${input.tagLine})
                limit 1
              ), removed as (
                delete from ingest_target where provider = 'riot'
                  and target_key not in (select target_key from current)
              )
              insert into ingest_target (provider, target_key, config, enabled, updated_at)
              values ('riot', coalesce((select target_key from current), ${pendingKey}), ${config}::jsonb, ${input.enabled}, now())
              on conflict (provider, target_key) do update
                set config = excluded.config, enabled = excluded.enabled, updated_at = now()`
        )
      }),

    setPublication: enabled =>
      query(
        'publication.write',
        sql`insert into rift_owner_settings (id, publication_enabled, published_at, updated_at)
            values (1, ${enabled}, ${enabled ? sql`now()` : sql`null`}, now())
            on conflict (id) do update set publication_enabled = excluded.publication_enabled,
              published_at = excluded.published_at, updated_at = now()`
      ).pipe(Effect.asVoid),

    setPreferences: preferences =>
      query(
        'preferences.write',
        sql`insert into rift_owner_settings (id, insight_preferences, updated_at)
            values (1, ${JSON.stringify(preferences)}::jsonb, now())
            on conflict (id) do update set insight_preferences = excluded.insight_preferences, updated_at = now()`
      ).pipe(Effect.asVoid),

    listNotes: query(
      'notes.read',
      sql`select id, match_id, body, created_at, updated_at from rift_private_note order by updated_at desc limit 500`
    ).pipe(
      Effect.map(rows =>
        rows.map(row => ({
          id: Number(row.id),
          matchId: String(row.match_id),
          body: String(row.body),
          createdAt: iso(row.created_at),
          updatedAt: iso(row.updated_at),
        }))
      )
    ),

    addNote: input =>
      query(
        'notes.write',
        sql`insert into rift_private_note (match_id, body) values (${input.matchId}, ${input.body})
            returning id, match_id, body, created_at, updated_at`
      ).pipe(
        Effect.map(([row]) => ({
          id: Number(row?.id),
          matchId: String(row?.match_id),
          body: String(row?.body),
          createdAt: iso(row?.created_at),
          updatedAt: iso(row?.updated_at),
        }))
      ),

    deleteNote: id =>
      query('notes.delete', sql`delete from rift_private_note where id = ${id} returning id`).pipe(
        Effect.map(rows => rows.length > 0)
      ),

    listNotebook: query(
      'notebook.read',
      sql`select id, title, query, created_at from rift_notebook_entry order by created_at desc limit 200`
    ).pipe(
      Effect.map(rows =>
        rows.map(row => ({
          id: Number(row.id),
          title: String(row.title),
          query: row.query as NotebookQuery,
          createdAt: iso(row.created_at),
        }))
      )
    ),

    addNotebook: notebookQuery =>
      query(
        'notebook.write',
        sql`insert into rift_notebook_entry (title, query) values (${notebookQuery.title}, ${JSON.stringify(notebookQuery)}::jsonb)
            returning id, title, query, created_at`
      ).pipe(
        Effect.map(([row]) => ({
          id: Number(row?.id),
          title: String(row?.title),
          query: row?.query as NotebookQuery,
          createdAt: iso(row?.created_at),
        }))
      ),

    deleteNotebook: id =>
      query(
        'notebook.delete',
        sql`delete from rift_notebook_entry where id = ${id} returning id`
      ).pipe(Effect.map(rows => rows.length > 0)),

    addDuoConsent: input =>
      query(
        'duo.write',
        sql`insert into rift_duo_consent (game_name, tag_line, label, consent_recorded_at)
            values (${input.gameName}, ${input.tagLine}, ${input.label}, ${input.consentRecordedAt}::timestamptz)`
      ).pipe(Effect.asVoid),

    revokeDuoConsent: id =>
      query(
        'duo.revoke',
        sql`update rift_duo_consent set revoked_at = now() where id = ${id} and revoked_at is null returning id`
      ).pipe(Effect.map(rows => rows.length > 0)),
  }
}

export const RiftStoreLive = (db: ApiDb) => Layer.succeed(RiftStore, makeRiftStore(db))
