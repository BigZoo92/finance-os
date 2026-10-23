import type { EpisodeCapture, KnowledgeRepository } from '@finance-os/db/knowledge'
import { canonicalJson, sha256Hex, type LedgerRepository } from '@finance-os/db/ledger'
import type { LedgerDb } from '@finance-os/db/ledger'
import { newsArticle } from '@finance-os/db/schema'
import {
  newsFingerprint,
  primaryFingerprint,
  type SourceFingerprint,
} from '@finance-os/finance-engine/knowledge'
import {
  fetchSecFilings,
  MarketDataError,
  type FilingRecord,
  type HttpClient,
} from '@finance-os/market-data'
import { asc, gte } from 'drizzle-orm'
import type { RawArtifactStore } from '../registers/raw-store'

/**
 * Capture: a source document becomes an immutable raw episode before anything
 * is extracted from it. The episode id is content-addressed (source and
 * SHA-256 of the canonical content), so capturing the same content twice is a
 * no-op and a changed document is a new episode. The canonical bytes are kept
 * as a `raw_artifact` when a raw directory is configured.
 *
 * - SEC filings of the watchlist (primary source: `world` partition;
 *   independence group = the registrant);
 * - stored `news_article` rows (secondary source: `research` partition;
 *   independence group = the origin of the copy, not the domain carrying it).
 *
 * Every episode carries an independence fingerprint (publisher, canonical URL,
 * origins named by the text, near-duplicate signatures): promotion counts
 * independence clusters, so a wire story syndicated to many domains, an edited
 * copy or a republished press release is one source.
 */

export type CapturedFiling = {
  episodeId: string
  created: boolean
  sha256: string
  registrantName: string
  filing: FilingRecord
}

export type CapturedNews = {
  episodeId: string
  created: boolean
  sha256: string
  text: string
}

type CaptureDeps = {
  knowledge: Pick<KnowledgeRepository, 'captureEpisode' | 'upsertEntities' | 'addAliases'>
  ledger: Pick<LedgerRepository, 'recordRawArtifact'>
  rawStore?: RawArtifactStore | null
  now: () => Date
}

const CAPTURED_FORMS = new Set(['8-K', '8-K/A', '10-K', '10-K/A', '10-Q', '10-Q/A'])

const keepRaw = async (
  deps: CaptureDeps,
  input: {
    bytes: Uint8Array
    provider: string
    kind: string
    contentType: string
    metadata: Record<string, unknown>
  }
) => {
  if (!deps.rawStore) return
  const stored = await deps.rawStore.put(input.bytes)
  await deps.ledger.recordRawArtifact({
    sha256: stored.sha256,
    provider: input.provider,
    kind: input.kind,
    contentType: input.contentType,
    sizeBytes: stored.sizeBytes,
    storageUri: stored.storageUri,
    retrievedAt: deps.now(),
    metadata: input.metadata,
  })
}

/** The filing as EDGAR describes it, without the fetch time: identical across fetches. */
export const filingContent = (filing: FilingRecord) =>
  canonicalJson({
    source: filing.source,
    cik: filing.cik,
    accessionNumber: filing.accessionNumber,
    form: filing.form,
    filingDate: filing.filingDate,
    reportDate: filing.reportDate,
    primaryDocument: filing.primaryDocument,
    items: filing.items,
    isXbrl: filing.isXbrl,
    availableAt: filing.availableAt,
  })

export const filingUrl = (filing: FilingRecord) =>
  filing.primaryDocument
    ? `https://www.sec.gov/Archives/edgar/data/${Number(filing.cik)}/${filing.accessionNumber.replaceAll('-', '')}/${filing.primaryDocument}`
    : null

/** Recent current and periodic reports of the watchlist, one episode per filing. */
export const captureSecFilings = async (
  deps: CaptureDeps & {
    http: HttpClient
    userAgent: string
    watchlist: ReadonlyArray<{ cik: string; name: string }>
    lookbackDays: number
  }
) => {
  const since = new Date(deps.now().getTime() - deps.lookbackDays * 86_400_000)
    .toISOString()
    .slice(0, 10)
  const filings: CapturedFiling[] = []
  const failures: Array<{ cik: string; code: string }> = []
  for (const registrant of deps.watchlist) {
    let fetched: Awaited<ReturnType<typeof fetchSecFilings>>
    try {
      fetched = await fetchSecFilings(deps.http, { cik: registrant.cik, userAgent: deps.userAgent })
    } catch (error) {
      // One registrant failing never blocks the others.
      failures.push({
        cik: registrant.cik,
        code: error instanceof MarketDataError ? error.code : 'FETCH_FAILED',
      })
      continue
    }
    for (const payload of fetched.payloads) {
      await keepRaw(deps, {
        bytes: payload.body,
        provider: 'sec_edgar',
        kind: 'sec.submissions',
        contentType: payload.contentType ?? 'application/json',
        metadata: { cik: fetched.entity.cik, label: payload.label },
      })
    }
    // The registrant and the tickers EDGAR lists for it today (insert-only, dated by source).
    const entityId = `cik:${fetched.entity.cik}`
    await deps.knowledge.upsertEntities([
      {
        id: entityId,
        type: 'LegalEntity',
        name: fetched.entity.name,
        source: 'sec_edgar:submissions',
      },
    ])
    await deps.knowledge.addAliases([
      { entityId, scheme: 'CIK', value: fetched.entity.cik, source: 'sec_edgar:submissions' },
      ...fetched.entity.tickers.map(ticker => ({
        entityId,
        scheme: 'TICKER',
        value: ticker,
        source: 'sec_edgar:submissions',
      })),
    ])
    for (const filing of fetched.records) {
      if (!CAPTURED_FORMS.has(filing.form) || filing.filingDate < since) continue
      const content = filingContent(filing)
      const sha256 = sha256Hex(content)
      await keepRaw(deps, {
        bytes: new TextEncoder().encode(content),
        provider: 'sec_edgar',
        kind: 'sec.filing_record',
        contentType: 'application/json',
        metadata: { cik: filing.cik, accessionNumber: filing.accessionNumber },
      })
      const capture: EpisodeCapture = {
        sourceKind: 'document',
        sourceRef: `sec:${filing.cik}:${filing.accessionNumber}`,
        title: `${filing.form} ${fetched.entity.name} ${filing.filingDate}`,
        url: filingUrl(filing),
        publishedAt: new Date(filing.availableAt),
        availableAt: new Date(filing.availableAt),
        firstSeenAt: deps.now(),
        rawArtifactSha256: sha256,
        independenceGroup: `sec:${filing.cik}`,
        reliability: { source: 'SEC EDGAR', grade: 'primary' },
        independence: primaryFingerprint(`sec:${filing.cik}`, { secFiling: true }),
        partition: 'world',
      }
      const episode = await deps.knowledge.captureEpisode(capture)
      filings.push({
        episodeId: episode.id,
        created: episode.created,
        sha256,
        registrantName: fetched.entity.name,
        filing,
      })
    }
  }
  return { filings, failures }
}

type NewsRow = {
  url: string
  canonicalUrl: string | null
  sourceName: string
  sourceDomain: string | null
  title: string
  summary: string | null
  contentSnippet: string | null
}

/** Independence fingerprint of a stored news item (its body: summary and snippet). */
export const newsFingerprintOf = (row: NewsRow) =>
  newsFingerprint({
    url: row.url,
    canonicalUrl: row.canonicalUrl,
    sourceDomain: row.sourceDomain,
    sourceName: row.sourceName,
    title: row.title,
    body: [row.summary, row.contentSnippet].filter(Boolean).join('\n\n'),
  })

/**
 * Independence group of a news item: the origin of its copy (the canonical page's publisher, the
 * wire of its dateline, the original source it names), not the domain that carries it. An item
 * whose origin cannot be resolved (an aggregator naming none) gets a group of its own and is
 * never counted as corroboration.
 */
export const newsIndependenceGroup = (
  row: Pick<NewsRow, 'sourceDomain' | 'sourceName'>,
  fingerprint: Pick<SourceFingerprint, 'origin'>
) =>
  fingerprint.origin === null
    ? `news:unresolved:${(row.sourceDomain ?? row.sourceName).trim().toLowerCase()}`
    : `news:${fingerprint.origin}`

/** Stored news items ingested since the lookback, one research episode per content version. */
export const captureNewsEpisodes = async (
  deps: CaptureDeps & { db: LedgerDb; lookbackHours: number; limit: number }
) => {
  const since = new Date(deps.now().getTime() - deps.lookbackHours * 3_600_000)
  const rows = await deps.db
    .select({
      provider: newsArticle.provider,
      providerArticleId: newsArticle.providerArticleId,
      title: newsArticle.title,
      summary: newsArticle.summary,
      contentSnippet: newsArticle.contentSnippet,
      url: newsArticle.url,
      canonicalUrl: newsArticle.canonicalUrl,
      sourceName: newsArticle.sourceName,
      sourceDomain: newsArticle.sourceDomain,
      publishedAt: newsArticle.publishedAt,
      firstSeenAt: newsArticle.firstSeenAt,
    })
    .from(newsArticle)
    .where(gte(newsArticle.ingestedAt, since))
    .orderBy(asc(newsArticle.id))
    .limit(deps.limit)
  const captured: CapturedNews[] = []
  for (const row of rows) {
    const content = canonicalJson({
      provider: row.provider,
      providerArticleId: row.providerArticleId,
      url: row.canonicalUrl ?? row.url,
      title: row.title,
      summary: row.summary,
      contentSnippet: row.contentSnippet,
      publishedAt: row.publishedAt,
      sourceName: row.sourceName,
      sourceDomain: row.sourceDomain,
    })
    const sha256 = sha256Hex(content)
    await keepRaw(deps, {
      bytes: new TextEncoder().encode(content),
      provider: row.provider,
      kind: 'news.article',
      contentType: 'application/json',
      metadata: { providerArticleId: row.providerArticleId },
    })
    // A provider time later than our first sighting cannot be trusted: never claim it was public earlier.
    const availableAt = row.publishedAt <= row.firstSeenAt ? row.publishedAt : row.firstSeenAt
    const fingerprint = newsFingerprintOf(row)
    const episode = await deps.knowledge.captureEpisode({
      sourceKind: 'news',
      sourceRef: `news:${row.provider}:${row.providerArticleId}`,
      title: row.title.slice(0, 500),
      url: row.canonicalUrl ?? row.url,
      publishedAt: row.publishedAt,
      availableAt,
      firstSeenAt: row.firstSeenAt,
      rawArtifactSha256: sha256,
      independenceGroup: newsIndependenceGroup(row, fingerprint),
      reliability: { source: row.sourceName },
      independence: fingerprint,
      partition: 'research',
    })
    captured.push({
      episodeId: episode.id,
      created: episode.created,
      sha256,
      text: [row.title, row.summary, row.contentSnippet].filter(Boolean).join('\n\n'),
    })
  }
  return { news: captured }
}
