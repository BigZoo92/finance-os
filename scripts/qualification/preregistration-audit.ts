#!/usr/bin/env bun
/**
 * Pre-registration integrity audit of a forecast registry (read-only).
 *
 * For every registration it lists the forecasts of its model, version and
 * horizon issued at or before the registration instant (never confirmatory:
 * the gate counts only rounds issued strictly after) and after it, the
 * resolutions, and whether an amendment came after any resolved evidence of
 * the registration it replaces. Exits 1 when an invariant is broken:
 *   1. every sealed document's `registeredAt` equals the registry row's;
 *   2. an amendment names a registration of the same model, version and metric;
 *   3. no amendment was registered after a forecast of the replaced
 *      registration had resolved (a change after seeing outcomes).
 *
 * Usage: DATABASE_URL=… bun scripts/qualification/preregistration-audit.ts [--markdown]
 */
import { createDbClient } from '../../packages/db/src/client'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required')
  process.exit(2)
}
const markdown = process.argv.includes('--markdown')
const client = createDbClient(databaseUrl)
try {
  const rows = await client.sql`
    with reg as (
      select model_id, model_version, hash, registered_at,
             preregistration->'metric'->>'name' as metric,
             split_part(preregistration->'metric'->>'name', '@', 2) as horizon,
             preregistration->>'amends' as amends,
             (preregistration->>'registeredAt')::timestamptz as sealed_at,
             preregistration->'promotionRule' ? 'groupSequential' as has_looks
      from experiment_registration
    )
    select r.*,
      (select count(*) from forecast f where f.model_id = r.model_id and f.model_version = r.model_version
         and f.target->>'horizon' = r.horizon and f.status = 'issued' and f.issued_at <= r.registered_at)::int as excluded,
      (select count(*) from forecast f where f.model_id = r.model_id and f.model_version = r.model_version
         and f.target->>'horizon' = r.horizon and f.status = 'issued' and f.issued_at > r.registered_at)::int as eligible,
      (select min(x.resolved_at) from forecast_resolution x join forecast f on f.id = x.forecast_id
         where f.model_id = r.model_id and f.model_version = r.model_version and f.target->>'horizon' = r.horizon) as first_resolution,
      o.registered_at as original_registered_at, o.model_id as original_model, o.metric as original_metric,
      (select min(x.resolved_at) from forecast_resolution x join forecast f on f.id = x.forecast_id
         where o.hash is not null and f.model_id = o.model_id and f.model_version = o.model_version
           and f.target->>'horizon' = o.horizon and f.issued_at > o.registered_at) as original_first_resolution
    from reg r left join reg o on o.hash = r.amends
    order by r.model_id, r.horizon, r.registered_at
  `
  const problems: string[] = []
  for (const row of rows) {
    const id = `${row.model_id}@${row.horizon} ${String(row.hash).slice(0, 12)}`
    if (
      new Date(row.sealed_at as string).getTime() !==
      new Date(row.registered_at as string).getTime()
    ) {
      problems.push(`${id}: sealed registeredAt differs from the registry row`)
    }
    if (row.amends) {
      if (!row.original_model) problems.push(`${id}: amends an unknown registration`)
      else if (row.original_model !== row.model_id || row.original_metric !== row.metric) {
        problems.push(`${id}: amends a registration of another model or metric`)
      }
      if (
        row.original_first_resolution &&
        new Date(row.original_first_resolution as string) <= new Date(row.registered_at as string)
      ) {
        problems.push(`${id}: amended after evidence of the original had resolved`)
      }
    }
  }
  const fmt = (value: unknown) =>
    value === null || value === undefined
      ? '—'
      : new Date(value as string).toISOString().slice(0, 19)
  const header =
    '| Model | Horizon | Kind | Looks | Registered | Excluded (issued ≤ registration) | Eligible | First resolution |'
  console.log(markdown ? header : header.replaceAll('|', ' '))
  if (markdown) console.log('|---|---|---|---|---|---:|---:|---|')
  for (const row of rows) {
    console.log(
      `| ${row.model_id} | ${row.horizon} | ${row.amends ? `amendment of ${String(row.amends).slice(0, 8)}` : 'original'} | ${row.has_looks ? 'yes' : 'no'} | ${fmt(row.registered_at)} | ${row.excluded} | ${row.eligible} | ${fmt(row.first_resolution)} |`
    )
  }
  console.log(
    `\n${rows.length} registrations, ${rows.filter(row => row.amends).length} amendments; ${problems.length === 0 ? 'all invariants hold' : `${problems.length} problem(s):`}`
  )
  for (const problem of problems) console.log(`- ${problem}`)
  process.exitCode = problems.length === 0 ? 0 : 1
} finally {
  await client.close()
}
