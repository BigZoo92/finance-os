#!/usr/bin/env bun
/**
 * The temporal knowledge graph on REAL records, in a database of its own: the real world seed,
 * real SEC EDGAR filings of the watchlist (`SEC_WATCHLIST`), their 8-K items and periodic reports
 * turned into `world` events by the deterministic extraction tier, then reads of the journal and
 * of the Neo4j projection on both clocks, compared with each other.
 *
 * Usage (a migrated or empty database whose name starts with `finance_os_graph_`):
 *
 *   DATABASE_URL=postgres://…/finance_os_graph_<run> SEC_EDGAR_USER_AGENT='<name> <contact>' \
 *     bun scripts/research/graph-real-records.ts ingest [--lookback-days=365] [--raw-dir=path]
 *   bun scripts/graph-projection.ts catch-up --without-lock   # then verify, rebuild, verify, status
 *   DATABASE_URL=… GRAPH_PROJECTION_HTTP_URL=… NEO4J_USERNAME=… NEO4J_PASSWORD=… \
 *     bun scripts/research/graph-real-records.ts read [--report=path.json]
 *
 * `ingest` migrates, applies the seed, captures and extracts, then runs the promotion rules; it is
 * idempotent (a second run creates nothing new unless EDGAR published a new filing). `read`
 * answers as-of questions on the recorded and public clocks from the journal (the reference) and
 * from Neo4j, and reports every mismatch, the provenance of an event, the quarantine and the
 * event exposures the forecaster would read. The User-Agent is read from the environment only and
 * never printed. Output: one JSON document on stdout.
 */
import { writeFile } from 'node:fs/promises'
import { loadEventExposures } from '../../apps/worker/src/forecasts/event-exposures'
import { captureSecFilings } from '../../apps/worker/src/knowledge/capture'
import { extractFilingEvents } from '../../apps/worker/src/knowledge/extract'
import {
  createExtractionCacheStore,
  measuredExtractorQualities,
} from '../../apps/worker/src/knowledge/pipeline'
import { runPromotion } from '../../apps/worker/src/knowledge/promotion'
import { applyWorldSeed } from '../../apps/worker/src/knowledge/world-seed/apply'
import { buildWorldSeed } from '../../apps/worker/src/knowledge/world-seed/build'
import { createFileRawArtifactStore } from '../../apps/worker/src/registers/raw-store'
import { createModelRouter, DETERMINISTIC_EXTRACTORS } from '../../packages/ai/src/extraction'
import { createDbClient } from '../../packages/db/src/client'
import {
  createGraphQueries,
  createMemoryGraphReader,
  createNeo4jHttpClient,
  edgesAsKnownAt,
  instrumentEventExposuresOf,
  toEdgeVersions,
  type GraphEdgeVersion,
  type KnowledgeClock,
} from '../../packages/db/src/graph-projection'
import { createKnowledgeRepository } from '../../packages/db/src/knowledge/repository'
import { createLedgerRepository } from '../../packages/db/src/ledger/repository'
import { runMigrations } from '../../packages/db/src/migrate'
import { createGraphJournalRepository } from '../../packages/db/src/research/repository'
import {
  EVENT_CONDITIONED_CONFIG,
  eventSeverityOf,
} from '../../packages/finance-engine/src/forecast/market'
import { createHttpClient } from '../../packages/market-data/src/http'
import { SEC_WATCHLIST } from '../../packages/market-data/src/universe'

const command = process.argv[2]
const argument = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl || (command !== 'ingest' && command !== 'read')) {
  console.error('usage: DATABASE_URL=… bun scripts/research/graph-real-records.ts ingest|read')
  process.exit(2)
}
const databaseName = new URL(databaseUrl).pathname.slice(1)
if (!databaseName.startsWith('finance_os_graph_')) {
  console.error(`refusing to write into "${databaseName}": use a finance_os_graph_* database`)
  process.exit(2)
}

const timed = async <T>(run: () => Promise<T>) => {
  const started = performance.now()
  const value = await run()
  return { value, ms: Math.round(performance.now() - started) }
}
/** A string property of a statement, else the fallback. */
const textOf = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback)

const countBy = <T>(items: readonly T[], key: (item: T) => string) => {
  const counts: Record<string, number> = {}
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)))
}

const ingest = async () => {
  const userAgent = process.env.SEC_EDGAR_USER_AGENT ?? ''
  if (!userAgent) {
    console.error('SEC_EDGAR_USER_AGENT is required (inline, never stored)')
    process.exit(2)
  }
  const lookbackDays = Number(argument('lookback-days', '365'))
  const rawDir = argument('raw-dir', '')
  const migration = await timed(() => runMigrations({ databaseUrl }))
  const client = createDbClient(databaseUrl)
  try {
    const knowledge = createKnowledgeRepository(client.db)
    const journal = createGraphJournalRepository(client.db)
    const ledger = createLedgerRepository(client.db)
    const now = () => new Date()
    const seed = await timed(() => applyWorldSeed(buildWorldSeed(), { knowledge, journal }))
    let requests = 0
    const http = createHttpClient()
    const countingHttp: typeof http = {
      ...http,
      get: async request => {
        requests += 1
        return http.get(request)
      },
    }
    const capture = await timed(() =>
      captureSecFilings({
        knowledge,
        ledger,
        rawStore: rawDir ? createFileRawArtifactStore({ root: rawDir }) : null,
        now,
        http: countingHttp,
        userAgent,
        watchlist: SEC_WATCHLIST,
        lookbackDays,
      })
    )
    const router = createModelRouter({
      cache: createExtractionCacheStore(knowledge),
      deterministic: DETERMINISTIC_EXTRACTORS,
    })
    const extraction = await timed(() =>
      extractFilingEvents(
        { router, knowledge, journal, requestId: `graph-real-${Date.now()}` },
        capture.value.filings
      )
    )
    const promotion = await timed(async () =>
      runPromotion({ knowledge, journal, now, qualities: await measuredExtractorQualities() })
    )
    const filings = capture.value.filings
    return {
      command: 'ingest',
      database: databaseName,
      lookbackDays,
      migrationMs: migration.ms,
      seed: { ...seed.value, ms: seed.ms },
      capture: {
        ms: capture.ms,
        edgarRequests: requests,
        registrants: SEC_WATCHLIST.length,
        failures: capture.value.failures,
        filings: filings.length,
        newEpisodes: filings.filter(item => item.created).length,
        byForm: countBy(filings, item => item.filing.form),
        byRegistrant: countBy(filings, item => item.registrantName),
        earliestFiling: filings.map(item => item.filing.filingDate).sort()[0] ?? null,
        latestFiling:
          filings
            .map(item => item.filing.filingDate)
            .sort()
            .at(-1) ?? null,
      },
      extraction: { ...extraction.value, ms: extraction.ms },
      promotion: { ...promotion.value, ms: promotion.ms },
    }
  } finally {
    await client.close()
  }
}

const NEW_YORK = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** Local date (`YYYY-MM-DD`) and minutes after midnight of an instant in New York. */
const newYorkTime = (iso: string) => {
  const parts = Object.fromEntries(
    NEW_YORK.formatToParts(new Date(iso)).map(part => [part.type, part.value])
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  }
}

const sameSet = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && [...left].sort().join('|') === [...right].sort().join('|')

const read = async () => {
  const client = createDbClient(databaseUrl)
  const { GRAPH_PROJECTION_HTTP_URL, NEO4J_USERNAME, NEO4J_PASSWORD } = process.env
  try {
    const journal = createGraphJournalRepository(client.db)
    const knowledge = createKnowledgeRepository(client.db)
    const load = await timed(async () => {
      const rows = []
      let afterId = 0
      for (;;) {
        const page = await journal.changelogSince({ afterId, limit: 5_000 })
        if (page.length === 0) break
        rows.push(...page)
        afterId = page.at(-1)?.id ?? afterId
      }
      const episodes = await journal.episodesByIds([...new Set(rows.map(row => row.episodeId))])
      return { rows, episodes }
    })
    const { rows, episodes } = load.value
    const episodeById = new Map(episodes.map(episode => [episode.id, episode]))
    const edges: GraphEdgeVersion[] = toEdgeVersions(rows, {
      episodeAvailableAt: id => episodeById.get(id)?.availableAt ?? null,
    })
    const oracle = createMemoryGraphReader({ edges })
    const recordedSince = new Date(Math.min(...rows.map(row => row.recordedAt.getTime())))
    const now = new Date()
    const instants: Array<{ label: string; at: Date }> = [
      { label: 'now', at: now },
      { label: 'before-recording', at: new Date(recordedSince.getTime() - 1_000) },
      { label: '2026-07-01', at: new Date('2026-07-01T00:00:00.000Z') },
      { label: '2026-01-01', at: new Date('2026-01-01T00:00:00.000Z') },
    ]
    const clocks: KnowledgeClock[] = ['recorded', 'public']
    const eventVersions = edges.filter(
      edge => edge.predicate === 'AFFECTS' && edge.partition === 'world' && edge.method === 'parser'
    )
    // Current versions; a superseded one is a correction kept in history.
    const events = eventVersions.filter(edge => edge.recordedTo === null)
    const correctedPairs = eventVersions
      .filter(edge => edge.recordedTo !== null)
      .flatMap(edge => {
        const successor = eventVersions.find(
          next => next.assertionKey === edge.assertionKey && next.version === edge.version + 1
        )
        return successor ? [{ previous: edge, successor }] : []
      })
    const corrections = correctedPairs.map(
      ({ previous, successor }) =>
        (Date.parse(successor.availableFrom) - Date.parse(previous.availableFrom)) / 3_600_000
    )
    // Between the first (too early) public time and the corrected one, the public clock must not
    // know the event any more: neither in the journal nor in Neo4j.
    const midpointOf = ({ previous, successor }: (typeof correctedPairs)[number]) =>
      new Date((Date.parse(previous.availableFrom) + Date.parse(successor.availableFrom)) / 2)
    const publicLeaksInJournal = correctedPairs.filter(pair =>
      edgesAsKnownAt(edges, midpointOf(pair), { clock: 'public' }).some(
        edge => edge.assertionKey === pair.previous.assertionKey
      )
    ).length

    // Journal (reference) on both clocks.
    const asOf = instants.flatMap(({ label, at }) =>
      clocks.map(clock => {
        const known = edgesAsKnownAt(edges, at, { clock })
        return {
          instant: label,
          at: at.toISOString(),
          clock,
          statements: known.length,
          secEvents: known.filter(edge => eventVersions.includes(edge)).length,
          withResearch: edgesAsKnownAt(edges, at, { clock, includeResearch: true }).length,
        }
      })
    )

    // Neo4j against the journal: every registrant's neighbourhood on both clocks, all instants.
    let projection: Record<string, unknown> = { skipped: 'GRAPH_PROJECTION_HTTP_URL missing' }
    if (GRAPH_PROJECTION_HTTP_URL && NEO4J_USERNAME && NEO4J_PASSWORD) {
      const queries = createGraphQueries(
        createNeo4jHttpClient({
          url: GRAPH_PROJECTION_HTTP_URL,
          username: NEO4J_USERNAME,
          password: NEO4J_PASSWORD,
          timeoutMs: 120_000,
        })
      )
      const mismatches: Array<Record<string, unknown>> = []
      let comparisons = 0
      const compare = await timed(async () => {
        for (const registrant of SEC_WATCHLIST) {
          const key = `LegalEntity:cik:${registrant.cik}`
          for (const { label, at } of instants) {
            for (const clock of clocks) {
              const input = { key, knownAt: at, maxHops: 2, clock }
              const [graph, reference] = await Promise.all([
                queries.reach(input),
                oracle.reach(input),
              ])
              comparisons += 1
              const left = graph.map(item => `${item.key}@${item.hops}`)
              const right = reference.map(item => `${item.key}@${item.hops}`)
              if (!sameSet(left, right)) {
                mismatches.push({
                  key,
                  instant: label,
                  clock,
                  neo4j: left.length,
                  journal: right.length,
                })
              }
            }
          }
        }
        const window = { from: new Date(now.getTime() - 7 * 86_400_000), to: now, limit: 10_000 }
        const [graphChanges, referenceChanges] = await Promise.all([
          queries.changesBetween(window),
          oracle.changesBetween(window),
        ])
        comparisons += 1
        if (graphChanges.length !== referenceChanges.length) {
          mismatches.push({
            query: 'changesBetween',
            neo4j: graphChanges.length,
            journal: referenceChanges.length,
          })
        }
        // The corrected events, at the midpoint of their two public times, on the public clock.
        let neo4jMidpointLeaks = 0
        for (const pair of correctedPairs) {
          const reached = await queries.reach({
            key: `LegalEntity:${pair.previous.object.id}`,
            knownAt: midpointOf(pair),
            maxHops: 1,
            clock: 'public',
          })
          comparisons += 1
          if (reached.some(item => item.key === `Event:${pair.previous.subject.id}`)) {
            neo4jMidpointLeaks += 1
          }
        }
        return { changes: referenceChanges.length, neo4jMidpointLeaks }
      })
      const sample = events.toSorted((a, b) => b.availableFrom.localeCompare(a.availableFrom))[0]
      const history = sample
        ? await queries.entityHistory({ key: `Event:${sample.subject.id}` })
        : null
      projection = {
        comparisons,
        mismatches,
        compareMs: compare.ms,
        changesLast7Days: compare.value.changes,
        correctedEventsKnownAtMidpoint: compare.value.neo4jMidpointLeaks,
        sampleEventHistory: history
          ? { entity: history.entity, versions: history.edges.length }
          : null,
      }
    }

    // Provenance of a sample of SEC events: statement → episode → EDGAR document → raw bytes,
    // with the checks every event must pass (checked on all of them, shown on the sample).
    const rawKept = new Set(
      (
        await client.sql<
          { sha256: string }[]
        >`select sha256 from raw_artifact where provider = 'sec_edgar'`
      ).map(row => row.sha256)
    )
    const provenanceOf = (edge: GraphEdgeVersion) => {
      const episode = episodeById.get(edge.episodeId)
      const filingDate = textOf(edge.properties?.filingDate)
      const checks = {
        episodeFound: episode !== undefined,
        edgarUrl: episode?.url?.startsWith('https://www.sec.gov/Archives/edgar/data/') ?? false,
        rawArtifactKept: episode?.rawArtifactSha256
          ? rawKept.has(episode.rawArtifactSha256)
          : false,
        publicBeforeRecorded: Date.parse(edge.availableFrom) <= Date.parse(edge.recordedFrom),
        validFromNotAfterFiling: edge.validFrom !== null && edge.validFrom <= filingDate,
        // EDGAR's public instant is the acceptance time; a filing accepted after 17:30 New York
        // time carries the next business day's filing date, never an earlier one.
        publicConsistentWithFilingDate: (() => {
          const { date, minutes } = newYorkTime(edge.availableFrom)
          return date === filingDate || (date < filingDate && minutes >= 17 * 60 + 30)
        })(),
        primaryFingerprint: episode?.independence !== null && episode?.independence !== undefined,
      }
      return { edge, episode, checks }
    }
    const allProvenance = events.map(provenanceOf)
    const failedChecks = Object.fromEntries(
      Object.keys(allProvenance[0]?.checks ?? {}).map(name => [
        name,
        allProvenance.filter(item => !item.checks[name as keyof typeof item.checks]).length,
      ])
    )
    const byPublic = events.toSorted((a, b) => b.availableFrom.localeCompare(a.availableFrom))
    const sample = [
      byPublic[0],
      byPublic.at(-1),
      byPublic.find(edge => edge.properties?.form === '10-K'),
      byPublic.find(edge => textOf(edge.properties?.form).endsWith('/A')),
      byPublic.find(edge => edge.properties?.eventType === 'officer_director_change'),
    ].filter(
      (edge, index, list): edge is GraphEdgeVersion =>
        edge !== undefined && list.indexOf(edge) === index
    )
    const provenance = {
      checkedEvents: allProvenance.length,
      failedChecks,
      failures: allProvenance
        .filter(item => Object.values(item.checks).some(ok => !ok))
        .map(item => ({
          event: item.edge.subject.id,
          form: item.edge.properties?.form ?? null,
          filingDate: item.edge.properties?.filingDate ?? null,
          publicFrom: item.edge.availableFrom,
          failed: Object.entries(item.checks)
            .filter(([, ok]) => !ok)
            .map(([name]) => name),
        })),
      sample: sample.map(edge => {
        const { episode, checks } = provenanceOf(edge)
        return {
          event: edge.subject.id,
          affects: edge.object.id,
          eventType: edge.properties?.eventType ?? null,
          form: edge.properties?.form ?? null,
          filingDate: edge.properties?.filingDate ?? null,
          validFrom: edge.validFrom,
          publicFrom: edge.availableFrom,
          recordedFrom: edge.recordedFrom,
          method: edge.method,
          status: edge.status,
          episode: episode
            ? {
                sourceRef: episode.sourceRef,
                url: episode.url,
                rawArtifactSha256: episode.rawArtifactSha256,
                independenceGroup: episode.independenceGroup,
              }
            : null,
          checks,
        }
      }),
    }

    // Quarantine: what the research partition holds, and that readers leave it out by default.
    const research = await knowledge.liveStatements({ partition: 'research' })
    const quarantinedMentions = await knowledge.quarantinedMentions()
    const quarantine = {
      researchStatements: research.length,
      quarantinedMentions: quarantinedMentions.length,
      worldReadersSeeResearch: edgesAsKnownAt(edges, now).some(
        edge => edge.partition === 'research'
      ),
    }

    // Event exposures as the forecaster reads them (journal, recorded clock, 30-day window).
    const exposures = await timed(() => loadEventExposures(journal, now))
    const anyWindow = instrumentEventExposuresOf(edgesAsKnownAt(edges, now), { maxHops: 4 })
    const exposedIncoming = edges.filter(
      edge =>
        edge.partition === 'world' &&
        ['EXPOSED_TO', 'HOLDS', 'DEPENDS_ON'].includes(edge.predicate) &&
        edge.object.id.startsWith('cik:')
    )
    // Graph-enabled versus graph-disabled (research, public clock): at each weekly cutoff of the
    // last year, the instruments the event-conditioned challenger could speak for, and the
    // registrants with an event in its 30-day window (what fund weights would carry to the funds).
    const windowMs = EVENT_CONDITIONED_CONFIG.lookbackDays * 86_400_000
    const cutoffs = Array.from(
      { length: 53 },
      (_, index) => new Date(now.getTime() - (52 - index) * 7 * 86_400_000)
    )
    const instruments = edges.filter(edge => edge.subject.type === 'Instrument')
    const universe = new Set(instruments.map(edge => edge.subject.id))
    const comparison = {
      clock: 'public',
      cutoffs: cutoffs.length,
      instruments: universe.size,
      instrumentCutoffsWithExposure: 0,
      registrantCutoffs: 0,
      registrantCutoffsWithEvent: 0,
      registrantCutoffsWithMediumOrHighEvent: 0,
    }
    for (const cutoff of cutoffs) {
      const known = edgesAsKnownAt(edges, cutoff, { clock: 'public' })
      const since = cutoff.getTime() - windowMs
      const reached = instrumentEventExposuresOf(known, { maxHops: 4 }).filter(
        path => Date.parse(path.eventPublicAt) >= since
      )
      comparison.instrumentCutoffsWithExposure += new Set(
        reached.map(path => path.instrumentId)
      ).size
      const recent = known.filter(
        edge => eventVersions.includes(edge) && Date.parse(edge.availableFrom) >= since
      )
      for (const registrant of SEC_WATCHLIST) {
        const own = recent.filter(edge => edge.object.id === `cik:${registrant.cik}`)
        comparison.registrantCutoffs += 1
        if (own.length > 0) comparison.registrantCutoffsWithEvent += 1
        if (own.some(edge => eventSeverityOf(textOf(edge.properties?.eventType)) !== 'low')) {
          comparison.registrantCutoffsWithMediumOrHighEvent += 1
        }
      }
    }

    const report = {
      command: 'read',
      database: databaseName,
      journal: {
        loadMs: load.ms,
        assertionVersions: rows.length,
        byPartition: countBy(rows, row => row.partition),
        byPredicate: countBy(rows, row => row.predicate),
        episodes: episodes.length,
        episodesByKind: countBy(episodes, episode => episode.sourceKind),
        secEvents: events.length,
        secEventCorrections: {
          supersededVersions: corrections.length,
          publicTimeShiftHours: countBy(corrections, hours => String(hours)),
          publicClockKnowsAtMidpoint: publicLeaksInJournal,
        },
        secEventsByType: countBy(events, edge => textOf(edge.properties?.eventType, 'unknown')),
        recordedSince: recordedSince.toISOString(),
      },
      asOf,
      projection,
      provenance,
      quarantine,
      eventExposures: {
        ms: exposures.ms,
        exposures: exposures.value.exposures.length,
        instruments: [...new Set(exposures.value.exposures.map(item => item.instrumentId))],
        unknownWeightPaths: exposures.value.unknownWeightPaths,
        eventsInWindow: events.filter(
          edge => Date.parse(edge.availableFrom) >= now.getTime() - 30 * 86_400_000
        ).length,
        instrumentsReachableAnyWindow: [...new Set(anyWindow.map(path => path.instrumentId))],
        exposureEdgesIntoRegistrants: exposedIncoming.length,
      },
      comparison,
    }
    return report
  } finally {
    await client.close()
  }
}

const result = command === 'ingest' ? await ingest() : await read()
const reportPath = argument('report', '')
const json = JSON.stringify(result, null, 2)
console.log(json)
if (reportPath) await writeFile(reportPath, `${json}\n`)
