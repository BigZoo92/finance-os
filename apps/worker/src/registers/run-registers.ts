import { createDecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository, type LedgerDb } from '@finance-os/db/ledger'
import { stateChangeEvent } from '@finance-os/db/schema'
import {
  assessRegulatoryStatus,
  detectRegulatoryStateChanges,
  parseAmfCryptoRegisters,
  parseEsmaCaspRegister,
  parseEsmaEmtRegister,
  RegisterParseError,
  type ParsedRegister,
  type PreviousRegulatoryStatus,
  type RegisterContent,
  type RegisterName,
  type TokenEmtStatus,
  type VenueAuthorization,
} from '@finance-os/finance-engine/regulatory'
import {
  runProviderOperation,
  type ProviderOperationPolicy,
} from '@finance-os/provider-runtime/policy'
import { desc, inArray } from 'drizzle-orm'
import type { FetchImpl } from '../scheduler-types'
import type { RawArtifactStore } from './raw-store'

/**
 * Daily register refresh (05 §10.8, 04 §13): downloads the ESMA and AMF
 * crypto-asset registers, keeps the raw files, records one snapshot per
 * register (or a failed check), then runs the SQL-first state-change
 * detector and records its changes. Every network or parsing failure is
 * fail-soft: it becomes a failed check, and freshness lapses into
 * REGISTER_STALE after the 7-day TTL instead of breaking the worker.
 */

export type RegisterSourceId = 'esma_casps' | 'esma_emt' | 'amf_crypto'

export type RegisterSource = {
  id: RegisterSourceId
  provider: 'esma' | 'amf'
  url: string
  registers: readonly RegisterName[]
  parse: (text: string) => { registers: ParsedRegister[]; publishedOn: string | null }
}

/** Official download URLs, verified on 2026-10-10. */
export const REGISTER_SOURCES: readonly RegisterSource[] = [
  {
    id: 'esma_casps',
    provider: 'esma',
    url: 'https://www.esma.europa.eu/sites/default/files/2024-12/CASPS.csv',
    registers: ['esma_casp_interim'],
    parse: text => ({ registers: [parseEsmaCaspRegister(text)], publishedOn: null }),
  },
  {
    id: 'esma_emt',
    provider: 'esma',
    url: 'https://www.esma.europa.eu/sites/default/files/2024-12/EMTWP.csv',
    registers: ['esma_emt'],
    parse: text => ({ registers: [parseEsmaEmtRegister(text)], publishedOn: null }),
  },
  {
    id: 'amf_crypto',
    provider: 'amf',
    // Stable data.gouv.fr link to the AMF daily export; it redirects to the dated file.
    url: 'https://www.data.gouv.fr/api/1/datasets/r/e03f8899-2499-4826-aaae-6842f520bdac',
    registers: ['amf_casp_whitelist', 'amf_psan_struck_off'],
    parse: text => {
      const parsed = parseAmfCryptoRegisters(text)
      return { registers: [parsed.whitelist, parsed.struckOff], publishedOn: parsed.publishedOn }
    },
  },
]

const TRACKED_REGISTERS: readonly RegisterName[] = [
  'esma_casp_interim',
  'esma_emt',
  'amf_casp_whitelist',
  'amf_psan_struck_off',
]

export const REGISTER_DOWNLOAD_POLICY: ProviderOperationPolicy = {
  timeoutMs: 30_000,
  retry: { maxAttempts: 3, baseDelayMs: 2_000, maxDelayMs: 15_000 },
}

const MAX_REGISTER_BYTES = 20 * 1024 * 1024
/** A register shrinking below this share of its last snapshot is a broken publication. */
const MIN_KEPT_SHARE = 0.5
const USER_AGENT = 'finance-os-worker/1.0 (regulatory registers)'

export type RegistersLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

class RegisterHttpError extends Error {
  readonly status: number
  /** Read by the provider policy's default classifier. */
  readonly retryable: boolean

  constructor(status: number) {
    super(`register download returned HTTP ${status}`)
    this.name = 'RegisterHttpError'
    this.status = status
    this.retryable = status === 429 || status >= 500
  }
}

const toSafeErrorMessage = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 300)

const parseHttpDate = (value: string | null) => {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

export type RegisterDownload =
  | {
      ok: true
      body: Uint8Array
      contentType: string
      lastModified: Date | null
      attempts: number
    }
  | { ok: false; errorCode: string; attempts: number }

/** One download under the provider operation policy: per-attempt timeout, bounded retries. */
export const downloadRegister = async (
  source: RegisterSource,
  options: { fetchImpl: FetchImpl; signal?: AbortSignal; policy?: ProviderOperationPolicy }
): Promise<RegisterDownload> => {
  const outcome = await runProviderOperation({
    provider: source.provider,
    operation: `register.${source.id}`,
    policy: options.policy ?? REGISTER_DOWNLOAD_POLICY,
    ...(options.signal ? { signal: options.signal } : {}),
    run: async signal => {
      const response = await options.fetchImpl(source.url, {
        signal,
        redirect: 'follow',
        headers: { accept: 'text/csv, */*;q=0.5', 'user-agent': USER_AGENT },
      })
      if (!response.ok) throw new RegisterHttpError(response.status)
      return {
        body: new Uint8Array(await response.arrayBuffer()),
        contentType: response.headers.get('content-type') ?? 'text/csv',
        lastModified: parseHttpDate(response.headers.get('last-modified')),
      }
    },
  })
  if (!outcome.ok) {
    const { error } = outcome
    const errorCode =
      error.kind !== 'failed'
        ? error.kind
        : error.status !== undefined
          ? `http_${error.status}`
          : error.cause instanceof TypeError
            ? 'network'
            : 'download_failed'
    return { ok: false, errorCode, attempts: outcome.attempts }
  }
  if (outcome.value.body.byteLength > MAX_REGISTER_BYTES) {
    return { ok: false, errorCode: 'too_large', attempts: outcome.attempts }
  }
  return { ok: true, ...outcome.value, attempts: outcome.attempts }
}

export type RegisterSourceOutcome =
  | {
      source: RegisterSourceId
      status: 'recorded'
      snapshots: Array<{
        register: RegisterName
        snapshotId: number
        created: boolean
        entries: number
        warnings: number
      }>
    }
  | { source: RegisterSourceId; status: 'failed'; errorCode: string }

export type RegisterRunSummary = {
  requestId: string
  sources: RegisterSourceOutcome[]
  changes: { detected: number; recorded: number }
}

export type RegisterRunDeps = {
  db: LedgerDb
  rawStore: RawArtifactStore | null
  log: RegistersLogger
  requestId: string
  fetchImpl?: FetchImpl
  /** Business clock: retrieval, check and detection times. */
  now?: () => Date
  signal?: AbortSignal
  sources?: readonly RegisterSource[]
  policy?: ProviderOperationPolicy
}

const VENUE_AUTHORIZATIONS: ReadonlySet<unknown> = new Set<VenueAuthorization>([
  'authorized',
  'struck_off',
  'not_listed',
  'unknown',
])
const TOKEN_STATUSES: ReadonlySet<unknown> = new Set<TokenEmtStatus>([
  'authorized_emt',
  'not_authorized',
  'unknown',
])

/** The last recorded status of every venue and token, from `state_change_event`. */
const loadPreviousStatus = async (db: LedgerDb): Promise<PreviousRegulatoryStatus> => {
  const rows = await db
    .selectDistinctOn([stateChangeEvent.kind, stateChangeEvent.subjectId], {
      kind: stateChangeEvent.kind,
      subjectId: stateChangeEvent.subjectId,
      after: stateChangeEvent.after,
    })
    .from(stateChangeEvent)
    .where(
      inArray(stateChangeEvent.kind, ['VENUE_AUTHORIZATION_CHANGED', 'STABLECOIN_STATUS_CHANGED'])
    )
    .orderBy(
      stateChangeEvent.kind,
      stateChangeEvent.subjectId,
      desc(stateChangeEvent.detectedAt),
      desc(stateChangeEvent.id)
    )
  const venues: Array<{ id: string; authorization: VenueAuthorization }> = []
  const tokens: Array<{ symbol: string; status: TokenEmtStatus }> = []
  for (const row of rows) {
    const { authorization, status } = row.after
    if (row.kind === 'VENUE_AUTHORIZATION_CHANGED' && VENUE_AUTHORIZATIONS.has(authorization)) {
      venues.push({ id: row.subjectId, authorization: authorization as VenueAuthorization })
    } else if (row.kind === 'STABLECOIN_STATUS_CHANGED' && TOKEN_STATUSES.has(status)) {
      tokens.push({ symbol: row.subjectId, status: status as TokenEmtStatus })
    }
  }
  return { venues, tokens }
}

/** Open accounts, their held lines, and the stablecoins among them. */
const loadLedger = async (db: LedgerDb, asOf: Date, knownAt: Date) => {
  const ledger = createLedgerRepository(db)
  const [accounts, snapshots] = await Promise.all([
    ledger.listAccounts(),
    ledger.holdingsAsOf({ asOf, knownAt }),
  ])
  const open = accounts.filter(account => account.closedAt === null)
  const openIds = new Set(open.map(account => account.id))
  const holdings = snapshots
    .filter(snapshot => openIds.has(snapshot.accountId))
    .flatMap(snapshot =>
      snapshot.lines
        .filter(line => Number(line.quantity) !== 0)
        .map(line => ({ accountId: snapshot.accountId, instrumentId: line.instrumentId }))
    )
  const instruments = await ledger.getInstruments(
    holdings.map(line => line.instrumentId).filter(id => id.startsWith('crypto:'))
  )
  return {
    accounts: open.map(account => ({
      id: account.id,
      venueId: account.venueId,
      wrapper: account.wrapper,
    })),
    holdings,
    stablecoins: instruments
      .filter(instrument => instrument.kind === 'stablecoin')
      .map(instrument => instrument.id.slice('crypto:'.length)),
  }
}

export const runRegisterRefresh = async (deps: RegisterRunDeps): Promise<RegisterRunSummary> => {
  const now = deps.now ?? (() => new Date())
  const fetchImpl = deps.fetchImpl ?? fetch
  const decision = createDecisionRepository(deps.db)
  const ledger = createLedgerRepository(deps.db)
  const { log, requestId } = deps

  const recordSource = async (source: RegisterSource): Promise<RegisterSourceOutcome> => {
    const retrievedAt = now()
    const fail = async (errorCode: string): Promise<RegisterSourceOutcome> => {
      // A shutdown is not a register failure: nothing is recorded.
      if (!deps.signal?.aborted) {
        await Promise.all(
          source.registers.map(register =>
            decision.recordRegisterCheckFailure({ register, checkedAt: retrievedAt, errorCode })
          )
        )
        log({
          level: 'warn',
          msg: 'regulatory register check failed',
          requestId,
          source: source.id,
          errorCode,
        })
      }
      return { source: source.id, status: 'failed', errorCode }
    }

    const download = await downloadRegister(source, {
      fetchImpl,
      ...(deps.signal ? { signal: deps.signal } : {}),
      ...(deps.policy ? { policy: deps.policy } : {}),
    })
    if (!download.ok) return fail(download.errorCode)

    // Raw first: the exact bytes stay re-parsable even when parsing fails.
    let rawArtifactSha256: string | null = null
    if (deps.rawStore) {
      try {
        const stored = await deps.rawStore.put(download.body)
        await ledger.recordRawArtifact({
          sha256: stored.sha256,
          provider: source.provider,
          kind: `register.${source.id}`,
          contentType: download.contentType,
          sizeBytes: stored.sizeBytes,
          storageUri: stored.storageUri,
          retrievedAt,
          metadata: { url: source.url, registers: [...source.registers] },
        })
        rawArtifactSha256 = stored.sha256
      } catch (error) {
        log({
          level: 'warn',
          msg: 'regulatory register raw artifact not stored',
          requestId,
          source: source.id,
          errMessage: toSafeErrorMessage(error),
        })
      }
    }

    let parsed: ReturnType<RegisterSource['parse']>
    try {
      parsed = source.parse(new TextDecoder('utf-8').decode(download.body))
    } catch (error) {
      return fail(error instanceof RegisterParseError ? `parse_${error.code}` : 'parse_failed')
    }
    for (const register of parsed.registers) {
      const previous = await decision.registerAsOf({
        register: register.register,
        knownAt: new Date(),
      })
      if (previous && register.entries.length < previous.entries.length * MIN_KEPT_SHARE) {
        return fail('suspicious_shrink')
      }
    }

    const published = parsed.publishedOn ? new Date(`${parsed.publishedOn}T00:00:00Z`) : null
    const availableCandidate = published ?? download.lastModified ?? retrievedAt
    const availableAt = availableCandidate < retrievedAt ? availableCandidate : retrievedAt
    const snapshots: Extract<RegisterSourceOutcome, { status: 'recorded' }>['snapshots'] = []
    for (const register of parsed.registers) {
      const snapshot = await decision.recordRegisterSnapshot({
        register: register.register,
        sourceUrl: source.url,
        retrievedAt,
        availableAt,
        entries: register.entries,
        parseErrors: register.warnings,
        rawArtifactSha256,
      })
      snapshots.push({
        register: register.register,
        snapshotId: snapshot.snapshotId,
        created: snapshot.created,
        entries: register.entries.length,
        warnings: register.warnings.length,
      })
    }
    log({
      level: 'info',
      msg: 'regulatory register recorded',
      requestId,
      source: source.id,
      attempts: download.attempts,
      snapshots,
    })
    return { source: source.id, status: 'recorded', snapshots }
  }

  const sources = await Promise.all((deps.sources ?? REGISTER_SOURCES).map(recordSource))

  // Detection always runs, so failing downloads surface as REGISTER_STALE.
  // Reads use the wall clock as knowledge watermark: everything recorded so far.
  const at = now()
  const knownAt = new Date()
  const [venues, contents, ledgerState, previous, rules] = await Promise.all([
    decision.listVenues(),
    Promise.all(
      TRACKED_REGISTERS.map(async (register): Promise<RegisterContent[]> => {
        const content = await decision.registerAsOf({ register, knownAt })
        return content ? [{ register, ...content }] : []
      })
    ),
    loadLedger(deps.db, at, knownAt),
    loadPreviousStatus(deps.db),
    decision.rulesInForce({ date: at.toISOString().slice(0, 10), knownAt }),
  ])
  const changes = detectRegulatoryStateChanges({
    now: at,
    previous,
    current: assessRegulatoryStatus({
      now: at,
      venues,
      registers: contents.flat(),
      stablecoins: ledgerState.stablecoins,
    }),
    rules,
    accounts: ledgerState.accounts,
    holdings: ledgerState.holdings,
  })

  let recorded = 0
  for (const change of changes) {
    const { created } = await decision.recordStateChange({ ...change, detector: 'sql' })
    if (!created) continue
    recorded += 1
    log({
      level: 'info',
      msg: 'regulatory state change recorded',
      requestId,
      kind: change.kind,
      subjectId: change.subjectId,
      dedupeKey: change.dedupeKey,
    })
  }
  log({
    level: 'info',
    msg: 'regulatory registers run finished',
    requestId,
    sourcesFailed: sources.filter(source => source.status === 'failed').length,
    changesDetected: changes.length,
    changesRecorded: recorded,
  })
  return { requestId, sources, changes: { detected: changes.length, recorded } }
}
