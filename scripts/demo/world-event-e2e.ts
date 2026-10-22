#!/usr/bin/env bun
/**
 * End-to-end demonstration of the world-event path, in SIMULATED TIME on a
 * SYNTHETIC market and SYNTHETIC filings (never evidence about real markets):
 *
 *   WORLD EVENT → CAPTURED EPISODE → STATEMENT IN THE GRAPH → EXPOSURE PATH →
 *   FEATURE → CHALLENGER FORECAST → SHADOW → SCORE → CHAMPION / CHALLENGER
 *
 * Funds hold companies (issuer holdings files, curated episode). Companies
 * file 8-K reports: high-severity items (restatement, impairment, change of
 * control, cyber incident) raise the volatility of the funds that hold them
 * for fifteen sessions; Regulation FD items change nothing. Each simulated
 * week the production code runs: filings now public are captured as episodes,
 * the deterministic 8-K tier of the extraction router turns them into
 * `Event AFFECTS company` statements in the `world` journal, and the market
 * cycle (with the journal) reads the exposures as recorded, issues every
 * model's forecasts, resolves, scores and runs the pre-registered gates.
 *
 * Usage (a fresh, migrated database whose name ends with `_demo`):
 *   DATABASE_URL=postgres://…/finance_os_demo bun scripts/demo/world-event-e2e.ts \
 *     [--weeks=234] [--report=path.md]
 */
import { writeFile } from 'node:fs/promises'
import { runMarketForecastCycle } from '../../apps/worker/src/forecasts/market-cycle'
import { extractFilingEvents } from '../../apps/worker/src/knowledge/extract'
import { createPipelineRouter } from '../../apps/worker/src/knowledge/pipeline'
import { createAlphaRepository } from '../../packages/db/src/alpha/repository'
import { createDbClient } from '../../packages/db/src/client'
import { createKnowledgeRepository } from '../../packages/db/src/knowledge/repository'
import { createMarketDataRepository } from '../../packages/db/src/market-data/repository'
import {
  createGraphJournalRepository,
  createResearchRepository,
} from '../../packages/db/src/research/repository'
import { createPrng } from '../../packages/finance-engine/src/evaluation/prng'
import {
  createSyntheticMarket,
  weekdaySessions,
} from '../../packages/finance-engine/src/market/synthetic'

const argument = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required')
  process.exit(2)
}
const databaseName = new URL(databaseUrl).pathname.slice(1)
if (!databaseName.endsWith('_demo')) {
  console.error(`refusing to write a synthetic world into "${databaseName}": use a *_demo database`)
  process.exit(2)
}
const weeks = Number(argument('weeks', '234'))
const reportPath = argument('report', '')

const DAY_MS = 86_400_000
const HISTORY_START = '2030-01-07'
const HISTORY_SESSIONS = 780
const ANNUAL_VOLATILITY = 0.18
const EFFECT_SESSIONS = 15
/** Extra daily volatility of a fund after a severe event, per unit of exposure, in daily σ. */
const EFFECT_PER_WEIGHT = 3
const sessions = weekdaySessions(HISTORY_START, HISTORY_SESSIONS + weeks * 5 + 300)
const demoStartSession = sessions[HISTORY_SESSIONS] as string
const demoStart = Date.parse(`${demoStartSession}T18:00:00.000Z`)

// The world: four funds and the companies they hold (weights from the issuers' holdings files).
const FUNDS = ['isin:DEMO00000001', 'isin:DEMO00000002', 'isin:DEMO00000003', 'isin:DEMO00000004']
const HOLDINGS: ReadonlyArray<{ fund: string; cik: string; weight: number }> = [
  { fund: 'isin:DEMO00000001', cik: '0000000101', weight: 0.6 },
  { fund: 'isin:DEMO00000001', cik: '0000000102', weight: 0.3 },
  { fund: 'isin:DEMO00000002', cik: '0000000102', weight: 0.5 },
  { fund: 'isin:DEMO00000002', cik: '0000000103', weight: 0.4 },
  { fund: 'isin:DEMO00000003', cik: '0000000104', weight: 0.7 },
  { fund: 'isin:DEMO00000004', cik: '0000000105', weight: 0.4 },
  { fund: 'isin:DEMO00000004', cik: '0000000106', weight: 0.4 },
]
const COMPANIES = [...new Set(HOLDINGS.map(holding => holding.cik))]
const SEVERE_ITEMS = ['4.02', '2.06', '5.01', '1.05']

// Filings: a Poisson process per company (one every six weeks on average) from a year before
// the demonstration; 60 % severe, 40 % Regulation FD (7.01, no market effect).
const prng = createPrng(20_261_022)
type Filing = { cik: string; session: string; items: string; severe: boolean; accession: string }
const filings: Filing[] = []
for (const cik of COMPANIES) {
  let index = HISTORY_SESSIONS - 260
  for (;;) {
    index += Math.max(1, Math.round(-Math.log(prng.uniform()) * 30))
    if (index >= HISTORY_SESSIONS + weeks * 5) break
    const severe = prng.uniform() < 0.6
    const item = severe
      ? (SEVERE_ITEMS[Math.floor(prng.uniform() * SEVERE_ITEMS.length)] as string)
      : '7.01'
    filings.push({
      cik,
      session: sessions[index] as string,
      items: `${item},9.01`,
      severe,
      accession: `${cik}-${(sessions[index] as string).slice(2, 4)}-${String(filings.length).padStart(6, '0')}`,
    })
  }
}
filings.sort((left, right) => left.session.localeCompare(right.session))

// The market: severe filings raise the volatility of the funds holding the company.
const sessionIndex = new Map(sessions.map((session, index) => [session, index]))
const dailySigma = ANNUAL_VOLATILITY / Math.sqrt(252)
const shocks = new Map<string, Record<string, number>>(FUNDS.map(fund => [fund, {}]))
for (const filing of filings.filter(row => row.severe)) {
  const start = (sessionIndex.get(filing.session) as number) + 1
  for (const holding of HOLDINGS.filter(row => row.cik === filing.cik)) {
    const fundShocks = shocks.get(holding.fund) as Record<string, number>
    for (let offset = 0; offset < EFFECT_SESSIONS; offset += 1) {
      const session = sessions[start + offset]
      if (!session) break
      fundShocks[session] =
        (fundShocks[session] ?? 0) + EFFECT_PER_WEIGHT * holding.weight * dailySigma * prng.normal()
    }
  }
}
const store = createSyntheticMarket({
  seed: 7_022,
  start: HISTORY_START,
  sessions: sessions.length,
  estrPercent: 2,
  instruments: FUNDS.map(id => ({
    id,
    assetClass: 'equity' as const,
    calendar: 'XPAR' as const,
    annualVolatility: ANNUAL_VOLATILITY,
    shocks: shocks.get(id) ?? {},
  })),
})

const client = createDbClient(databaseUrl)
const query = client.sql
const lines: string[] = []
const out = (line = '') => {
  lines.push(line)
  console.log(line)
}
try {
  const [{ count }] =
    (await query`select count(*)::int as count from experiment_registration`) as unknown as Array<{
      count: number
    }>
  if (count > 0) {
    console.error('the demo database already holds registrations: recreate it first')
    process.exit(2)
  }
  const market = createMarketDataRepository(client.db)
  const knowledge = createKnowledgeRepository(client.db)
  const journal = createGraphJournalRepository(client.db)
  await market.upsertInstruments(
    store.instruments.map(instrument => ({
      id: instrument.id,
      name: instrument.name,
      marketKind: 'etf' as const,
      ledgerKind: 'etf' as const,
      assetClass: instrument.assetClass,
      currency: instrument.currency,
      isin: instrument.id.slice(5),
      calendar: instrument.calendar,
      distribution: 'accumulating' as const,
      isBroadIndex: false,
      peaEligible: true,
      tradable: true,
      listedFrom: instrument.listedFrom,
      providerSymbols: {},
    }))
  )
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

  // Holdings files, public since the start of the history.
  const holdingsEpisode = await knowledge.captureEpisode({
    sourceKind: 'curated',
    sourceRef: 'demo:issuer-holdings-files',
    title: 'Synthetic issuer holdings files',
    availableAt: new Date(`${HISTORY_START}T00:00:00.000Z`),
    firstSeenAt: new Date(`${HISTORY_START}T00:00:00.000Z`),
    independenceGroup: 'demo:issuers',
    partition: 'world',
  })
  for (const holding of HOLDINGS) {
    await journal.assert({
      subjectType: 'Instrument',
      subjectId: holding.fund,
      predicate: 'EXPOSED_TO',
      objectType: 'LegalEntity',
      objectId: `cik:${holding.cik}`,
      properties: { weight: holding.weight },
      status: 'AUTHORITATIVE_FACT',
      partition: 'world',
      episodeId: holdingsEpisode.id,
      method: 'issuer_file',
    })
  }

  const router = createPipelineRouter({
    db: client.db,
    // No model tier: 8-K items are classified by the deterministic tier alone.
    tiers: {},
    budget: { dailyUsd: 0, monthlyUsd: 0 },
    now: () => new Date(),
  })
  const deps = {
    market,
    research: createResearchRepository(client.db),
    alpha: createAlphaRepository(client.db),
    journal,
  }

  out('## Journal de la simulation')
  out()
  out(
    '| Semaine | Date simulée | Dépôts capturés | Événements au graphe | Expositions lues | Verdicts du challenger événementiel |'
  )
  out('|---:|---|---:|---:|---:|---|')
  let captured = 0
  let eventsInGraph = 0
  const started = performance.now()
  for (let week = 0; week < weeks; week += 1) {
    const now = new Date(demoStart + week * 7 * DAY_MS)
    // 1. World events now public: captured as episodes, then extracted by the production tier.
    const due = filings.filter(
      filing => Date.parse(`${filing.session}T21:30:00.000Z`) <= now.getTime()
    )
    const fresh = due.slice(captured)
    const episodes = []
    for (const filing of fresh) {
      const availableAt = `${filing.session}T21:30:00.000Z`
      const record = {
        cik: filing.cik,
        accessionNumber: filing.accession,
        form: '8-K',
        filingDate: filing.session,
        reportDate: filing.session,
        primaryDocument: null,
        items: filing.items,
        isXbrl: false,
        availableAt,
        recordedAt: availableAt,
        source: 'sec_edgar' as const,
      }
      const episode = await knowledge.captureEpisode({
        sourceKind: 'document',
        sourceRef: `sec:${filing.cik}:${filing.accession}`,
        title: `8-K ${filing.cik} ${filing.session}`,
        publishedAt: new Date(availableAt),
        availableAt: new Date(availableAt),
        firstSeenAt: now,
        rawArtifactSha256: filing.accession,
        independenceGroup: `sec:${filing.cik}`,
        reliability: { source: 'synthetic EDGAR', grade: 'primary' },
        partition: 'world',
      })
      episodes.push({
        episodeId: episode.id,
        created: episode.created,
        sha256: filing.accession,
        registrantName: `Company ${filing.cik}`,
        filing: record,
      })
    }
    captured = due.length
    if (episodes.length > 0) {
      const extracted = await extractFilingEvents(
        {
          router,
          knowledge,
          journal,
          requestId: `demo-week-${week}`,
        },
        episodes
      )
      eventsInGraph += extracted.created
    }
    // 2. The production market cycle, reading exposures from the journal as recorded now.
    const result = await runMarketForecastCycle(deps, { now })
    if (week % 13 === 0 || week === weeks - 1) {
      const verdicts = await query`
        select r.preregistration->'metric'->>'name' as metric, v.verdict, (v.evidence->>'rounds')::int as rounds
        from experiment_registration r
        join lateral (select verdict, evidence from experiment_verdict
                      where registration_hash = r.hash order by evaluated_at desc, id desc limit 1) v on true
        where r.model_id = 'market.event.exposure_vol' order by 1
      `
      out(
        `| ${week} | ${now.toISOString().slice(0, 10)} | ${captured} | ${eventsInGraph} | ${'eventExposures' in result ? (result.eventExposures ?? '—') : '—'} | ${[...verdicts].map(row => `${String(row.metric).split('@')[1]} ${row.verdict} (${row.rounds})`).join(', ') || '—'} |`
      )
    }
  }
  out()
  out(
    `Durée : ${Math.round((performance.now() - started) / 1000)} s ; ${filings.length} dépôts générés, dont ${filings.filter(row => row.severe).length} sévères.`
  )
  out()

  // A worked example: the first severe event, followed from the filing to the scored forecast.
  const example = await query`
    select f.id, f.target, f.issued_at, f.distribution, r.outcome, r.scores
    from forecast f join forecast_resolution r on r.forecast_id = f.id
    where f.model_id = 'market.event.exposure_vol' and f.status = 'issued'
      and f.target->>'horizon' = '21s'
    order by f.issued_at limit 1
  `
  const [first] = [...example]
  if (first) {
    const target = first.target as {
      instrumentId: string
      originSession: string
      explanation: Array<{
        eventId: string
        eventType: string
        eventPublicAt: string
        weight: number
        path: string[]
        statements: string[]
      }>
    }
    const reference = await query`
      select f.distribution, r.scores from forecast f join forecast_resolution r on r.forecast_id = f.id
      where f.model_id = 'market.m0.fhs_shrunk' and f.target->>'instrumentId' = ${target.instrumentId}
        and f.target->>'horizon' = '21s' and f.target->>'originSession' = ${target.originSession}
    `
    const [m0] = [...reference]
    const band = (distribution: unknown) => {
      const d = distribution as { levels: number[]; quantiles: number[] }
      const at = (level: number) => d.quantiles[d.levels.indexOf(level)] as number
      return `[${(at(0.05) * 100).toFixed(1)} % ; ${(at(0.95) * 100).toFixed(1)} %]`
    }
    out('## Exemple suivi de bout en bout')
    out()
    out(
      `1. **Événements du monde** (connus de Finance-OS à l'émission, ${target.explanation.length}) : ${target.explanation
        .map(
          item =>
            `\`${item.eventId}\` (${item.eventType}, public le ${item.eventPublicAt.slice(0, 10)})`
        )
        .join(' ; ')}.`
    )
    out(
      `2. **Épisodes et déclarations** : chaque dépôt capturé comme épisode \`document\`, extrait par le tier déterministe 8-K en \`Event AFFECTS LegalEntity\` (partition \`world\`) ; clés : ${target.explanation
        .flatMap(item => item.statements)
        .map(key => `\`${key.slice(0, 12)}…\``)
        .join(', ')}.`
    )
    out(
      `3. **Chemins d'exposition** : ${target.explanation
        .map(item => `${item.path.join(' → ')} (poids ${item.weight})`)
        .join(' ; ')}.`
    )
    out(
      `4. **Prévision du challenger** (origine ${target.originSession}, 21 séances, ${target.instrumentId}) : intervalle à 90 % ${band(first.distribution)}, contre ${m0 ? band(m0.distribution) : '—'} pour M0.`
    )
    const outcome = first.outcome as { value?: number }
    const scores = first.scores as { crps?: number }
    out(
      `5. **Résolution** : rendement réalisé ${outcome.value === undefined ? '—' : `${(outcome.value * 100).toFixed(1)} %`} ; CRPS challenger ${scores.crps?.toFixed(5) ?? '—'}, M0 ${(m0?.scores as { crps?: number } | undefined)?.crps?.toFixed(5) ?? '—'}.`
    )
    out()
  }

  const finals = await query`
    select r.model_id, r.preregistration->'metric'->>'name' as metric, v.verdict,
           (v.evidence->>'rounds')::int as rounds,
           (select min(evaluated_at) from experiment_verdict w
             where w.registration_hash = r.hash and w.verdict = v.verdict) as since,
           (select c->>'detail' from jsonb_array_elements(v.checks) c where c->>'id' = 'group_sequential') as looks
    from experiment_registration r
    join lateral (select verdict, evidence, checks from experiment_verdict
                  where registration_hash = r.hash order by evaluated_at desc, id desc limit 1) v on true
    where r.model_id = 'market.event.exposure_vol'
    order by metric
  `
  out('## Verdicts du challenger événementiel à la fin de la simulation')
  out()
  out('| Horizon | Verdict | Depuis | Tours appariés | Paliers |')
  out('|---|---|---|---:|---|')
  for (const row of finals) {
    out(
      `| ${String(row.metric).split('@')[1]} | ${row.verdict} | ${row.verdict === 'CONTINUE' ? '—' : new Date(String(row.since)).toISOString().slice(0, 10)} | ${row.rounds} | ${String(row.looks ?? '—').replace(/\|/g, '/')} |`
    )
  }
  const statuses = await query`
    select version, to_status, reason, decided_at from model_status_event
    where model_id = 'market.event.exposure_vol' order by decided_at
  `
  out()
  out('## Statut du modèle (journal de gouvernance)')
  out()
  for (const row of statuses) {
    out(
      `- ${new Date(String(row.decided_at)).toISOString().slice(0, 10)} \`market.event.exposure_vol@${row.version}\` → **${row.to_status}** (${row.reason})`
    )
  }
  if (reportPath) await writeFile(reportPath, `${lines.join('\n')}\n`)
} finally {
  await client.close()
}
