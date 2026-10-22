#!/usr/bin/env bun
/**
 * End-to-end demonstration of the learning loop, in SIMULATED TIME on a
 * SYNTHETIC market (never evidence about real markets):
 *
 *   FAILED FORECAST → ATTRIBUTION → POSTMORTEM → HYPOTHESIS →
 *   PRE-REGISTERED CHALLENGER → SHADOW → SCORE → PROMOTION OR REJECTION
 *
 * The synthetic crypto assets have autocorrelated daily returns, so their
 * h-day variance exceeds h times the daily one and the reference M0, which
 * scales daily volatility by √h, is too narrow at short horizons. Nothing
 * tells the system so: the production worker code (`runMarketForecastCycle`:
 * issue, resolve, learning loop, governance) runs once per simulated week
 * against PostgreSQL, and the timeline shows what it did by itself.
 *
 * Usage (a fresh, migrated database whose name ends with `_demo`):
 *   DATABASE_URL=postgres://…/finance_os_demo bun scripts/demo/learning-loop-e2e.ts \
 *     [--weeks=104] [--autocorrelation=0.3] [--report=path.md]
 */
import { writeFile } from 'node:fs/promises'
import { runMarketForecastCycle } from '../../apps/worker/src/forecasts/market-cycle'
import { createAlphaRepository } from '../../packages/db/src/alpha/repository'
import { createDbClient } from '../../packages/db/src/client'
import { createMarketDataRepository } from '../../packages/db/src/market-data/repository'
import { createResearchRepository } from '../../packages/db/src/research/repository'
import { createSyntheticMarket } from '../../packages/finance-engine/src/market/synthetic'

const argument = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required')
  process.exit(2)
}
const databaseName = new URL(databaseUrl).pathname.slice(1)
if (!databaseName.endsWith('_demo')) {
  console.error(
    `refusing to write a synthetic market into "${databaseName}": use a *_demo database`
  )
  process.exit(2)
}
const weeks = Number(argument('weeks', '104'))
const autocorrelation = Number(argument('autocorrelation', '0.3'))
const reportPath = argument('report', '')

// Three years of history before the demonstration starts, then the simulated weeks.
const HISTORY_START = '2030-01-07'
const HISTORY_SESSIONS = 780
const DAY_MS = 86_400_000
const store = createSyntheticMarket({
  seed: 20_261_021,
  start: HISTORY_START,
  sessions: HISTORY_SESSIONS + weeks * 5 + 400,
  estrPercent: 2,
  instruments: ['ALPHA', 'BETA', 'GAMMA'].map(name => ({
    id: `demo:${name}`,
    assetClass: 'crypto' as const,
    calendar: 'CRYPTO' as const,
    annualVolatility: 0.6,
    autocorrelation,
  })),
})
const demoStart = Date.parse(`${store.bars[HISTORY_SESSIONS]?.session}T18:00:00.000Z`)

const client = createDbClient(databaseUrl)
const lines: string[] = []
const out = (line = '') => {
  lines.push(line)
  console.log(line)
}
try {
  const query = client.sql
  const [{ count }] =
    (await query`select count(*)::int as count from experiment_registration`) as unknown as Array<{
      count: number
    }>
  if (count > 0) {
    console.error('the demo database already holds registrations: recreate it first')
    process.exit(2)
  }
  const market = createMarketDataRepository(client.db)
  await market.upsertInstruments(
    store.instruments.map(instrument => ({
      id: instrument.id,
      name: instrument.name,
      marketKind: 'crypto' as const,
      ledgerKind: 'crypto' as const,
      assetClass: instrument.assetClass,
      currency: instrument.currency,
      isin: null,
      calendar: instrument.calendar,
      distribution: 'none' as const,
      isBroadIndex: false,
      peaEligible: false,
      tradable: true,
      listedFrom: instrument.listedFrom,
      providerSymbols: {},
    }))
  )
  // Every bar and rate becomes available on its own session: the panel at a
  // simulated instant sees exactly what was published by then.
  await market.recordBars(store.bars.map(({ recordedAt: _r, version: _v, ...bar }) => bar))
  await market.upsertSeries([
    {
      id: 'ecb:ESTR',
      name: 'Synthetic €STR',
      unit: 'percent',
      frequency: 'daily',
      source: 'synthetic',
      sourceRef: 'demo',
      publicationRule: {},
    },
  ])
  await market.recordSeriesObservations(
    store.series.map(({ recordedAt: _r, ...row }) => ({ ...row, vintageQuality: 'true_vintage' }))
  )

  const deps = {
    market,
    research: createResearchRepository(client.db),
    alpha: createAlphaRepository(client.db),
  }
  out('# Démonstration E2E — boucle d’apprentissage (marché synthétique, temps simulé)')
  out()
  out(
    `> **SIMULATION.** Marché synthétique (3 actifs « crypto », volatilité 60 %, autocorrélation journalière ${autocorrelation}), ${weeks} semaines simulées. Démontre la mécanique du système, jamais une preuve sur les marchés réels.`
  )
  out()
  out(
    '| Semaine | Date simulée | Émises | Résolues | Challenger appris créé | Verdicts des challengers appris |'
  )
  out('|---:|---|---:|---:|---|---|')
  const started = performance.now()
  for (let week = 0; week < weeks; week += 1) {
    const now = new Date(demoStart + week * 7 * DAY_MS)
    const result = await runMarketForecastCycle(deps, { now })
    const learned = await query`
      select r.model_id, r.preregistration->'metric'->>'name' as metric, v.verdict,
             (v.evidence->>'rounds')::int as rounds
      from experiment_registration r
      join lateral (select verdict, evidence from experiment_verdict
                    where registration_hash = r.hash order by evaluated_at desc, id desc limit 1) v on true
      where r.model_id like 'market.learned.%'
      order by r.model_id
    `
    const verdicts = [...learned]
      .map(row => `${String(row.metric).split('@')[1]} ${row.verdict} (${row.rounds} tours)`)
      .join(', ')
    const created = 'learnedChallengers' in result ? result.learnedChallengers : []
    if (created.length > 0 || week % 8 === 0 || week === weeks - 1) {
      out(
        `| ${week} | ${now.toISOString().slice(0, 10)} | ${'issued' in result ? result.issued : 0} | ${'resolved' in result ? result.resolved : 0} | ${created.join(', ') || '—'} | ${verdicts || '—'} |`
      )
    }
  }
  out()
  out(`Durée : ${Math.round((performance.now() - started) / 1000)} s.`)
  out()

  const hypotheses = await query`
    select hypothesis_id, statement, evidence->'postmortem'->>'primaryCause' as cause,
           evidence->'diagnostics' as diagnostics, recorded_at
    from lab_hypothesis order by recorded_at
  `
  out('## Postmortems et hypothèses')
  out()
  for (const row of hypotheses) {
    const diagnostics = row.diagnostics as Record<string, number>
    out(
      `- \`${row.hypothesis_id}\` — cause : **${row.cause}** ; couverture à 90 % ${(diagnostics.coverage90 * 100).toFixed(1)} %, test de calibration p = ${Number(diagnostics.calibrationPValue).toPrecision(2)}, ${diagnostics.effectiveResolutions} résolutions indépendantes. ${row.statement}`
    )
  }
  out()
  const statuses = await query`
    select model_id, version, to_status, reason, decided_at
    from model_status_event where model_id like 'market.learned.%' order by decided_at
  `
  out('## Décisions de gouvernance')
  out()
  if ([...statuses].length === 0)
    out('- aucun changement de statut : les preuves sont encore en cours de collecte')
  for (const row of statuses) {
    out(
      `- ${new Date(String(row.decided_at)).toISOString().slice(0, 10)} \`${row.model_id}@${row.version}\` → **${row.to_status}** (${row.reason})`
    )
  }
  out()
  const finals = await query`
    select r.model_id, r.model_version, r.preregistration->'metric'->>'name' as metric,
           v.verdict, v.evaluated_at, (v.evidence->>'rounds')::int as rounds,
           (select min(evaluated_at) from experiment_verdict w
             where w.registration_hash = r.hash and w.verdict = v.verdict) as since
    from experiment_registration r
    join lateral (select verdict, evaluated_at, evidence from experiment_verdict
                  where registration_hash = r.hash order by evaluated_at desc, id desc limit 1) v on true
    order by v.verdict, r.model_id, metric
  `
  out('## Verdicts à la fin de la simulation (toutes les expériences pré-enregistrées)')
  out()
  out('| Modèle | Horizon | Verdict | Depuis | Tours appariés |')
  out('|---|---|---|---|---:|')
  for (const row of finals) {
    out(
      `| \`${row.model_id}\` | ${String(row.metric).split('@')[1]} | ${row.verdict} | ${row.verdict === 'CONTINUE' ? '—' : new Date(String(row.since)).toISOString().slice(0, 10)} | ${row.rounds} |`
    )
  }
  if (reportPath) await writeFile(reportPath, `${lines.join('\n')}\n`)
} finally {
  await client.close()
}
