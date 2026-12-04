import { sql } from 'drizzle-orm'
import type { LedgerDb } from '../ledger/repository'

/**
 * ISINs the household holds now: the instruments of each account's latest
 * complete holding snapshot known at `knownAt` with a non-zero quantity,
 * through their own ISIN and their ISIN aliases still valid. Read-only; the
 * market-data fetch uses it to spend a metered budget on held lines first.
 */
export const heldIsinsAsOf = async (db: LedgerDb, knownAt: Date): Promise<string[]> => {
  const at = knownAt.toISOString()
  const rows = await db.execute<{ isin: string }>(sql`
    with latest as (
      select distinct on (s.account_id) s.id
      from ledger_holding_snapshot s
      where s.is_complete
        and s.observed_at <= ${at}::timestamptz
        and s.recorded_at <= ${at}::timestamptz
        and s.available_at <= ${at}::timestamptz
      order by s.account_id, s.observed_at desc, s.recorded_at desc, s.id desc
    ), held as (
      select distinct l.instrument_id
      from ledger_holding_line l
      join latest on latest.id = l.snapshot_id
      where l.quantity <> 0
    )
    select upper(i.isin) as isin
    from held join ledger_instrument i on i.id = held.instrument_id
    where i.isin is not null
    union
    select upper(a.value) as isin
    from held join ledger_instrument_alias a on a.instrument_id = held.instrument_id
    where a.scheme = 'ISIN' and (a.valid_to is null or a.valid_to >= ${at.slice(0, 10)}::date)
  `)
  return [...rows].map(row => row.isin).sort()
}
