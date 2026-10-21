import { sql } from 'drizzle-orm'
import {
  canonicalJson,
  normalizeDecimal,
  normalizeOptionalDecimal,
  sha256Hex,
} from '../ledger/canonical'
import type { LedgerDb } from '../ledger/repository'
import type {
  MarketAssetClassCode,
  MarketCalendarCode,
  MarketInstrumentKindCode,
} from '../schema/market-data'

/**
 * Writes and reads of the market data plane. Writes are set-based (one
 * statement per batch through `jsonb_to_recordset`) because a backfill holds
 * millions of bars; each batch is idempotent: an identical re-delivery is a
 * no-op, a changed bar becomes the next version, a revised observation is a
 * new row. Reads return every version and vintage: the point-in-time panel
 * of the finance engine decides what was known at a cutoff.
 *
 * Row shapes mirror `@finance-os/finance-engine` `market/types.ts` (the db
 * package does not depend on the engine; the shapes are structurally equal).
 */

const BATCH_SIZE = 5000

export type MarketInstrumentInput = {
  id: string
  name: string
  marketKind: MarketInstrumentKindCode
  /** Ledger instrument kind for a new `ledger_instrument` row. */
  ledgerKind:
    | 'equity'
    | 'etf'
    | 'fund'
    | 'bond'
    | 'crypto'
    | 'stablecoin'
    | 'cash'
    | 'euro_fund'
    | 'other'
  assetClass: string
  currency: string
  isin: string | null
  calendar: MarketCalendarCode
  distribution: 'accumulating' | 'distributing' | 'none' | 'unknown'
  isBroadIndex: boolean
  peaEligible: boolean | null
  tradable: boolean
  listedFrom: string | null
  providerSymbols: Record<string, string>
}

export type MarketBarInput = {
  instrumentId: string
  session: string
  open: number | null
  high: number | null
  low: number | null
  close: number
  volume: number | null
  currency: string
  priceBasis: 'raw' | 'split_adjusted'
  source: string
  availableAt: string
  rawArtifactSha256?: string | null
  ingestRunId?: number | null
}

export type MarketCorporateEventInput =
  | {
      kind: 'DIVIDEND'
      instrumentId: string
      exDate: string
      amount: number
      currency: string
      source: string
      availableAt: string
    }
  | {
      kind: 'SPLIT'
      instrumentId: string
      exDate: string
      ratio: number
      source: string
      availableAt: string
    }
  | {
      kind: 'DELISTING'
      instrumentId: string
      exDate: string
      amount: number | null
      currency: string | null
      source: string
      availableAt: string
    }

export type MarketFxInput = {
  base: string
  quote: string
  date: string
  rate: number
  source: string
  availableAt: string
}

export type MarketSeriesInput = {
  id: string
  name: string
  unit: string
  frequency: 'daily' | 'weekly' | 'monthly' | 'quarterly'
  source: string
  sourceRef: string
  publicationRule: Record<string, unknown>
}

export type MarketSeriesObservationInput = {
  seriesId: string
  period: string
  value: number
  vintageQuality: 'true_vintage' | 'assumed_lag' | 'first_seen'
  source: string
  availableAt: string
  rawArtifactSha256?: string | null
  ingestRunId?: number | null
}

export type MarketCompositionInput = {
  fundInstrumentId: string
  asOf: string
  holdings: Array<{ entityId: string; weight: number; name?: string }>
  source: string
  availableAt: string
  rawArtifactSha256?: string | null
}

export type MarketWriteResult = { received: number; inserted: number }

export type MarketStoreRows = {
  instruments: Array<{
    id: string
    name: string
    kind: MarketInstrumentKindCode
    assetClass: MarketAssetClassCode
    currency: string
    calendar: MarketCalendarCode
    distribution: 'accumulating' | 'distributing' | 'none' | 'unknown'
    isBroadIndex: boolean
    peaEligible: boolean | null
    listedFrom: string | null
    tradable: boolean
  }>
  bars: Array<{
    instrumentId: string
    session: string
    open: number | null
    high: number | null
    low: number | null
    close: number
    volume: number | null
    currency: string
    priceBasis: 'raw' | 'split_adjusted'
    availableAt: string
    recordedAt: string
    source: string
    version: number
  }>
  events: Array<
    | {
        kind: 'DIVIDEND'
        instrumentId: string
        exDate: string
        amount: number
        availableAt: string
        recordedAt: string
        source: string
      }
    | {
        kind: 'SPLIT'
        instrumentId: string
        exDate: string
        ratio: number
        availableAt: string
        recordedAt: string
        source: string
      }
    | {
        kind: 'DELISTING'
        instrumentId: string
        exDate: string
        amount: number | null
        availableAt: string
        recordedAt: string
        source: string
      }
  >
  fx: Array<{
    base: string
    quote: string
    date: string
    rate: number
    availableAt: string
    recordedAt: string
    source: string
  }>
  series: Array<{
    seriesId: string
    period: string
    value: number
    availableAt: string
    recordedAt: string
    source: string
    vintageQuality: 'true_vintage' | 'assumed_lag' | 'first_seen'
  }>
  compositions: Array<{
    fundId: string
    asOf: string
    holdings: Array<{ entityId: string; weight: number }>
    availableAt: string
    recordedAt: string
    source: string
  }>
}

export type LoadMarketStoreInput = {
  instrumentIds?: readonly string[]
  seriesIds?: readonly string[]
  fxPairs?: ReadonlyArray<{ base: string; quote: string }>
  /** Only rows stored up to this instant (replay of what Finance-OS knew; the panel still filters). */
  recordedUpTo?: Date
}

const chunks = <T>(rows: readonly T[]) => {
  const result: T[][] = []
  for (let index = 0; index < rows.length; index += BATCH_SIZE) {
    result.push(rows.slice(index, index + BATCH_SIZE))
  }
  return result
}

const iso = (value: unknown) => new Date(value as string | Date).toISOString()
const day = (value: unknown) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)
const num = (value: unknown) => (value === null || value === undefined ? null : Number(value))

export const barContentHash = (bar: MarketBarInput) =>
  sha256Hex(
    canonicalJson({
      instrumentId: bar.instrumentId,
      session: bar.session,
      open: normalizeOptionalDecimal(bar.open),
      high: normalizeOptionalDecimal(bar.high),
      low: normalizeOptionalDecimal(bar.low),
      close: normalizeDecimal(bar.close),
      volume: normalizeOptionalDecimal(bar.volume),
      currency: bar.currency.toUpperCase(),
      priceBasis: bar.priceBasis,
      source: bar.source,
    })
  )

const observationContentHash = (row: MarketSeriesObservationInput) =>
  sha256Hex(
    canonicalJson({
      seriesId: row.seriesId,
      period: row.period,
      value: normalizeDecimal(row.value),
      vintageQuality: row.vintageQuality,
      source: row.source,
    })
  )

export const createMarketDataRepository = (db: LedgerDb) => {
  const execute = async <T>(query: ReturnType<typeof sql>) =>
    (await db.execute(query)) as unknown as T[]

  /** Ledger instrument (inserted once) and its market profile (refreshed). */
  const upsertInstruments = async (inputs: readonly MarketInstrumentInput[]) => {
    for (const batch of chunks(inputs)) {
      const payload = JSON.stringify(
        batch.map(row => ({
          id: row.id,
          kind: row.ledgerKind,
          name: row.name,
          currency: row.currency.toUpperCase(),
          isin: row.isin,
          pea_eligible: row.peaEligible,
          market_kind: row.marketKind,
          asset_class: row.assetClass,
          calendar: row.calendar,
          distribution: row.distribution,
          is_broad_index: row.isBroadIndex,
          tradable: row.tradable,
          listed_from: row.listedFrom,
          provider_symbols: row.providerSymbols,
        }))
      )
      await db.execute(sql`
        insert into ledger_instrument (id, kind, name, currency, isin, pea_eligible, pea_eligibility_source)
        select t.id, t.kind, t.name, t.currency, t.isin, t.pea_eligible,
               case when t.pea_eligible is null then null else 'market_universe' end
        from jsonb_to_recordset(${payload}::jsonb)
          as t(id text, kind text, name text, currency text, isin text, pea_eligible boolean)
        on conflict (id) do nothing
      `)
      await db.execute(sql`
        insert into market_instrument_profile
          (instrument_id, market_kind, asset_class, calendar, distribution, is_broad_index, tradable, listed_from, provider_symbols)
        select t.id, t.market_kind, t.asset_class, t.calendar, t.distribution, t.is_broad_index, t.tradable, t.listed_from, t.provider_symbols
        from jsonb_to_recordset(${payload}::jsonb)
          as t(id text, market_kind text, asset_class text, calendar text, distribution text,
               is_broad_index boolean, tradable boolean, listed_from date, provider_symbols jsonb)
        on conflict (instrument_id) do update set
          market_kind = excluded.market_kind,
          asset_class = excluded.asset_class,
          calendar = excluded.calendar,
          distribution = excluded.distribution,
          is_broad_index = excluded.is_broad_index,
          tradable = excluded.tradable,
          listed_from = excluded.listed_from,
          provider_symbols = excluded.provider_symbols,
          updated_at = now()
      `)
    }
  }

  /** Bars: unchanged re-deliveries skipped, changed bars appended as the next version. */
  const recordBars = async (inputs: readonly MarketBarInput[]): Promise<MarketWriteResult> => {
    let inserted = 0
    for (const batch of chunks(inputs)) {
      const payload = JSON.stringify(
        batch.map(bar => ({
          instrument_id: bar.instrumentId,
          session: bar.session,
          open: normalizeOptionalDecimal(bar.open),
          high: normalizeOptionalDecimal(bar.high),
          low: normalizeOptionalDecimal(bar.low),
          close: normalizeDecimal(bar.close),
          volume: normalizeOptionalDecimal(bar.volume),
          currency: bar.currency.toUpperCase(),
          price_basis: bar.priceBasis,
          source: bar.source,
          content_hash: barContentHash(bar),
          available_at: iso(bar.availableAt),
          raw_artifact_sha256: bar.rawArtifactSha256 ?? null,
          ingest_run_id: bar.ingestRunId ?? null,
        }))
      )
      const rows = await execute<{ count: string }>(sql`
        with incoming as (
          select distinct on (t.instrument_id, t.session, t.source) t.*
          from jsonb_to_recordset(${payload}::jsonb)
            as t(instrument_id text, session date, open numeric, high numeric, low numeric, close numeric,
                 volume numeric, currency text, price_basis text, source text, content_hash text,
                 available_at timestamptz, raw_artifact_sha256 text, ingest_run_id integer)
          order by t.instrument_id, t.session, t.source
        ),
        latest as (
          select distinct on (b.instrument_id, b.session, b.source)
                 b.instrument_id, b.session, b.source, b.version, b.content_hash
          from market_bar_daily b
          join incoming i on i.instrument_id = b.instrument_id and i.session = b.session and i.source = b.source
          order by b.instrument_id, b.session, b.source, b.version desc
        ),
        written as (
          insert into market_bar_daily
            (instrument_id, session, open, high, low, close, volume, currency, price_basis, source, version,
             content_hash, available_at, raw_artifact_sha256, ingest_run_id)
          select i.instrument_id, i.session, i.open, i.high, i.low, i.close, i.volume, i.currency, i.price_basis,
                 i.source, coalesce(l.version, 0) + 1, i.content_hash, i.available_at, i.raw_artifact_sha256,
                 i.ingest_run_id
          from incoming i
          left join latest l on l.instrument_id = i.instrument_id and l.session = i.session and l.source = i.source
          where l.content_hash is distinct from i.content_hash
          on conflict do nothing
          returning 1
        )
        select count(*)::text as count from written
      `)
      inserted += Number(rows[0]?.count ?? 0)
    }
    return { received: inputs.length, inserted }
  }

  /** Corporate events into `ledger_corporate_action`; a corrected event is a new row (new content). */
  const recordCorporateEvents = async (
    inputs: readonly MarketCorporateEventInput[]
  ): Promise<MarketWriteResult> => {
    let inserted = 0
    for (const batch of chunks(inputs)) {
      const payload = JSON.stringify(
        batch.map(event => {
          const material = {
            kind: event.kind,
            instrumentId: event.instrumentId,
            exDate: event.exDate,
            ratio: event.kind === 'SPLIT' ? normalizeDecimal(event.ratio) : null,
            amount: event.kind === 'SPLIT' ? null : normalizeOptionalDecimal(event.amount),
            source: event.source,
          }
          return {
            instrument_id: event.instrumentId,
            kind: event.kind === 'DIVIDEND' ? 'CASH_DIVIDEND' : event.kind,
            ex_date: event.exDate,
            ratio: material.ratio,
            cash_amount: material.amount,
            currency: event.kind === 'SPLIT' ? null : event.currency,
            source: event.source,
            source_key: `${event.source}:${event.kind}:${event.instrumentId}:${event.exDate}:${sha256Hex(canonicalJson(material)).slice(0, 16)}`,
            available_at: iso(event.availableAt),
          }
        })
      )
      const rows = await execute<{ count: string }>(sql`
        with written as (
          insert into ledger_corporate_action
            (instrument_id, kind, ex_date, ratio, cash_amount, currency, source, source_key, available_at)
          select t.instrument_id, t.kind, t.ex_date, t.ratio, t.cash_amount, t.currency, t.source, t.source_key, t.available_at
          from jsonb_to_recordset(${payload}::jsonb)
            as t(instrument_id text, kind text, ex_date date, ratio numeric, cash_amount numeric, currency text,
                 source text, source_key text, available_at timestamptz)
          on conflict (source_key) do nothing
          returning 1
        )
        select count(*)::text as count from written
      `)
      inserted += Number(rows[0]?.count ?? 0)
    }
    return { received: inputs.length, inserted }
  }

  /** FX into `ledger_fx_rate` with the same versioning as bars. */
  const recordFx = async (inputs: readonly MarketFxInput[]): Promise<MarketWriteResult> => {
    let inserted = 0
    for (const batch of chunks(inputs)) {
      const payload = JSON.stringify(
        batch.map(row => ({
          base: row.base.toUpperCase(),
          quote: row.quote.toUpperCase(),
          rate_date: row.date,
          rate: normalizeDecimal(row.rate),
          source: row.source,
          available_at: iso(row.availableAt),
        }))
      )
      const rows = await execute<{ count: string }>(sql`
        with incoming as (
          select distinct on (t.base, t.quote, t.rate_date, t.source) t.*
          from jsonb_to_recordset(${payload}::jsonb)
            as t(base text, quote text, rate_date date, rate numeric, source text, available_at timestamptz)
          order by t.base, t.quote, t.rate_date, t.source
        ),
        latest as (
          select distinct on (f.base_currency, f.quote_currency, f.rate_date, f.source)
                 f.base_currency, f.quote_currency, f.rate_date, f.source, f.version, f.rate
          from ledger_fx_rate f
          join incoming i on i.base = f.base_currency and i.quote = f.quote_currency
                         and i.rate_date = f.rate_date and i.source = f.source
          order by f.base_currency, f.quote_currency, f.rate_date, f.source, f.version desc
        ),
        written as (
          insert into ledger_fx_rate (base_currency, quote_currency, rate, rate_date, source, version, available_at)
          select i.base, i.quote, i.rate, i.rate_date, i.source, coalesce(l.version, 0) + 1, i.available_at
          from incoming i
          left join latest l on l.base_currency = i.base and l.quote_currency = i.quote
                            and l.rate_date = i.rate_date and l.source = i.source
          where l.rate is distinct from i.rate
          on conflict do nothing
          returning 1
        )
        select count(*)::text as count from written
      `)
      inserted += Number(rows[0]?.count ?? 0)
    }
    return { received: inputs.length, inserted }
  }

  const upsertSeries = async (inputs: readonly MarketSeriesInput[]) => {
    if (inputs.length === 0) return
    const payload = JSON.stringify(
      inputs.map(row => ({
        id: row.id,
        name: row.name,
        unit: row.unit,
        frequency: row.frequency,
        source: row.source,
        source_ref: row.sourceRef,
        publication_rule: row.publicationRule,
      }))
    )
    await db.execute(sql`
      insert into market_series (id, name, unit, frequency, source, source_ref, publication_rule)
      select t.id, t.name, t.unit, t.frequency, t.source, t.source_ref, t.publication_rule
      from jsonb_to_recordset(${payload}::jsonb)
        as t(id text, name text, unit text, frequency text, source text, source_ref text, publication_rule jsonb)
      on conflict (id) do update set
        name = excluded.name, unit = excluded.unit, frequency = excluded.frequency,
        source = excluded.source, source_ref = excluded.source_ref,
        publication_rule = excluded.publication_rule, updated_at = now()
    `)
  }

  /** Observations: an identical value is a no-op, a revised value is a new vintage row. */
  const recordSeriesObservations = async (
    inputs: readonly MarketSeriesObservationInput[]
  ): Promise<MarketWriteResult> => {
    let inserted = 0
    for (const batch of chunks(inputs)) {
      const payload = JSON.stringify(
        batch.map(row => ({
          series_id: row.seriesId,
          period: row.period,
          value: normalizeDecimal(row.value),
          vintage_quality: row.vintageQuality,
          source: row.source,
          content_hash: observationContentHash(row),
          available_at: iso(row.availableAt),
          raw_artifact_sha256: row.rawArtifactSha256 ?? null,
          ingest_run_id: row.ingestRunId ?? null,
        }))
      )
      const rows = await execute<{ count: string }>(sql`
        with written as (
          insert into market_series_observation
            (series_id, period, value, vintage_quality, source, content_hash, available_at, raw_artifact_sha256, ingest_run_id)
          select t.series_id, t.period, t.value, t.vintage_quality, t.source, t.content_hash, t.available_at,
                 t.raw_artifact_sha256, t.ingest_run_id
          from jsonb_to_recordset(${payload}::jsonb)
            as t(series_id text, period date, value numeric, vintage_quality text, source text, content_hash text,
                 available_at timestamptz, raw_artifact_sha256 text, ingest_run_id integer)
          on conflict (series_id, period, source, content_hash) do nothing
          returning 1
        )
        select count(*)::text as count from written
      `)
      inserted += Number(rows[0]?.count ?? 0)
    }
    return { received: inputs.length, inserted }
  }

  const recordCompositions = async (
    inputs: readonly MarketCompositionInput[]
  ): Promise<MarketWriteResult> => {
    let inserted = 0
    for (const row of inputs) {
      const holdings = [...row.holdings].sort((a, b) => (a.entityId < b.entityId ? -1 : 1))
      const hash = sha256Hex(
        canonicalJson({ fund: row.fundInstrumentId, asOf: row.asOf, holdings })
      )
      const rows = await execute<{ id: number }>(sql`
        insert into market_fund_composition
          (fund_instrument_id, as_of, holdings, holding_count, source, content_hash, available_at, raw_artifact_sha256)
        values (${row.fundInstrumentId}, ${row.asOf}::date, ${JSON.stringify(holdings)}::jsonb, ${holdings.length},
                ${row.source}, ${hash}, ${iso(row.availableAt)}::timestamptz, ${row.rawArtifactSha256 ?? null})
        on conflict (fund_instrument_id, as_of, source, content_hash) do nothing
        returning id
      `)
      inserted += rows.length
    }
    return { received: inputs.length, inserted }
  }

  /** Every version and vintage of the requested data (the panel applies the cutoff). */
  const loadMarketStore = async (input: LoadMarketStoreInput = {}): Promise<MarketStoreRows> => {
    const recorded = input.recordedUpTo
      ? sql`${input.recordedUpTo.toISOString()}::timestamptz`
      : null
    const ids = input.instrumentIds ? [...input.instrumentIds] : null
    const instrumentFilter = (column: ReturnType<typeof sql>) =>
      ids === null ? sql`true` : ids.length === 0 ? sql`false` : sql`${column} in ${ids}`
    const recordedFilter = (column: ReturnType<typeof sql>) =>
      recorded === null ? sql`true` : sql`${column} <= ${recorded}`

    const instruments = await execute<Record<string, unknown>>(sql`
      select p.instrument_id, i.name, p.market_kind, p.asset_class, i.currency, p.calendar, p.distribution,
             p.is_broad_index, i.pea_eligible, p.listed_from, p.tradable
      from market_instrument_profile p join ledger_instrument i on i.id = p.instrument_id
      where ${instrumentFilter(sql`p.instrument_id`)}
      order by p.instrument_id
    `)
    const bars = await execute<Record<string, unknown>>(sql`
      select instrument_id, session, open, high, low, close, volume, currency, price_basis, available_at,
             recorded_at, source, version
      from market_bar_daily
      where ${instrumentFilter(sql`instrument_id`)} and ${recordedFilter(sql`recorded_at`)}
      order by instrument_id, session, version
    `)
    const events = await execute<Record<string, unknown>>(sql`
      select instrument_id, kind, ex_date, ratio, cash_amount, available_at, recorded_at, source
      from ledger_corporate_action
      where kind in ('CASH_DIVIDEND', 'SPLIT', 'DELISTING')
        and ${instrumentFilter(sql`instrument_id`)} and ${recordedFilter(sql`recorded_at`)}
      order by instrument_id, ex_date
    `)
    const pairs = input.fxPairs ?? []
    const fx =
      pairs.length === 0
        ? []
        : await execute<Record<string, unknown>>(sql`
            select base_currency, quote_currency, rate_date, rate, available_at, recorded_at, source
            from ledger_fx_rate
            where (${sql.join(
              pairs.map(
                pair =>
                  sql`(base_currency = ${pair.base.toUpperCase()} and quote_currency = ${pair.quote.toUpperCase()})`
              ),
              sql` or `
            )}) and ${recordedFilter(sql`recorded_at`)}
            order by rate_date, version
          `)
    const seriesIds = input.seriesIds ? [...input.seriesIds] : null
    const series =
      seriesIds !== null && seriesIds.length === 0
        ? []
        : await execute<Record<string, unknown>>(sql`
            select series_id, period, value, available_at, recorded_at, source, vintage_quality
            from market_series_observation
            where ${seriesIds === null ? sql`true` : sql`series_id in ${seriesIds}`}
              and ${recordedFilter(sql`recorded_at`)}
            order by series_id, period, available_at
          `)
    const compositions = await execute<Record<string, unknown>>(sql`
      select fund_instrument_id, as_of, holdings, available_at, recorded_at, source
      from market_fund_composition
      where ${instrumentFilter(sql`fund_instrument_id`)} and ${recordedFilter(sql`recorded_at`)}
      order by fund_instrument_id, as_of
    `)

    return {
      instruments: instruments.map(row => ({
        id: String(row.instrument_id),
        name: String(row.name),
        kind: row.market_kind as MarketInstrumentKindCode,
        assetClass: row.asset_class as MarketAssetClassCode,
        currency: String(row.currency),
        calendar: row.calendar as MarketCalendarCode,
        distribution: row.distribution as MarketStoreRows['instruments'][number]['distribution'],
        isBroadIndex: Boolean(row.is_broad_index),
        peaEligible: row.pea_eligible === null ? null : Boolean(row.pea_eligible),
        listedFrom: row.listed_from === null ? null : day(row.listed_from),
        tradable: Boolean(row.tradable),
      })),
      bars: bars.map(row => ({
        instrumentId: String(row.instrument_id),
        session: day(row.session),
        open: num(row.open),
        high: num(row.high),
        low: num(row.low),
        close: Number(row.close),
        volume: num(row.volume),
        currency: String(row.currency),
        priceBasis: row.price_basis as 'raw' | 'split_adjusted',
        availableAt: iso(row.available_at),
        recordedAt: iso(row.recorded_at),
        source: String(row.source),
        version: Number(row.version),
      })),
      events: events.map(row => {
        const base = {
          instrumentId: String(row.instrument_id),
          exDate: day(row.ex_date),
          availableAt: iso(row.available_at),
          recordedAt: iso(row.recorded_at),
          source: String(row.source),
        }
        if (row.kind === 'SPLIT')
          return { kind: 'SPLIT' as const, ...base, ratio: Number(row.ratio) }
        if (row.kind === 'DELISTING') {
          return { kind: 'DELISTING' as const, ...base, amount: num(row.cash_amount) }
        }
        return { kind: 'DIVIDEND' as const, ...base, amount: Number(row.cash_amount) }
      }),
      fx: fx.map(row => ({
        base: String(row.base_currency),
        quote: String(row.quote_currency),
        date: day(row.rate_date),
        rate: Number(row.rate),
        availableAt: iso(row.available_at),
        recordedAt: iso(row.recorded_at),
        source: String(row.source),
      })),
      series: series.map(row => ({
        seriesId: String(row.series_id),
        period: day(row.period),
        value: Number(row.value),
        availableAt: iso(row.available_at),
        recordedAt: iso(row.recorded_at),
        source: String(row.source),
        vintageQuality: row.vintage_quality as MarketStoreRows['series'][number]['vintageQuality'],
      })),
      compositions: compositions.map(row => ({
        fundId: String(row.fund_instrument_id),
        asOf: day(row.as_of),
        holdings: (row.holdings as Array<{ entityId: string; weight: number }>).map(holding => ({
          entityId: holding.entityId,
          weight: holding.weight,
        })),
        availableAt: iso(row.available_at),
        recordedAt: iso(row.recorded_at),
        source: String(row.source),
      })),
    }
  }

  /** Freshness per instrument: last session and when it became available. */
  const freshness = async () =>
    execute<{
      instrument_id: string
      last_session: string
      last_available_at: Date
      bars: string
    }>(sql`
      select instrument_id, max(session)::text as last_session, max(available_at) as last_available_at,
             count(*)::text as bars
      from market_bar_daily
      group by instrument_id
      order by instrument_id
    `)

  return {
    upsertInstruments,
    recordBars,
    recordCorporateEvents,
    recordFx,
    upsertSeries,
    recordSeriesObservations,
    recordCompositions,
    loadMarketStore,
    freshness,
  }
}

export type MarketDataRepository = ReturnType<typeof createMarketDataRepository>
