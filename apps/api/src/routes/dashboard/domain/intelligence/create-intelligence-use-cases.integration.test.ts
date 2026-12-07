/**
 * Decision cycle against a real PostgreSQL (TEST_DATABASE_URL), in a database
 * created for this run: the "latest decision" is global, so another run's
 * episodes must not be visible. Skipped without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { investmentsDecisionViewSchema } from '@finance-os/api-contract/intelligence'
import { createDbClient } from '@finance-os/db'
import { createDecisionRepository, type DecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository, type LedgerRepository } from '@finance-os/db/ledger'
import { runMigrations } from '@finance-os/db/migrate'
import { createGraphJournalRepository, createResearchRepository } from '@finance-os/db/research'
import {
  createIntelligenceUseCases,
  type IntelligenceUseCases,
} from './create-intelligence-use-cases'
import { createLabUseCases } from './lab'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `i${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_intel_${run}`

describe.skipIf(!baseUrl)('decision cycle against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let ledger: LedgerRepository
  let decision: DecisionRepository
  let useCases: IntelligenceUseCases
  // The ledger hides rows recorded after the decision's knowledge watermark,
  // so the decision clock runs after the real time the fixtures are recorded.
  const t0 = Date.now()
  const DAY = 86_400_000
  let clock = new Date(t0 + 60_000)
  let ids = 0

  const snapshot = async (input: { current: number; stock: number; observedAt: Date }) => {
    const { observedAt } = input
    await ledger.recordHoldingSnapshot({
      accountId: 'current',
      observedAt,
      availableAt: observedAt,
      source: 'powens',
      isComplete: true,
      includesCash: true,
      lines: [{ instrumentId: 'cash:EUR', quantity: String(input.current) }],
    })
    await ledger.recordHoldingSnapshot({
      accountId: 'cto',
      observedAt,
      availableAt: observedAt,
      source: 'ibkr',
      isComplete: true,
      lines: [
        {
          instrumentId: 'isin:FR0000120073',
          quantity: String(input.stock / 150),
          costBasis: '2000',
          costBasisCurrency: 'EUR',
        },
        { instrumentId: 'isin:IE00B4L5Y983', quantity: '300' },
      ],
    })
    await ledger.recordPrices([
      {
        instrumentId: 'isin:FR0000120073',
        priceType: 'CLOSE_RAW',
        priceAt: observedAt,
        value: '150',
        currency: 'EUR',
        source: 'ibkr',
        availableAt: observedAt,
      },
      {
        instrumentId: 'isin:IE00B4L5Y983',
        priceType: 'CLOSE_RAW',
        priceAt: observedAt,
        value: '100',
        currency: 'EUR',
        source: 'ibkr',
        availableAt: observedAt,
      },
    ])
  }

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    ledger = createLedgerRepository(client.db)
    decision = createDecisionRepository(client.db)

    await ledger.upsertAccount({
      id: 'current',
      wrapper: 'CURRENT',
      displayName: 'Compte courant',
      currency: 'EUR',
      source: 'powens',
    })
    await ledger.upsertAccount({
      id: 'cto',
      wrapper: 'CTO',
      displayName: 'Compte-titres',
      currency: 'EUR',
      source: 'ibkr',
    })
    await ledger.ensureInstrument({
      kind: 'cash',
      name: 'Euros',
      currency: 'EUR',
      source: 'manual',
      fallbackKey: 'EUR',
    })
    await ledger.ensureInstrument({
      kind: 'equity',
      name: 'Air Liquide',
      isin: 'FR0000120073',
      currency: 'EUR',
      source: 'ibkr',
    })
    await ledger.ensureInstrument({
      kind: 'etf',
      name: 'ETF actions monde',
      isin: 'IE00B4L5Y983',
      currency: 'EUR',
      source: 'ibkr',
    })
    await decision.recordHouseholdProfile({
      effectiveFrom: '2020-01-01',
      essentialMonthlySpend: '2000',
      monthlyNetIncome: '3500',
      incomeStability: 'stable',
      declaredBy: 'owner',
    })
    // 6 000 € cash = exactly the buffer; the single stock weighs 9 000 / 45 000 = 20 %.
    await snapshot({ current: 6_000, stock: 9_000, observedAt: new Date(t0 - DAY) })

    useCases = createIntelligenceUseCases({
      ledger,
      decision,
      research: createResearchRepository(client.db),
      graph: createGraphJournalRepository(client.db),
      listGoals: async () => [],
      evaluateRegulatoryStatus: async () => ({ venues: [], tokens: [] }),
      now: () => clock,
      newId: () => `${run}-${(ids += 1)}`,
      codeCommit: 'test',
    })
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('stores a hash-chained decision, raises a Flash and queues P1 notifications', async () => {
    const result = await useCases.runDecisionCycle({ cadence: 'monthly', requestId: 'req-1' })
    expect(result.status).toBe('appended')
    if (result.status !== 'appended') return
    const view = await useCases.getInvestmentsView()
    expect(result.flash.emitted).toBeGreaterThanOrEqual(1)
    // An ETF without a declared asset class is reported, never guessed.
    expect(view.dataQuality.issues).toContain('classe d’actif inconnue : ETF actions monde')

    expect(investmentsDecisionViewSchema.parse(view)).toEqual(view)
    expect(view.episode?.id).toBe(result.episodeId)
    const cto = view.accounts.find(account => account.accountId === 'cto')
    const reduce = cto?.recommendations.find(rec => rec.action === 'REDUCE')
    expect(reduce?.instrument?.id).toBe('isin:FR0000120073')
    // No trade history in the ledger: the labelled broker-cost approximation prices the sale.
    expect(reduce?.expectedImpact.taxEur ?? 0).toBeGreaterThan(0)
    expect(reduce?.why.join(' ')).toContain('Approximation')
    expect(view.flash.open.some(item => item.flashClass === 'RISK')).toBe(true)

    // Notifications carry no amount and no instrument name (P1).
    const outbox = await client.sql<{ channel: string; payload: { text: string } }[]>`
      select channel, payload from notification_outbox order by id
    `
    expect(outbox.map(row => row.channel).sort()).toEqual(['discord_flash', 'discord_monthly'])
    for (const row of outbox) {
      expect(row.payload.text).not.toMatch(/\d\s?€|Air Liquide|FR0000120073/)
    }

    const history = await useCases.listDecisionEpisodes({ limit: 10 })
    expect(history.chain).toEqual({ verified: true, checked: 1, problems: 0 })
  })

  it('does not append a daily episode when nothing the owner would be told changed', async () => {
    clock = new Date(t0 + DAY)
    const result = await useCases.runDecisionCycle({ cadence: 'daily', requestId: 'req-2' })
    expect(result.status).toBe('unchanged')
  })

  it('records the owner response and closes the matching Flash', async () => {
    const view = await useCases.getInvestmentsView()
    const target = view.accounts
      .flatMap(account => account.recommendations)
      .find(rec => rec.flash !== null)
    expect(target).toBeDefined()
    if (!target) return
    const recorded = await useCases.recordRecommendationResponse({
      recommendationId: target.id,
      body: { response: 'acknowledged' },
    })
    expect(recorded.ok).toBe(true)
    const after = await useCases.getInvestmentsView()
    const updated = after.accounts
      .flatMap(account => account.recommendations)
      .find(rec => rec.id === target.id)
    expect(updated?.status).toBe('acknowledged')
    expect(after.flash.open.some(item => item.title === target.summary)).toBe(false)
    expect(
      await useCases.recordRecommendationResponse({
        recommendationId: `${run}-missing`,
        body: { response: 'executed' },
      })
    ).toEqual({ ok: false, code: 'NOT_FOUND' })
  })

  it('withdraws an open recommendation once its condition is gone and keeps the chain valid', async () => {
    // The stock falls back under the cap and cash rises above the buffer.
    clock = new Date(t0 + 2 * DAY)
    await snapshot({ current: 9_000, stock: 2_400, observedAt: new Date(t0) })
    const result = await useCases.runDecisionCycle({ cadence: 'daily', requestId: 'req-3' })
    expect(result.status).toBe('appended')
    const view = await useCases.getInvestmentsView()
    expect(
      view.accounts.flatMap(account => account.recommendations).some(rec => rec.action === 'REDUCE')
    ).toBe(false)
    const history = await useCases.listDecisionEpisodes({ limit: 10 })
    expect(history.items).toHaveLength(2)
    expect(history.chain).toEqual({ verified: true, checked: 2, problems: 0 })
  })

  it('uses the owner classification from the next cycle on', async () => {
    const before = await useCases.listHeldInstruments()
    expect(before.items[0]).toMatchObject({
      instrumentId: 'isin:IE00B4L5Y983',
      assetClass: 'unclassified',
      source: 'inferred',
    })
    expect(
      await useCases.classifyInstrument({
        instrumentId: 'isin:IE00B4L5Y983',
        body: { assetClass: 'equity', isBroadIndex: true, peaEligible: false },
      })
    ).toMatchObject({ ok: true })
    const after = await useCases.listHeldInstruments()
    expect(after.items.find(item => item.instrumentId === 'isin:IE00B4L5Y983')).toMatchObject({
      assetClass: 'equity',
      source: 'owner',
    })
    clock = new Date(t0 + 3 * DAY)
    expect(
      (await useCases.runDecisionCycle({ cadence: 'manual', requestId: 'req-4' })).status
    ).toBe('appended')
    const view = await useCases.getInvestmentsView()
    expect(view.dataQuality.issues.some(issue => issue.includes('ETF actions monde'))).toBe(false)
    expect(
      await useCases.classifyInstrument({
        instrumentId: 'isin:XX0000000000',
        body: { assetClass: 'bond', isBroadIndex: true },
      })
    ).toEqual({ ok: false, code: 'NOT_FOUND' })
  })

  it('applies the household profile and the policy the owner approves', async () => {
    expect((await useCases.getSettings()).policy?.approvedBy).toBe('seed')
    await useCases.declareHousehold({
      essentialMonthlySpendEur: 2100,
      monthlyNetIncomeEur: 3500,
      incomeStability: 'stable',
      bufferMonthsOverride: null,
      riskTolerance: 'medium',
      maxDrawdownTolerance: 0.25,
      marginalTaxRate: 0.3,
      taxParts: 1,
      lepEligible: false,
    })
    await useCases.approvePolicy({
      coreTargets: { equity: 0.7, bond: 0.3 },
      bands: { equity: 0.05, bond: 0.05 },
      singleLineCap: 0.07,
      singleLineBand: 0.01,
      cryptoCap: 0.05,
      satelliteCap: 0,
      minActionGainEur: 20,
      rationale: 'Horizon long, part obligataire plus élevée',
    })
    const settings = await useCases.getSettings()
    expect(settings.household?.essentialMonthlySpendEur).toBe(2100)
    expect(settings.policy).toMatchObject({
      approvedBy: 'owner',
      coreTargets: { equity: 0.7, bond: 0.3 },
    })

    clock = new Date(t0 + 4 * DAY)
    expect(
      (await useCases.runDecisionCycle({ cadence: 'manual', requestId: 'req-5' })).status
    ).toBe('appended')
    const view = await useCases.getInvestmentsView()
    expect(view.provenance.policyApprovedBy).toBe('owner')
    expect(view.provenance.policyVersionId).not.toBeNull()
    expect(view.capital.bufferTargetEur).toBe(6300)
    expect(view.dataQuality.issues.some(issue => issue.includes('politique par défaut'))).toBe(
      false
    )
  })

  it('reports performance from the registries without claiming any edge', async () => {
    const performance = await useCases.getPerformance()
    expect(performance.edgeStatus).toBe('NO_DEMONSTRATED_EDGE')
    expect(performance.forecasting[0]?.comparison.rounds).toBe(0)
    expect(performance.decisions.episodes).toBeGreaterThanOrEqual(3)
    expect(performance.decisions.acknowledged).toBe(1)
  })

  it('scores lab hypotheses only once their date has come, isolated from the core', async () => {
    const lab = createLabUseCases({
      research: createResearchRepository(client.db),
      now: () => clock,
      newId: () => `${run}-lab-${(ids += 1)}`,
    })
    const resolvesOn = new Date(clock.getTime() + 10 * DAY).toISOString().slice(0, 10)
    const registered = await lab.registerHypothesis({
      title: 'Taux du livret',
      statement: 'Le taux du livret baisse à la prochaine révision.',
      falsification: 'Le taux publié est égal ou supérieur au taux actuel.',
      probability: 0.7,
      resolvesOn,
      resolutionCriterion: 'Taux publié au Journal officiel.',
    })
    expect(registered.ok).toBe(true)
    if (!registered.ok) return
    const body = { occurred: true, evidence: 'Publication officielle' }
    expect(await lab.resolveHypothesis({ hypothesisId: registered.hypothesisId, body })).toEqual({
      ok: false,
      code: 'TOO_EARLY',
    })
    clock = new Date(clock.getTime() + 11 * DAY)
    expect(await lab.resolveHypothesis({ hypothesisId: registered.hypothesisId, body })).toEqual({
      ok: true,
      brier: 0.09,
    })
    expect(await lab.resolveHypothesis({ hypothesisId: registered.hypothesisId, body })).toEqual({
      ok: false,
      code: 'ALREADY_RESOLVED',
    })
    const view = await lab.getLab()
    expect(
      view.hypotheses.find(item => item.hypothesisId === registered.hypothesisId)
    ).toMatchObject({
      status: 'supported',
      outcome: true,
      brier: 0.09,
      version: 2,
    })
    expect(view.calibration).toMatchObject({ resolved: 1, meanBrier: 0.09, referenceBrier: 0.25 })
    // The decision cycles logged their rejected candidates as discarded opportunities.
    expect(view.opportunities.every(item => item.disposition === 'discarded')).toBe(true)
  })

  it('reconciles a recommended trade with the ledger trade that executes it, once', async () => {
    clock = new Date(clock.getTime() + DAY)
    const recommendationId = `${run}-rec:BUY:cto:isin:FR0000120073`
    await decision.appendEpisode({
      id: `${run}-rec`,
      kind: 'cycle',
      trigger: { cadence: 'manual' },
      decidedAt: clock,
      knowledgeWatermark: clock,
      engineVersion: 'test',
      rules: [],
      inputs: {},
      candidates: [],
      decision: {},
      riskGate: {},
      dataQuality: {},
      recommendations: [
        {
          id: recommendationId,
          book: 'core',
          action: 'BUY',
          wrapper: 'CTO',
          accountId: 'cto',
          instrumentId: 'isin:FR0000120073',
          amountEur: '300',
          priority: 40,
          payload: {
            id: recommendationId,
            action: 'BUY',
            accountId: 'cto',
            instrument: { id: 'isin:FR0000120073', name: 'Air Liquide', isin: 'FR0000120073' },
            amountEur: 300,
            timing: { mode: 'now', notAfter: null, condition: null },
          },
        },
      ],
    })
    await ledger.recordTransactions([
      {
        sourceKey: `${run}:trade-1`,
        accountId: 'cto',
        instrumentId: 'isin:FR0000120073',
        kind: 'BUY',
        quantity: '2',
        unitPrice: '151',
        grossAmount: '-302',
        currency: 'EUR',
        occurredAt: new Date(clock.getTime() + 60_000),
        source: 'ibkr',
        availableAt: new Date(),
      },
    ])
    clock = new Date(clock.getTime() + DAY)
    const result = await useCases.runDecisionCycle({ cadence: 'manual', requestId: 'req-rec' })
    expect(result.reconciled).toBe(1)
    const stored = await decision.getEpisode(`${run}-rec`)
    expect(stored?.responses.map(row => [row.response, row.source, row.amountEur])).toEqual([
      ['executed', 'reconciliation', '302.0000000000'],
    ])
    const again = await useCases.runDecisionCycle({ cadence: 'daily', requestId: 'req-rec-2' })
    expect(again.reconciled).toBe(0)
  })

  it('raises a system notice when a stored decision no longer matches its hash', async () => {
    // Tamper through the audited maintenance escape, as an attacker with database access could.
    await client.sql.begin(async tx => {
      await tx.unsafe("set local finance_os.allow_ledger_mutation = 'on'")
      await tx.unsafe(
        `update decision_episode set decision = jsonb_set(decision, '{headline,text}', '"forged"') where id = (select id from decision_episode order by recorded_at limit 1)`
      )
    })
    clock = new Date(clock.getTime() + DAY)
    await useCases.runDecisionCycle({ cadence: 'daily', requestId: 'req-integrity' })
    await useCases.runDecisionCycle({ cadence: 'daily', requestId: 'req-integrity-2' })
    const notices = await client.sql<{ channel: string; payload: { text: string } }[]>`
      select channel, payload from notification_outbox where channel = 'discord_system'
    `
    expect(notices).toHaveLength(1)
    expect(notices[0]?.payload.text).toContain('anomalie')
    expect(notices[0]?.payload.text).not.toMatch(/\d\s?€|forged/)
    const history = await useCases.listDecisionEpisodes({ limit: 5 })
    expect(history.chain.verified).toBe(false)
  })

  it('keeps the household graph journal in step with the decisions, closing instead of deleting', async () => {
    const graph = createGraphJournalRepository(client.db)
    const current = await graph.assertionsAsOf({ knownAt: new Date(), partition: 'household' })
    const classOf = current.filter(
      row => row.subjectId === 'isin:IE00B4L5Y983' && row.predicate === 'HAS_ASSET_CLASS'
    )
    expect(classOf.map(row => [row.objectId, row.status, row.method]).sort()).toEqual([
      ['equity', 'VERIFIED_FACT', 'owner'],
      ['unclassified', 'OUTDATED', 'ledger'],
    ])
    expect(
      current.some(
        row =>
          row.subjectId === 'cto' &&
          row.predicate === 'HOLDS' &&
          row.objectId === 'isin:FR0000120073'
      )
    ).toBe(true)
    // Cash is not a graph entity.
    expect(current.some(row => row.objectId === 'cash:EUR')).toBe(false)
    expect(current.some(row => row.predicate === 'RECOMMENDS')).toBe(true)
  })

  it('prices the counterfactual of a past decision once its horizon has passed', async () => {
    // Prices 30 days after the first (monthly) decision: the stock rose from 150 to 160.
    const horizon = new Date(t0 + 60_000 + 30 * DAY)
    await ledger.recordPrices([
      {
        instrumentId: 'isin:FR0000120073',
        priceType: 'CLOSE_RAW',
        priceAt: horizon,
        value: '160',
        currency: 'EUR',
        source: 'ibkr',
        availableAt: new Date(),
      },
      {
        instrumentId: 'isin:IE00B4L5Y983',
        priceType: 'CLOSE_RAW',
        priceAt: horizon,
        value: '100',
        currency: 'EUR',
        source: 'ibkr',
        availableAt: new Date(),
      },
    ])
    clock = new Date(t0 + 40 * DAY)
    const performance = await useCases.getPerformance()
    // Doing nothing: 60 × 160 + 300 × 100 = 39 600 €. Following the 5 400 € reduction at 150 €:
    // 24 × 160 + 5 400 + 30 000 = 39 240 €, so following cost 360 € on this horizon.
    expect(
      performance.counterfactuals.some(
        row => row.deltaEur === -360 && row.coverage === 1 && row.tradesApplied === 1
      )
    ).toBe(true)
  })
})
