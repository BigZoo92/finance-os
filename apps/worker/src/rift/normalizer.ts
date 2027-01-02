/**
 * RIFT//OS worker normalizer: reads unprocessed `ingest_raw_document` rows of
 * providers `riot` and `ddragon` (written by the Go collector), plans writes with
 * `planDocument`, applies them idempotently (upserts) and marks the document
 * processed in the same transaction. Never calls Riot.
 *
 * Effect service: `RiftIngestSink` (Context.Tag) abstracts PostgreSQL so the
 * orchestration is tested with an in-memory sink.
 */
import { sql } from 'drizzle-orm'
import { Context, Data, Effect, Layer } from 'effect'
import { planDocument, type RawDocument, type RiftIssueReason, type RiftWrite } from './plan'

export class RiftIngestError extends Data.TaggedError('RiftIngestError')<{
  readonly operation: string
  readonly documentId: number | null
  readonly cause: unknown
}> {}

export type RiftIngestSinkShape = {
  readonly fetchBatch: (limit: number) => Effect.Effect<RawDocument[], RiftIngestError>
  readonly applyDocument: (
    document: RawDocument,
    writes: RiftWrite[]
  ) => Effect.Effect<void, RiftIngestError>
}

export class RiftIngestSink extends Context.Tag('@finance-os/worker/RiftIngestSink')<
  RiftIngestSink,
  RiftIngestSinkShape
>() {}

export type RiftNormalizerSummary = {
  fetched: number
  processed: number
  issues: number
  failed: number
  byKind: Record<string, number>
  /** Issue documents by reason (reported to the reliability runtime). */
  issueReasons: Partial<Record<RiftIssueReason, number>>
}

/**
 * One normalizer pass. A sink failure on a document stops the pass (transient
 * database error): the document stays unprocessed and is retried next pass.
 */
export const runRiftNormalizer = (options: { batchSize?: number } = {}) =>
  Effect.gen(function* () {
    const sink = yield* RiftIngestSink
    const documents = yield* sink.fetchBatch(options.batchSize ?? 100)
    const summary: RiftNormalizerSummary = {
      fetched: documents.length,
      processed: 0,
      issues: 0,
      failed: 0,
      byKind: {},
      issueReasons: {},
    }
    // Matches before timelines within a batch keeps participant rows available early.
    const ordered = [...documents].sort(
      (left, right) => rank(left) - rank(right) || left.id - right.id
    )
    for (const document of ordered) {
      const writes = planDocument(document)
      const applied = yield* Effect.either(sink.applyDocument(document, writes))
      if (applied._tag === 'Left') {
        summary.failed += 1
        break
      }
      summary.processed += 1
      for (const write of writes) {
        summary.byKind[write.kind] = (summary.byKind[write.kind] ?? 0) + 1
        if (write.kind === 'issue') {
          summary.issues += 1
          summary.issueReasons[write.reason] = (summary.issueReasons[write.reason] ?? 0) + 1
        }
      }
    }
    return summary
  })

const rank = (document: RawDocument) => (document.resourceKey.includes(':timeline:') ? 1 : 0)

type Executor = { execute: (statement: ReturnType<typeof sql>) => Promise<unknown> }
type TransactionalDb = Executor & {
  transaction: <T>(run: (tx: Executor) => Promise<T>) => Promise<T>
}

const applyWrite = async (tx: Executor, document: RawDocument, write: RiftWrite) => {
  switch (write.kind) {
    case 'account': {
      const { puuid, gameName, tagLine } = write.account
      const pendingKey = `riotid:${gameName.toLowerCase()}#${tagLine.toLowerCase()}`
      await tx.execute(sql`
        insert into rift_account (puuid, game_name, tag_line, platform, region, is_owner, source_document_id, updated_at)
        select ${puuid}, ${gameName}, ${tagLine}, t.config->>'platform', t.config->>'region', t.target_key is not null, ${document.id}, now()
        from (select 1) as one
        left join lateral (
          select target_key, config from ingest_target
          where provider = 'riot' and (target_key = ${puuid} or target_key = ${pendingKey})
          limit 1
        ) t on true
        on conflict (puuid) do update set game_name = excluded.game_name, tag_line = excluded.tag_line,
          platform = coalesce(excluded.platform, rift_account.platform), region = coalesce(excluded.region, rift_account.region),
          is_owner = excluded.is_owner, source_document_id = excluded.source_document_id, updated_at = now()`)
      return
    }
    case 'ranks':
      for (const rankRow of write.ranks) {
        await tx.execute(sql`
          insert into rift_rank (puuid, queue_type, tier, division, league_points, wins, losses, source_document_id, fetched_at)
          values (${write.puuid}, ${rankRow.queueType}, ${rankRow.tier}, ${rankRow.division}, ${rankRow.leaguePoints}, ${rankRow.wins}, ${rankRow.losses}, ${document.id}, ${write.fetchedAt}::timestamptz)
          on conflict (puuid, queue_type) do update set tier = excluded.tier, division = excluded.division,
            league_points = excluded.league_points, wins = excluded.wins, losses = excluded.losses,
            source_document_id = excluded.source_document_id, fetched_at = excluded.fetched_at
          where rift_rank.fetched_at <= excluded.fetched_at`)
      }
      return
    case 'masteries':
      for (const mastery of write.masteries) {
        await tx.execute(sql`
          insert into rift_mastery (puuid, champion_id, champion_level, champion_points, last_play_time, fetched_at)
          values (${write.puuid}, ${mastery.championId}, ${mastery.championLevel}, ${mastery.championPoints}, ${mastery.lastPlayTime}::timestamptz, ${write.fetchedAt}::timestamptz)
          on conflict (puuid, champion_id) do update set champion_level = excluded.champion_level,
            champion_points = excluded.champion_points, last_play_time = excluded.last_play_time, fetched_at = excluded.fetched_at
          where rift_mastery.fetched_at <= excluded.fetched_at`)
      }
      return
    case 'match': {
      const match = write.match
      await tx.execute(sql`
        insert into rift_match (match_id, platform_id, queue_id, game_version, patch, started_at, duration_s, payload, source_document_id)
        values (${match.matchId}, ${match.platformId}, ${match.queueId}, ${match.gameVersion}, ${match.patch}, ${match.startedAt}::timestamptz, ${match.durationS}, ${JSON.stringify(match)}::jsonb, ${document.id})
        on conflict (match_id) do update set payload = excluded.payload, source_document_id = excluded.source_document_id`)
      for (const participant of match.participants) {
        await tx.execute(sql`
          insert into rift_match_participant (match_id, puuid, champion_id, role, win)
          values (${match.matchId}, ${participant.puuid}, ${participant.championId}, ${participant.role}, ${participant.win})
          on conflict (match_id, puuid) do update set champion_id = excluded.champion_id, role = excluded.role, win = excluded.win`)
        if (participant.riotId) {
          const [gameName, tagLine] = participant.riotId.split('#')
          // Resolve consented duo partners from public match data (no extra collection).
          await tx.execute(sql`
            update rift_duo_consent set puuid = ${participant.puuid}
            where puuid is null and revoked_at is null
              and lower(game_name) = lower(${gameName ?? ''}) and lower(tag_line) = lower(${tagLine ?? ''})`)
        }
      }
      return
    }
    case 'timeline':
      await tx.execute(sql`
        insert into rift_timeline (match_id, payload, source_document_id)
        values (${write.timeline.matchId}, ${JSON.stringify(write.timeline)}::jsonb, ${document.id})
        on conflict (match_id) do update set payload = excluded.payload, source_document_id = excluded.source_document_id`)
      return
    case 'ddragon-champions':
      for (const champion of write.champions) {
        await tx.execute(sql`
          insert into rift_ddragon_champion (version, champion_id, key, name, tags)
          values (${write.version}, ${champion.championId}, ${champion.key}, ${champion.name}, ${JSON.stringify(champion.tags)}::jsonb)
          on conflict (version, champion_id) do update set key = excluded.key, name = excluded.name, tags = excluded.tags`)
      }
      return
    case 'issue':
      await tx.execute(sql`
        insert into rift_ingest_issue (document_id, resource_key, issues)
        values (${document.id}, ${document.resourceKey}, ${JSON.stringify(write.issues)}::jsonb)`)
      return
  }
}

export const makePostgresRiftIngestSink = (db: TransactionalDb): RiftIngestSinkShape => ({
  fetchBatch: limit =>
    Effect.tryPromise({
      try: async () => {
        const rows = (await db.execute(sql`
          select id, provider, resource_key, fetched_at, http_status, payload
          from ingest_raw_document
          where provider in ('riot', 'ddragon') and processed_at is null
          order by id
          limit ${limit}`)) as Record<string, unknown>[]
        return rows.map(row => ({
          id: Number(row.id),
          provider: String(row.provider),
          resourceKey: String(row.resource_key),
          fetchedAt:
            row.fetched_at instanceof Date ? row.fetched_at.toISOString() : String(row.fetched_at),
          httpStatus: Number(row.http_status),
          payload: row.payload,
        }))
      },
      catch: cause => new RiftIngestError({ operation: 'fetchBatch', documentId: null, cause }),
    }),
  applyDocument: (document, writes) =>
    Effect.tryPromise({
      try: () =>
        db.transaction(async tx => {
          for (const write of writes) await applyWrite(tx, document, write)
          await tx.execute(
            sql`update ingest_raw_document set processed_at = now() where id = ${document.id} and processed_at is null`
          )
        }),
      catch: cause =>
        new RiftIngestError({ operation: 'applyDocument', documentId: document.id, cause }),
    }),
})

export const RiftIngestSinkLive = (db: TransactionalDb) =>
  Layer.succeed(RiftIngestSink, makePostgresRiftIngestSink(db))

type Log = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

/** Outcome of one scheduled pass, handed to the reliability reporter. */
export type RiftNormalizerPass =
  | { readonly status: 'ok'; readonly summary: RiftNormalizerSummary; readonly durationMs: number }
  | { readonly status: 'error'; readonly operation: string; readonly durationMs: number }

/** Periodic pass with an in-process re-entrancy guard (single worker instance). */
export const startRiftNormalizerScheduler = ({
  db,
  intervalMs,
  batchSize,
  log,
  onPass,
  setIntervalImpl = setInterval,
}: {
  db: TransactionalDb
  intervalMs: number
  batchSize?: number
  log: Log
  onPass?: (pass: RiftNormalizerPass) => void
  setIntervalImpl?: (handler: () => void, ms: number) => ReturnType<typeof setInterval>
}) => {
  let running = false
  const layer = RiftIngestSinkLive(db)
  const tick = async () => {
    if (running) return
    running = true
    const startedAt = Date.now()
    const result = await Effect.runPromise(
      Effect.either(
        runRiftNormalizer(batchSize === undefined ? {} : { batchSize }).pipe(Effect.provide(layer))
      )
    )
    running = false
    const durationMs = Date.now() - startedAt
    if (result._tag === 'Left') {
      log({ level: 'warn', msg: 'rift normalizer pass failed', operation: result.left.operation })
      onPass?.({ status: 'error', operation: result.left.operation, durationMs })
      return
    }
    if (result.right.fetched > 0 || result.right.failed > 0) {
      log({
        level: result.right.failed > 0 ? 'warn' : 'info',
        msg: 'rift normalizer pass',
        ...result.right,
        durationMs,
      })
    }
    onPass?.({ status: 'ok', summary: result.right, durationMs })
  }
  void tick()
  return setIntervalImpl(() => void tick(), intervalMs)
}
