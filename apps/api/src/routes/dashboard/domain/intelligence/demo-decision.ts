import type {
  DecisionEpisodeListDto,
  DecisionSettingsDto,
  FlashListDto,
  HeldInstrumentListDto,
  InvestmentsDecisionView,
  LabViewDto,
  MonthlyReportDto,
  PerformanceViewDto,
} from '@finance-os/api-contract/intelligence'
import { computeEpisodeHash } from '@finance-os/db/decision'
import { canonicalJson, sha256Hex } from '@finance-os/db/ledger'
import {
  createSaleTaxEstimator,
  runCoreDecision,
  type DecisionHolding,
  type DecisionInput,
  type SaleTaxContext,
} from '@finance-os/finance-engine/decision'
import { applyMetaDecision } from '@finance-os/finance-engine/decision/meta-engine'
import {
  comparisonScale,
  forecastEwmaResiduals,
  forecastTrailingQuantiles,
  HOUSEHOLD_FLOW_MODELS,
  scoreQuantileForecast,
} from '@finance-os/finance-engine/forecast'
import { demoMetaDecision, getDemoAlphaSections, getDemoMonthlyContext } from './demo-alpha'
import { createDemoGraphExplorer, createDemoGraphJournal } from './demo-graph'
import {
  decisionFingerprintMaterial,
  fromEpisodeRows,
  isActionable,
  subjectOf,
  toEpisodeRecord,
  withdrawnRecommendations,
  type StoredDecision,
} from './episode-record'
import { decideFlash, summarizeFlash, type RecentFlash } from './flash-policy'
import { LAB_ISOLATION } from './lab'
import { buildMonthlyReport, previousMonthOf } from './monthly-report'
import {
  buildPerformanceView,
  householdFlowPerformance,
  type ForecastRow,
  type ResolvedRow,
} from './performance'
import { toFlashItem, toFlashList, toInvestmentsView, type FlashRow } from './view'

/**
 * Deterministic demo of the decision system: two fictional monthly episodes
 * computed by the real engine, tax module and Flash policy, with no database,
 * provider or clock. Names, venues and the stablecoin are fictional so the
 * demo makes no claim about a real company or token.
 */

const rule = <T>(value: T) => ({ value, stale: false, source: 'démo' })

type DemoMonth = {
  id: string
  asOf: string
  decidedAt: string
  current: number
  pea: number
  stock: number
  btc: number
}

const SEPTEMBER: DemoMonth = {
  id: 'demo-2026-09',
  asOf: '2026-09-01',
  decidedAt: '2026-09-01T06:00:00.000Z',
  current: 3_100,
  pea: 36_500,
  stock: 7_400,
  btc: 4_900,
}

const OCTOBER: DemoMonth = {
  id: 'demo-2026-10',
  asOf: '2026-10-01',
  decidedAt: '2026-10-01T06:00:00.000Z',
  current: 5_200,
  pea: 38_000,
  stock: 6_900,
  btc: 3_800,
}

const holding = (
  month: DemoMonth,
  line: Omit<DecisionHolding, 'priceAsOf' | 'isin' | 'unitPriceEur' | 'valueEur'> & {
    valueEur: number
  }
): DecisionHolding => ({
  ...line,
  isin: null,
  unitPriceEur: line.quantity > 0 ? line.valueEur / line.quantity : null,
  priceAsOf: month.asOf,
})

const demoInput = (month: DemoMonth): DecisionInput => ({
  asOf: month.asOf,
  decidedAt: month.decidedAt,
  knowledgeWatermark: month.decidedAt,
  accounts: [
    {
      id: 'demo-current',
      wrapper: 'CURRENT',
      displayName: 'Compte courant',
      venueId: null,
      openedAt: null,
      humanExecutionOnly: true,
    },
    {
      id: 'demo-livret-a',
      wrapper: 'LIVRET_A',
      displayName: 'Livret A',
      venueId: null,
      openedAt: null,
      humanExecutionOnly: true,
    },
    {
      id: 'demo-pea',
      wrapper: 'PEA',
      displayName: 'PEA',
      venueId: 'demo-broker-a',
      openedAt: '2019-04-15',
      humanExecutionOnly: true,
    },
    {
      id: 'demo-cto',
      wrapper: 'CTO',
      displayName: 'Compte-titres',
      venueId: 'demo-broker-b',
      openedAt: '2022-01-10',
      humanExecutionOnly: true,
    },
    {
      id: 'demo-crypto',
      wrapper: 'CRYPTO',
      displayName: 'Portefeuille crypto',
      venueId: 'demo-platform-c',
      openedAt: null,
      humanExecutionOnly: true,
    },
  ],
  holdings: [
    holding(month, {
      accountId: 'demo-crypto',
      instrumentId: 'crypto:BTC',
      name: 'Bitcoin',
      assetClass: 'crypto',
      isBroadIndex: false,
      peaEligible: false,
      quantity: 0.05,
      valueEur: month.btc,
      costBasisEur: 1_500,
    }),
    holding(month, {
      accountId: 'demo-crypto',
      instrumentId: 'crypto:USDX',
      name: 'Stablecoin USDX (fictif)',
      assetClass: 'stablecoin',
      isBroadIndex: false,
      peaEligible: false,
      quantity: 900,
      valueEur: 900,
      costBasisEur: 900,
    }),
    holding(month, {
      accountId: 'demo-cto',
      instrumentId: 'demo:etf-bonds-eur',
      name: 'ETF obligations zone euro',
      assetClass: 'bond',
      isBroadIndex: true,
      peaEligible: false,
      quantity: 80,
      valueEur: 8_000,
      costBasisEur: 7_840,
    }),
    holding(month, {
      accountId: 'demo-cto',
      instrumentId: 'demo:stock-a',
      name: 'Action A',
      assetClass: 'equity',
      isBroadIndex: false,
      peaEligible: true,
      quantity: 60,
      valueEur: month.stock,
      costBasisEur: 5_200,
    }),
    holding(month, {
      accountId: 'demo-current',
      instrumentId: 'cash:EUR',
      name: 'Euros',
      assetClass: 'cash',
      isBroadIndex: false,
      peaEligible: null,
      quantity: month.current,
      valueEur: month.current,
      costBasisEur: month.current,
    }),
    holding(month, {
      accountId: 'demo-livret-a',
      instrumentId: 'cash:EUR',
      name: 'Euros',
      assetClass: 'cash',
      isBroadIndex: false,
      peaEligible: null,
      quantity: 9_000,
      valueEur: 9_000,
      costBasisEur: 9_000,
    }),
    holding(month, {
      accountId: 'demo-pea',
      instrumentId: 'demo:etf-world',
      name: 'ETF actions monde (éligible PEA)',
      assetClass: 'equity',
      isBroadIndex: true,
      peaEligible: true,
      quantity: 950,
      valueEur: month.pea,
      costBasisEur: 30_400,
    }),
  ],
  household: {
    essentialMonthlySpendEur: 2_200,
    monthlyNetIncomeEur: 3_600,
    incomeStability: 'stable',
    bufferMonthsOverride: null,
    maxDrawdownTolerance: 0.25,
    marginalTaxRate: 0.3,
    lepEligible: false,
  },
  goals: [],
  policy: {
    id: null,
    coreTargets: { equity: 0.8, bond: 0.2 },
    bands: { equity: 0.05, bond: 0.05 },
    singleLineCap: 0.07,
    singleLineBand: 0.01,
    cryptoCap: 0.05,
    satelliteCap: 0,
    minActionGainEur: 20,
    approvedBy: 'owner',
  },
  rules: {
    livretARate: rule(0.015),
    lddsRate: rule(0.015),
    lepRate: rule(0.025),
    livretACap: rule(22_950),
    lddsCap: rule(12_000),
    lepCap: rule(10_000),
    peaCap: rule(150_000),
    pfuRate: rule(0.314),
    cryptoFlatRate: rule(0.314),
    deadlines: [
      {
        key: 'demo.stablecoin_transition',
        date: '2026-12-31',
        label: 'Fin de la période transitoire (fictive)',
      },
    ],
    regulatedRatesNextRevision: '2027-02-01',
  },
  venues: [
    {
      id: 'demo-broker-a',
      name: 'Courtier A (fictif)',
      authorization: 'authorized',
      evidence: 'registre fictif',
    },
    {
      id: 'demo-broker-b',
      name: 'Courtier B (fictif)',
      authorization: 'authorized',
      evidence: 'registre fictif',
    },
    {
      id: 'demo-platform-c',
      name: 'Plateforme C (fictive)',
      authorization: 'authorized',
      evidence: 'registre fictif',
    },
  ],
  tokens: [
    {
      symbol: 'USDX',
      status: 'not_authorized',
      evidence: 'absent du registre fictif des jetons autorisés',
    },
  ],
  dataQuality: { holdingsObservedAt: {}, priceMaxAgeDays: 5, issues: [] },
  monthlyContributionEur: 800,
})

const demoTaxContext = (month: DemoMonth): SaleTaxContext => ({
  ctoTrades: [
    {
      id: 'demo-t1',
      side: 'BUY',
      instrumentId: 'demo:stock-a',
      accountId: 'demo-cto',
      date: '2024-03-12',
      quantity: 40,
      unitPrice: 80,
      currency: 'EUR',
      grossAmountEur: 3_200,
      feesEur: 0,
    },
    {
      id: 'demo-t2',
      side: 'BUY',
      instrumentId: 'demo:etf-bonds-eur',
      accountId: 'demo-cto',
      date: '2024-05-02',
      quantity: 80,
      unitPrice: 98,
      currency: 'EUR',
      grossAmountEur: 7_840,
      feesEur: 0,
    },
    {
      id: 'demo-t3',
      side: 'BUY',
      instrumentId: 'demo:stock-a',
      accountId: 'demo-cto',
      date: '2025-02-20',
      quantity: 20,
      unitPrice: 100,
      currency: 'EUR',
      grossAmountEur: 2_000,
      feesEur: 0,
    },
  ],
  ctoLossCarryForwards: [],
  cryptoEvents: [
    { kind: 'ACQUISITION', id: 'demo-c1', date: '2023-11-05', amountPaidEur: 1_500 },
    { kind: 'ACQUISITION', id: 'demo-c2', date: '2024-04-01', amountPaidEur: 900 },
  ],
  cryptoOpeningAcquisitionPriceEur: null,
  cryptoPortfolioValueEur: month.btc + 900,
  pfuRate: 0.314,
})

type DemoEpisode = {
  stored: StoredDecision
  flash: FlashRow[]
}

const buildDemo = () => {
  const episodes: DemoEpisode[] = []
  const flashHistory: FlashRow[] = []
  const graph = createDemoGraphJournal()
  let prevHash: string | null = null
  let previous: StoredDecision | null = null
  for (const month of [SEPTEMBER, OCTOBER]) {
    const input = demoInput(month)
    const core = runCoreDecision(input, {
      estimateSaleTax: createSaleTaxEstimator(demoTaxContext(month)),
    })
    // September was decided by the Wealth Core alone; from October the meta
    // engine compares every candidate with doing nothing, as a real cycle does.
    const market = month === OCTOBER ? demoMetaDecision(input, core) : null
    const output = market ? applyMetaDecision(core, market.meta, input.asOf) : core
    const withdrawn = withdrawnRecommendations(previous, output)
    const record = toEpisodeRecord({
      id: month.id,
      kind: 'cycle',
      trigger: { cadence: 'monthly', requestId: 'demo' },
      input,
      output,
      rules: [],
      householdProfileVersionId: null,
      codeCommit: null,
      withdrawn,
      fingerprint: sha256Hex(canonicalJson(decisionFingerprintMaterial(output))),
      taxRuleSetId: null,
      ...(market
        ? { meta: { ...market.meta, forecastIds: market.forecastIds, context: market.context } }
        : {}),
    })
    const hash = computeEpisodeHash(record, prevHash)
    // The September purchase in the PEA was reported as done.
    const responses =
      month === SEPTEMBER
        ? record.recommendations
            .filter(rec => rec.action === 'BUY' && rec.wrapper === 'PEA')
            .map(rec => ({
              recommendationId: rec.id,
              response: 'executed',
              recordedAt: new Date('2026-09-03T18:20:00.000Z'),
            }))
        : []
    // Same read path as a stored episode.
    const stored = fromEpisodeRows(
      {
        id: record.id,
        hash,
        kind: record.kind,
        decidedAt: record.decidedAt,
        knowledgeWatermark: record.knowledgeWatermark,
        policyVersionId: null,
        rules: record.rules,
        inputs: record.inputs,
        decision: record.decision,
        candidates: record.candidates,
        riskGate: record.riskGate,
        dataQuality: record.dataQuality,
      },
      record.recommendations,
      responses
    )
    const recommendations = stored.recommendations
    graph.recordDecision({
      episodeId: month.id,
      at: new Date(month.decidedAt),
      decision: input,
      recommendations,
    })

    const now = new Date(month.decidedAt)
    const recent: RecentFlash[] = [...flashHistory]
    const flash: FlashRow[] = []
    const raise = (row: Omit<FlashRow, 'state' | 'suppressionReason' | 'createdAt'>) => {
      const verdict = decideFlash({
        flashClass: row.flashClass,
        dedupeKey: row.dedupeKey,
        now,
        recent,
      })
      flash.push({
        ...row,
        state: verdict.state,
        suppressionReason: verdict.reason,
        createdAt: now,
      })
      recent.unshift({
        dedupeKey: row.dedupeKey,
        flashClass: row.flashClass,
        state: verdict.state,
        createdAt: now,
      })
    }
    for (const rec of recommendations) {
      if (!rec.flash || !isActionable(rec)) continue
      raise({
        id: `demo-flash-${month.id}-${subjectOf(rec.id, month.id)}`,
        episodeId: month.id,
        dedupeKey: rec.flash.dedupeKey,
        flashClass: rec.flash.flashClass,
        severity: rec.flash.severity,
        payload: { recommendationId: rec.id, summary: rec.summary },
        deadline: rec.flash.deadline ? new Date(`${rec.flash.deadline}T23:59:59.000Z`) : null,
      })
    }
    // Only a withdrawn recommendation that had interrupted the owner is cancelled.
    const flashed = new Set(
      flashHistory
        .filter(row => row.state === 'emitted')
        .map(row => String(row.payload.recommendationId))
    )
    for (const item of withdrawn.filter(entry => flashed.has(entry.recommendationId))) {
      raise({
        id: `demo-flash-${month.id}-cancel-${subjectOf(item.recommendationId, previous?.episode.id ?? '')}`,
        episodeId: month.id,
        dedupeKey: `cancel:${item.recommendationId}`,
        flashClass: 'CANCEL',
        severity: 'important',
        payload: { recommendationId: item.recommendationId, summary: `Annulé : ${item.summary}` },
        deadline: null,
      })
    }
    flashHistory.unshift(...flash.reverse())
    episodes.push({ stored, flash })
    prevHash = hash
    previous = stored
  }
  return { episodes, flashHistory, graph: { rows: graph.rows(), sources: graph.sources() } }
}

let cached: ReturnType<typeof buildDemo> | null = null
const demo = () => {
  cached ??= buildDemo()
  return cached
}

const demoNow = () => new Date(OCTOBER.decidedAt)

/** The demo's stored episodes, oldest first, as the journal returns them (for tests and fakes). */
export const getDemoStoredDecisions = (): StoredDecision[] =>
  demo().episodes.map(item => item.stored)

const demoFlashSummary = (episodeId?: string): InvestmentsDecisionView['flash'] => {
  const { flashHistory } = demo()
  const summary = summarizeFlash(flashHistory, demoNow())
  return {
    open: summary.open
      .filter(row => episodeId === undefined || row.episodeId === episodeId)
      .map(toFlashItem),
    budgetUsedThisMonth: summary.budgetUsedThisMonth,
    budgetMonthly: summary.budgetMonthly,
  }
}

export const getDemoInvestmentsView = (): InvestmentsDecisionView => {
  const latest = demo().episodes.at(-1)
  if (!latest) throw new Error('demo decision has no episode')
  return toInvestmentsView({
    mode: 'demo',
    stored: latest.stored,
    flash: demoFlashSummary(),
    today: OCTOBER.asOf,
  })
}

export const getDemoEpisodeView = (episodeId: string): InvestmentsDecisionView | null => {
  const episode = demo().episodes.find(item => item.stored.episode.id === episodeId)
  if (!episode) return null
  return toInvestmentsView({
    mode: 'demo',
    stored: episode.stored,
    flash: demoFlashSummary(episodeId),
    today: OCTOBER.asOf,
  })
}

export const getDemoEpisodeList = (limit: number): DecisionEpisodeListDto => {
  const episodes = demo().episodes
  return {
    mode: 'demo',
    items: [...episodes]
      .reverse()
      .slice(0, limit)
      .map(({ stored }) => ({
        id: stored.episode.id,
        kind: stored.episode.kind,
        decidedAt: stored.episode.decidedAt.toISOString(),
        verdict: stored.episode.decision.headline.verdict,
        headline: stored.episode.decision.headline.text,
        recommendationCount: stored.recommendations.length,
        hash: stored.episode.hash,
      })),
    chain: { verified: true, checked: episodes.length, problems: 0 },
  }
}

export const getDemoFlashList = (): FlashListDto =>
  toFlashList({ mode: 'demo', rows: demo().flashHistory, now: demoNow() })

export const getDemoHeldInstruments = (): HeldInstrumentListDto => {
  const input = demoInput(OCTOBER)
  const byInstrument = new Map<string, DecisionHolding[]>()
  for (const holding of input.holdings) {
    if (holding.assetClass === 'cash') continue
    byInstrument.set(holding.instrumentId, [
      ...(byInstrument.get(holding.instrumentId) ?? []),
      holding,
    ])
  }
  return {
    mode: 'demo',
    items: [...byInstrument.values()]
      .map(holdings => {
        const [first] = holdings as [DecisionHolding, ...DecisionHolding[]]
        return {
          instrumentId: first.instrumentId,
          name: first.name,
          isin: first.isin,
          kind: first.isBroadIndex ? 'etf' : first.assetClass,
          assetClass:
            first.assetClass === 'unclassified' ? ('unclassified' as const) : first.assetClass,
          isBroadIndex: first.isBroadIndex,
          peaEligible: first.peaEligible,
          source: 'owner' as const,
          accountIds: holdings.map(holding => holding.accountId).sort(),
        }
      })
      .sort((left, right) => left.name.localeCompare(right.name)),
  }
}

export const getDemoSettings = (): DecisionSettingsDto => {
  const { household, policy } = demoInput(OCTOBER)
  return {
    mode: 'demo',
    household: {
      effectiveFrom: '2026-01-01',
      declaredBy: 'owner',
      essentialMonthlySpendEur: household.essentialMonthlySpendEur ?? 0,
      monthlyNetIncomeEur: household.monthlyNetIncomeEur,
      incomeStability: household.incomeStability ?? 'stable',
      bufferMonthsOverride: household.bufferMonthsOverride,
      riskTolerance: 'medium',
      maxDrawdownTolerance: household.maxDrawdownTolerance,
      marginalTaxRate: household.marginalTaxRate,
      taxParts: 1,
      lepEligible: household.lepEligible,
    },
    policy: {
      coreTargets: { equity: 0.8, bond: 0.2 },
      bands: { equity: 0.05, bond: 0.05 },
      singleLineCap: policy.singleLineCap,
      singleLineBand: policy.singleLineBand,
      cryptoCap: policy.cryptoCap,
      satelliteCap: 0,
      minActionGainEur: policy.minActionGainEur,
      rationale: 'Politique fictive de démonstration : 80 % actions, 20 % obligations.',
      effectiveFrom: '2026-01-01',
      approvedBy: 'owner',
    },
  }
}

/**
 * Fictional household outflows, run month by month through the same two
 * models, scoring and sequential test as the real registry.
 */
export const getDemoPerformance = (): PerformanceViewDto => {
  const series = Array.from({ length: 30 }, (_, index) => ({
    month: `${2024 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`,
    total: 2_100 + ((index * 37) % 11) * 45 + (index % 12 === 11 ? 600 : 0),
  }))
  const forecasts: ForecastRow[] = []
  const resolved: ResolvedRow[] = []
  for (let index = 18; index < series.length; index += 1) {
    const point = series[index]
    if (!point) continue
    const history = series.slice(0, index)
    const reference = forecastTrailingQuantiles(history)
    const challenger = forecastEwmaResiduals(history)
    const referenceId = `demo:reference:${point.month}`
    const scaleEur = reference.status === 'issued' ? comparisonScale(reference.quantiles) : null
    for (const [model, forecast, id, baseline] of [
      [HOUSEHOLD_FLOW_MODELS.reference, reference, referenceId, null],
      [HOUSEHOLD_FLOW_MODELS.challenger, challenger, `demo:challenger:${point.month}`, referenceId],
    ] as const) {
      const issued = forecast.status === 'issued'
      forecasts.push({
        id,
        modelId: model.modelId,
        modelVersion: model.version,
        status: forecast.status,
        target: { month: point.month, scaleEur },
        distribution: issued
          ? { kind: 'quantiles', levels: forecast.levels, values: forecast.quantiles }
          : { kind: 'quantiles', levels: [], values: [] },
        baselineForecastId: baseline,
      })
      resolved.push({
        id,
        outcome: { value: point.total },
        scores: issued
          ? scoreQuantileForecast({
              levels: forecast.levels,
              quantiles: forecast.quantiles,
              outcome: point.total,
            })
          : {},
      })
    }
  }
  return buildPerformanceView({
    mode: 'demo',
    forecasting: [
      householdFlowPerformance({
        forecasts,
        resolved,
        models: [HOUSEHOLD_FLOW_MODELS.reference, HOUSEHOLD_FLOW_MODELS.challenger].map(model => ({
          modelId: model.modelId,
          version: model.version,
          kind: model.kind,
          hypothesis: model.hypothesis,
          status: model.kind === 'reference' ? 'champion' : 'shadow',
        })),
      }),
    ],
    alpha: getDemoAlphaSections(),
    adherence: { episodes: 2, actionableRecommendations: 9, responses: { executed: 1 } },
  })
}

/** Fictional lab content; the rejected candidates come from the demo decisions themselves. */
export const getDemoLab = (): LabViewDto => ({
  mode: 'demo',
  isolation: LAB_ISOLATION,
  hypotheses: [
    {
      hypothesisId: 'demo-h1',
      version: 2,
      title: 'Taux du Livret A (fictif)',
      statement: 'Le taux fictif du livret baisse à la prochaine révision.',
      falsification: 'Le taux publié à la révision est égal ou supérieur au taux actuel.',
      status: 'supported',
      probability: 0.7,
      resolvesOn: '2026-08-01',
      outcome: true,
      brier: 0.09,
    },
    {
      hypothesisId: 'demo-h2',
      version: 1,
      title: 'Stablecoin fictif USDX',
      statement:
        'L’émetteur fictif d’USDX obtient une autorisation avant la fin de la période transitoire.',
      falsification: 'Le registre fictif ne liste toujours pas USDX à la date limite.',
      status: 'testing',
      probability: 0.2,
      resolvesOn: '2026-12-31',
      outcome: null,
      brier: null,
    },
  ],
  calibration: { resolved: 1, meanBrier: 0.09, referenceBrier: 0.25 },
  theses: [
    {
      thesisId: 'demo-t1',
      version: 1,
      book: 'research',
      subject: 'Plateformes crypto fictives',
      claim:
        'La concentration des plateformes autorisées réduit les frais de conversion d’ici un an.',
      assumptions: ['Les autorisations se poursuivent au rythme actuel.'],
      invalidation: ['Moins de trois plateformes fictives autorisées au prochain relevé.'],
      catalysts: [{ date: '2026-12-31', label: 'Fin de la période transitoire (fictive)' }],
      evidenceFor: ['Deux plateformes fictives autorisées ce trimestre.'],
      evidenceAgainst: ['Les frais affichés n’ont pas baissé depuis six mois.'],
      status: 'ACTIVE',
      reviewBy: '2027-01-15',
    },
  ],
  opportunities: demo()
    .episodes.flatMap(({ stored }) =>
      stored.episode.candidates
        .map((candidate, index) => ({ candidate, index }))
        .filter(({ candidate }) => !candidate.accepted)
        .map(({ candidate, index }) => ({
          id: `${stored.episode.id}:candidate:${index}`,
          detectedAt: stored.episode.decidedAt.toISOString(),
          scanner: 'core_candidates',
          subject: candidate.subject,
          disposition: 'discarded' as const,
          reason: candidate.reason,
        }))
    )
    .reverse(),
})

export const getDemoMonthlyReport = (month: string): MonthlyReportDto => {
  const episodes = demo().episodes.map(item => item.stored)
  const current =
    episodes.find(item => item.episode.decidedAt.toISOString().slice(0, 7) === month) ?? null
  const previous =
    episodes.find(
      item => item.episode.decidedAt.toISOString().slice(0, 7) === previousMonthOf(month)
    ) ?? null
  return buildMonthlyReport({
    mode: 'demo',
    month,
    current,
    previous,
    context: getDemoMonthlyContext(),
  })
}

export const DEMO_REPORT_MONTH = OCTOBER.asOf.slice(0, 7)

/** The demo graph explorer, read "now" one hour after the October decision was stated. */
export const getDemoGraphExplorer = () =>
  createDemoGraphExplorer({
    ...demo().graph,
    now: new Date(Date.parse(OCTOBER.decidedAt) + 60 * 60 * 1000),
  })
