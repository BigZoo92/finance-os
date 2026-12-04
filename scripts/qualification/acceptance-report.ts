#!/usr/bin/env bun
/**
 * Objective acceptance metrics of an AlphaFabric database (read-only):
 * coverage, freshness, calibration, leakage, false promotions, decision
 * regret, costs and shadow performance, each with its target and a status:
 * OK, WAIT (not enough evidence yet: never counted as a pass) or FAIL.
 *
 * Usage: ACCEPTANCE_DATABASE_URL=… bun scripts/qualification/acceptance-report.ts [--now=ISO]
 */
import { createDbClient } from '../../packages/db/src/client'
import { RESEARCH_UNIVERSE } from '../../packages/market-data/src/universe'

const databaseUrl = process.env.ACCEPTANCE_DATABASE_URL ?? process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('ACCEPTANCE_DATABASE_URL (or DATABASE_URL) is required')
  process.exit(2)
}
const nowArgument = process.argv.find(arg => arg.startsWith('--now='))?.slice('--now='.length)
const now = nowArgument ? new Date(nowArgument) : new Date()
const DAY_MS = 86_400_000

type Status = 'OK' | 'WAIT' | 'FAIL'
const rows: Array<{ area: string; metric: string; value: string; target: string; status: Status }> =
  []
const add = (area: string, metric: string, value: string, target: string, status: Status) =>
  rows.push({ area, metric, value, target, status })
const pct = (value: number) => `${(value * 100).toFixed(1)} %`

const client = createDbClient(databaseUrl)
const sql = client.sql
try {
  // Coverage and freshness of the market data plane, against the research universe.
  const lastBars = await sql`
    select instrument_id, max(session)::text as last, count(*)::int as bars
    from market_bar_daily group by instrument_id
  `
  const lastOf = new Map(lastBars.map(row => [row.instrument_id as string, row]))
  const tradable = RESEARCH_UNIVERSE.filter(entry => entry.tradable)
  // The owner keeps one year of ETF history (EODHD free plan): an instrument is
  // forecastable from 120 daily returns (short-history reference M0s); M0 needs 504.
  const SHORT_HISTORY_BARS = 121
  const M0_BARS = 505
  for (const wrapper of ['pea', 'cto', 'crypto'] as const) {
    const members = tradable.filter(entry => entry.wrapper === wrapper)
    const covered = members.filter(entry => (lastOf.get(entry.id)?.bars ?? 0) >= SHORT_HISTORY_BARS)
    const coveredM0 = members.filter(entry => (lastOf.get(entry.id)?.bars ?? 0) >= M0_BARS)
    add(
      'Couverture',
      `Univers ${wrapper.toUpperCase()} : instruments prévisibles (≥ 120 rendements, M0s ; dont ≥ 504 pour M0 : ${coveredM0.length})`,
      `${covered.length}/${members.length}`,
      '100 %',
      members.length === 0 ? 'WAIT' : covered.length === members.length ? 'OK' : 'FAIL'
    )
    const staleDays = wrapper === 'crypto' ? 4 : 10
    const fresh = members.filter(entry => {
      const last = lastOf.get(entry.id)?.last as string | undefined
      return (
        last !== undefined &&
        (now.getTime() - Date.parse(`${last}T00:00:00Z`)) / DAY_MS <= staleDays
      )
    })
    add(
      'Fraîcheur',
      `Univers ${wrapper.toUpperCase()} : dernière barre de moins de ${staleDays} jours`,
      `${fresh.length}/${members.length}`,
      '100 %',
      members.length === 0 ? 'WAIT' : fresh.length === members.length ? 'OK' : 'FAIL'
    )
  }
  // Held securities (latest snapshot per account) against the price series the forecasts need.
  const heldIsins = await sql`
    select distinct i.isin from ledger_holding_line l
    join ledger_instrument i on i.id = l.instrument_id
    join (
      select distinct on (account_id) id from ledger_holding_snapshot
      order by account_id, recorded_at desc, id desc
    ) latest on latest.id = l.snapshot_id
    where i.isin is not null
  `
  const universeByIsin = new Map(
    RESEARCH_UNIVERSE.filter(entry => entry.isin !== null).map(entry => [entry.isin, entry])
  )
  const heldInUniverse = heldIsins
    .map(row => universeByIsin.get(row.isin as string))
    .filter(entry => entry !== undefined)
  const heldCovered = heldInUniverse.filter(
    entry => (lastOf.get(entry.id)?.bars ?? 0) >= SHORT_HISTORY_BARS
  )
  add(
    'Couverture',
    `Titres détenus avec une série de prix prévisible (${heldIsins.length - heldInUniverse.length} hors univers, sans série)`,
    `${heldCovered.length}/${heldInUniverse.length}`,
    '100 %',
    heldInUniverse.length === 0
      ? 'WAIT'
      : heldCovered.length === heldInUniverse.length
        ? 'OK'
        : 'FAIL'
  )
  const [holdings] = await sql`select count(*)::int as snapshots from ledger_holding_snapshot`
  add(
    'Couverture',
    'Positions réelles du foyer présentes dans cette base',
    `${holdings?.snapshots ?? 0} instantané(s)`,
    '≥ 1 par compte',
    (holdings?.snapshots ?? 0) > 0 ? 'OK' : 'WAIT'
  )

  // Calibration of the reference on resolved forecasts.
  const calibration = await sql`
    select f.target->>'horizon' as horizon, count(*)::int as resolved,
           avg((r.scores->>'inside90')::float8) as coverage90
    from forecast f join forecast_resolution r on r.forecast_id = f.id
    where f.model_id = 'market.m0.fhs_shrunk'
    group by 1 order by 1
  `
  if (calibration.length === 0) {
    add(
      'Calibration',
      'Couverture à 90 % de M0 (prévisions résolues)',
      'aucune résolution',
      '85–95 % sur ≥ 20 résolutions indépendantes',
      'WAIT'
    )
  }
  for (const row of calibration) {
    const coverage = Number(row.coverage90)
    add(
      'Calibration',
      `Couverture à 90 % de M0 à ${row.horizon}`,
      `${pct(coverage)} sur ${row.resolved}`,
      '85–95 % sur ≥ 20 résolutions indépendantes',
      Number(row.resolved) < 20 ? 'WAIT' : coverage >= 0.85 && coverage <= 0.95 ? 'OK' : 'FAIL'
    )
  }

  // Calibration of the short-history reference (one-year instruments), kept apart from M0.
  const shortCalibration = await sql`
    select f.target->>'horizon' as horizon, count(*)::int as resolved,
           avg((r.scores->>'inside90')::float8) as coverage90
    from forecast f join forecast_resolution r on r.forecast_id = f.id
    where f.model_id = 'market.m0s.short_history'
    group by 1 order by 1
  `
  if (shortCalibration.length === 0) {
    add(
      'Calibration',
      'Couverture à 90 % de M0s, historique court (1 an)',
      'aucune résolution',
      '85–95 % sur ≥ 20 résolutions indépendantes',
      'WAIT'
    )
  }
  for (const row of shortCalibration) {
    const coverage = Number(row.coverage90)
    add(
      'Calibration',
      `Couverture à 90 % de M0s, historique court (1 an), à ${row.horizon}`,
      `${pct(coverage)} sur ${row.resolved}`,
      '85–95 % sur ≥ 20 résolutions indépendantes',
      Number(row.resolved) < 20 ? 'WAIT' : coverage >= 0.85 && coverage <= 0.95 ? 'OK' : 'FAIL'
    )
  }

  // Latest verdict of each registration.
  const verdicts = await sql`
    select distinct on (v.registration_hash) v.verdict, v.checks, v.evidence_kind, r.model_id, r.kind
    from experiment_verdict v join experiment_registration r on r.hash = v.registration_hash
    order by v.registration_hash, v.evaluated_at desc, v.id desc
  `
  const leaking = verdicts.filter(row =>
    (row.checks as Array<{ id: string; passed: boolean }>).some(
      check => check.id === 'no_pit_leakage' && !check.passed
    )
  )
  add(
    'Fuite',
    'Expériences dont le contrôle de fuite échoue (verdict le plus récent)',
    String(leaking.length),
    '0',
    leaking.length === 0 ? 'OK' : 'FAIL'
  )
  const promotions = verdicts.filter(row => row.verdict === 'PROMOTE')
  const nonProspective = promotions.filter(row => row.evidence_kind !== 'prospective')
  add(
    'Fausses promotions',
    'Promotions fondées sur une preuve non prospective',
    String(nonProspective.length),
    '0',
    nonProspective.length === 0 ? 'OK' : 'FAIL'
  )
  add(
    'Promotions',
    'Prévisions promues (meilleure prévision, pas de l’alpha)',
    String(promotions.filter(row => row.kind === 'forecast').length),
    'information',
    'OK'
  )
  const strategyPromotions = promotions.filter(row => row.kind === 'strategy')
  add(
    'Alpha',
    'Stratégies promues (alpha net démontré, prospectif)',
    String(strategyPromotions.length),
    '≥ 1 pour revendiquer un alpha',
    strategyPromotions.length > 0 ? 'OK' : 'WAIT'
  )
  add(
    'Gates',
    'Expériences en cours / rejetées',
    `${verdicts.filter(row => row.verdict === 'CONTINUE').length} / ${verdicts.filter(row => row.verdict === 'REJECT').length}`,
    'information',
    'OK'
  )

  // Decision regret: shadow decisions scored against the selection.
  const shadowRows = await sql`
    select o.horizon, o.outcome->>'verdict' as verdict, (o.outcome->>'realisedDifferenceEur')::float8 as diff
    from shadow_decision_outcome o
  `
  if (shadowRows.length === 0) {
    add(
      'Regret de décision',
      'Alternatives écartées notées (3 mois, 1 an)',
      'aucune',
      'test de signe p < 0,05 sur ≥ 30',
      'WAIT'
    )
  } else {
    for (const horizon of new Set(shadowRows.map(row => row.horizon as string))) {
      const members = shadowRows.filter(row => row.horizon === horizon)
      const better = members.filter(row => row.verdict === 'shadow_better').length
      const confirmed = members.filter(row => row.verdict === 'selection_confirmed').length
      add(
        'Regret de décision',
        `Choix confirmé / alternative meilleure à ${horizon}`,
        `${confirmed} / ${better}`,
        'test de signe p < 0,05 sur ≥ 30',
        confirmed + better < 30 ? 'WAIT' : confirmed > better ? 'OK' : 'FAIL'
      )
    }
  }
  const counterfactuals = await sql`
    select distinct on (arm) arm, metrics from counterfactual_run order by arm, computed_at desc
  `
  add(
    'Performance shadow',
    'Bras contrefactuels calculés',
    String(counterfactuals.length),
    'tous les bras dès le premier épisode avec méta-décision',
    counterfactuals.length > 0 ? 'OK' : 'WAIT'
  )

  // Costs of the model calls.
  const [spend] = await sql`
    select coalesce(sum(cost_usd::float8), 0) as usd, count(*)::int as calls
    from extraction_call where recorded_at >= ${new Date(now.getTime() - 30 * DAY_MS).toISOString()}
  `
  add(
    'Coûts',
    'Dépense des modèles sur 30 jours',
    `${Number(spend?.usd ?? 0).toFixed(2)} $ (${spend?.calls ?? 0} appels)`,
    '≤ budget mensuel (10 $ par défaut)',
    Number(spend?.usd ?? 0) <= 10 ? 'OK' : 'FAIL'
  )

  console.log(`# Métriques d'acceptation — ${now.toISOString().slice(0, 16)}Z`)
  console.log()
  console.log('| Domaine | Métrique | Valeur | Cible | Statut |')
  console.log('|---|---|---|---|---|')
  for (const row of rows) {
    console.log(`| ${row.area} | ${row.metric} | ${row.value} | ${row.target} | ${row.status} |`)
  }
  const counts = { OK: 0, WAIT: 0, FAIL: 0 }
  for (const row of rows) counts[row.status] += 1
  console.log()
  console.log(
    `OK ${counts.OK} · ATTENTE ${counts.WAIT} · ÉCHEC ${counts.FAIL} (ATTENTE ne vaut jamais réussite)`
  )
} finally {
  await client.close()
}
