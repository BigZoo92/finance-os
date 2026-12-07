import type {
  DecisionEpisodeListDto,
  DecisionSettingsDto,
  FlashListDto,
  HeldInstrumentListDto,
  HouseholdProfileInputDto,
  InstrumentClassificationInputDto,
  InvestmentsDecisionView,
  MonthlyReportDto,
  OwnerResponseInputDto,
  PerformanceViewDto,
  PolicyInputDto,
} from '@finance-os/api-contract/intelligence'
import type { AlphaRepository } from '@finance-os/db/alpha'
import type { DecisionRepository } from '@finance-os/db/decision'
import { canonicalJson, sha256Hex } from '@finance-os/db/ledger'
import type { LedgerRepository } from '@finance-os/db/ledger'
import type { GraphJournalRepository, ResearchRepository } from '@finance-os/db/research'
import {
  createSaleTaxEstimator,
  evaluateCounterfactual,
  runCoreDecision,
  type DecisionGoal,
  type DecisionInput,
  type DecisionOutput,
  type Recommendation,
  type SaleTaxContext,
} from '@finance-os/finance-engine/decision'
import {
  applyMetaDecision,
  DECISION_HORIZONS,
} from '@finance-os/finance-engine/decision/meta-engine'
import { FRENCH_TAX_RULES_2026 } from '@finance-os/finance-engine/tax'
import {
  buildDecisionInput,
  resolveInstrumentClassification,
  SEED_POLICY,
  type BuildDecisionInputDeps,
} from './build-decision-input'
import { buildSaleTaxContext } from './build-sale-tax-context'
import {
  decisionFingerprintMaterial,
  fromEpisodeRows,
  isActionable,
  toEpisodeRecord,
  withdrawnRecommendations,
  type StoredDecision,
} from './episode-record'
import {
  decideFlash,
  flashNotificationText,
  monthlyNotificationText,
  quietHoursRelease,
  summarizeFlash,
  type RecentFlash,
} from './flash-policy'
import {
  buildHouseholdAssertions,
  householdFactsFromDecision,
  openManagedStatements,
} from './graph-journal'
import type { MarketIntelligence, MarketIntelligenceResult } from './market-intelligence'
import { buildMonthlyReport, pickMonthEpisode, previousMonthOf } from './monthly-report'
import {
  buildNarrativePrompt,
  formatNarrative,
  NARRATIVE_SCHEMA,
  verifyNarrative,
  type NarrativeOutput,
} from './narrative'
import { buildPerformanceView, householdFlowPerformance } from './performance'
import {
  alphaEvidence,
  calibrationSummary,
  counterfactualPortfolio,
  forecastStandings,
  gatesCollecting,
  MARKET_SCORE_WINDOW_DAYS,
  marketForecastScores,
  researchView,
  leadingScoreboard,
  shadowDecisionSummary,
  type CounterfactualRunRow,
  type RegisteredModelRow,
} from './performance-alpha'
import { matchRecommendations } from './reconciliation'
import {
  emptyInvestmentsView,
  toFlashItem,
  toFlashList,
  toInvestmentsView,
  type FlashRow,
} from './view'

/**
 * Decision cycle orchestration (docs/finance-os-intelligence/05 §11, 07 §5):
 * ledger snapshot → deterministic engine → hash-chained episode → Flash and
 * notification outbox. Every surface reads the stored episode; no channel
 * computes its own recommendation.
 */

export type DecisionCadence = 'monthly' | 'daily' | 'manual'

export type IntelligenceUseCasesDeps = {
  ledger: Pick<
    LedgerRepository,
    | 'listAccounts'
    | 'holdingsAsOf'
    | 'pricesAsOf'
    | 'fxRateAsOf'
    | 'getInstruments'
    | 'classificationsAsOf'
    | 'recordClassification'
    | 'transactionsAsOf'
  >
  decision: Pick<
    DecisionRepository,
    | 'rulesInForce'
    | 'policyAsOf'
    | 'householdProfileAsOf'
    | 'listVenues'
    | 'appendEpisode'
    | 'getEpisode'
    | 'getRecommendation'
    | 'listEpisodes'
    | 'verifyEpisodeChain'
    | 'recordOwnerResponse'
    | 'recordFlash'
    | 'transitionFlash'
    | 'listFlashSince'
    | 'enqueueNotification'
    | 'recordHouseholdProfile'
    | 'recordPolicy'
    | 'adherenceSummary'
    | 'recordNarrative'
  >
  graph: Pick<GraphJournalRepository, 'recordEpisode' | 'assert' | 'assertionsAsOf'>
  research: Pick<
    ResearchRepository,
    'listForecasts' | 'resolvedForecasts' | 'listModels' | 'recordOpportunity'
  >
  listGoals: () => Promise<DecisionGoal[]>
  evaluateRegulatoryStatus: BuildDecisionInputDeps['evaluateRegulatoryStatus']
  buildSaleTaxContext?: (input: {
    decision: Parameters<typeof buildSaleTaxContext>[1]['decision']
    asOf: Date
    knownAt: Date
  }) => Promise<SaleTaxContext>
  now: () => Date
  newId: () => string
  codeCommit: string | null
  /**
   * Meta decision engine over the Wealth Core (forecasts, scenarios, after-tax
   * comparison with doing nothing); absent or failing = the core decides alone.
   */
  marketIntelligence?: MarketIntelligence
  /**
   * Alpha laboratory: where the meta engine's rejected candidates are kept as
   * shadow decisions, and the registries the performance view and the monthly
   * report read (forecast scores, gates, regime, counterfactual runs).
   */
  alpha?: Pick<
    AlphaRepository,
    | 'recordShadowDecisions'
    | 'marketForecastCounts'
    | 'resolvedMarketScores'
    | 'listRegistrations'
    | 'latestVerdicts'
    | 'researchCounts'
    | 'latestRegimeState'
    | 'shadowSummary'
    | 'shadowOutcomes'
    | 'latestCounterfactualRuns'
  >
  /** Language model used only to explain stored decisions; absent = feature off. */
  narrator?: (input: {
    systemPrompt: string
    userPrompt: string
    schema: typeof NARRATIVE_SCHEMA
  }) => Promise<{ output: NarrativeOutput; model: string }>
}

export type DecisionCycleResult =
  | {
      status: 'appended'
      episodeId: string
      hash: string
      verdict: DecisionOutput['headline']['verdict']
      recommendations: number
      withdrawn: number
      flash: { emitted: number; suppressed: number }
      notifications: number
      reconciled: number
    }
  | { status: 'unchanged'; episodeId: string; reconciled: number }

const FLASH_LOOKBACK_DAYS = 45
const DAY_MS = 86_400_000

const RESPONSE_TO_FLASH_STATE = {
  executed: 'acted',
  modified: 'acted',
  not_followed: 'ignored',
  acknowledged: 'acknowledged',
} as const

const asFlashRow = (row: Awaited<ReturnType<DecisionRepository['listFlashSince']>>[number]) =>
  row satisfies FlashRow

export const createIntelligenceUseCases = (deps: IntelligenceUseCasesDeps) => {
  const taxContextOf =
    deps.buildSaleTaxContext ??
    ((input: Parameters<typeof buildSaleTaxContext>[1]) => buildSaleTaxContext(deps, input))

  const recentFlash = async (now: Date) =>
    (
      await deps.decision.listFlashSince(new Date(now.getTime() - FLASH_LOOKBACK_DAYS * DAY_MS))
    ).map(asFlashRow)

  const flashSummary = (rows: FlashRow[], now: Date): InvestmentsDecisionView['flash'] => {
    const summary = summarizeFlash(rows, now)
    return {
      open: summary.open.map(toFlashItem),
      budgetUsedThisMonth: summary.budgetUsedThisMonth,
      budgetMonthly: summary.budgetMonthly,
    }
  }

  const latestCycleId = async () =>
    (await deps.decision.listEpisodes({ limit: 1, kind: 'cycle' }))[0]?.id ?? null

  const loadStored = async (episodeId: string): Promise<StoredDecision | null> => {
    const stored = await deps.decision.getEpisode(episodeId)
    if (!stored) return null
    const narrative = stored.narratives
      .filter(row => row.numbersVerified)
      .sort((left, right) => left.recordedAt.getTime() - right.recordedAt.getTime())
      .at(-1)
    return {
      ...fromEpisodeRows(
        stored.episode,
        stored.recommendations,
        stored.responses.map(response => ({
          recommendationId: response.recommendationId,
          response: response.response,
          recordedAt: response.recordedAt,
        }))
      ),
      narrative: narrative
        ? { text: narrative.text, producer: narrative.producer, model: narrative.model }
        : null,
    }
  }

  /**
   * Trades that appeared in the ledger since the last decisions are matched
   * with the recommendations they execute, recorded as reconciliation facts.
   */
  const reconcileRecentRecommendations = async (now: Date) => {
    const recent = await deps.decision.listEpisodes({ limit: 3, kind: 'cycle' })
    const episodes = (
      await Promise.all(recent.map(item => deps.decision.getEpisode(item.id)))
    ).flatMap(episode => (episode ? [episode] : []))
    const reconciledAlready = new Set(
      episodes.flatMap(episode =>
        episode.responses
          .filter(response => response.source === 'reconciliation')
          .map(response => response.recommendationId)
      )
    )
    const open = episodes.flatMap(episode =>
      episode.recommendations
        .filter(row => !reconciledAlready.has(row.id))
        .map(row => ({
          recommendation: row.payload as Recommendation,
          decidedAt: episode.episode.decidedAt,
        }))
    )
    const accountIds = [
      ...new Set(
        open.flatMap(item => (item.recommendation.accountId ? [item.recommendation.accountId] : []))
      ),
    ]
    if (open.length === 0 || accountIds.length === 0) return 0
    const earliest = Math.min(...open.map(item => item.decidedAt.getTime()))
    const trades = await deps.ledger.transactionsAsOf({
      asOf: now,
      knownAt: now,
      from: new Date(earliest - DAY_MS),
      accountIds,
    })
    const matches = matchRecommendations({ recommendations: open, trades })
    for (const match of matches) {
      await deps.decision.recordOwnerResponse({
        recommendationId: match.recommendationId,
        response: 'executed',
        executedAt: match.trade.occurredAt,
        quantity: match.quantity === null ? null : String(match.quantity),
        unitPrice: match.unitPrice === null ? null : String(match.unitPrice),
        amountEur: String(match.amountEur),
        note: `transaction ${match.trade.sourceKey}`,
        source: 'reconciliation',
      })
    }
    return matches.length
  }

  /**
   * Once a day, the whole decision journal is re-hashed; a broken link or an
   * altered episode raises a system notice (no amount, no name).
   */
  const checkJournalIntegrity = async (now: Date) => {
    const day = now.toISOString().slice(0, 10)
    const chain = await deps.decision.verifyEpisodeChain()
    if (chain.problems.length === 0) return 0
    await deps.decision.enqueueNotification({
      channel: 'discord_system',
      privacyLevel: 'P1',
      idempotencyKey: `system:journal-integrity:${day}`,
      payload: {
        text: `[SYSTÈME] Journal des décisions : ${chain.problems.length} anomalie${chain.problems.length > 1 ? 's' : ''} détectée${chain.problems.length > 1 ? 's' : ''} sur ${chain.checked} épisodes (chaînage des empreintes). Vérifiez l’historique dans Finance-OS.`,
      },
    })
    return chain.problems.length
  }

  const syncGraphJournal = async (input: {
    now: Date
    episodeId: string
    decisionInput: DecisionInput
    output: DecisionOutput
  }) => {
    const graphEpisodeId = `decision:${input.episodeId}`
    await deps.graph.recordEpisode({
      id: graphEpisodeId,
      sourceKind: 'ledger',
      sourceRef: input.episodeId,
      title: `Décision du ${input.decisionInput.asOf}`,
      url: null,
      publishedAt: null,
      availableAt: input.now,
      firstSeenAt: input.now,
      rawArtifactSha256: null,
      independenceGroup: 'ledger',
      reliability: null,
      partition: 'household',
    })
    const open = openManagedStatements(
      await deps.graph.assertionsAsOf({ knownAt: input.now, partition: 'household' })
    )
    const assertions = buildHouseholdAssertions(
      householdFactsFromDecision({
        decision: input.decisionInput,
        episodeId: input.episodeId,
        recommendations: input.output.recommendations.map(recommendation => ({
          id: `${input.episodeId}:${recommendation.id}`,
          action: recommendation.action,
          instrumentId: recommendation.instrument?.id ?? null,
          accountId: recommendation.accountId,
        })),
        openStatements: open,
      })
    )
    let written = 0
    for (const assertion of assertions) {
      if ((await deps.graph.assert(assertion)).created) written += 1
    }
    return written
  }

  const runDecisionCycle = async (input: {
    cadence: DecisionCadence
    requestId: string
  }): Promise<DecisionCycleResult> => {
    const now = deps.now()
    const reconciled = await reconcileRecentRecommendations(now)
    await checkJournalIntegrity(now)
    const decisionInput = await buildDecisionInput(deps, {
      asOf: now,
      knownAt: now,
      decidedAt: now,
    })
    const taxContext = await taxContextOf({ decision: decisionInput, asOf: now, knownAt: now })
    const coreOutput = runCoreDecision(decisionInput, {
      estimateSaleTax: createSaleTaxEstimator(taxContext),
    })
    // The meta engine compares every candidate with doing nothing; it is
    // fail-soft: without market data, forecasts or on error the core decides.
    let market: MarketIntelligenceResult | null = null
    let metaIssue: string | null = null
    if (deps.marketIntelligence) {
      try {
        market = await deps.marketIntelligence({ decisionInput, output: coreOutput, knownAt: now })
        if (!market)
          metaIssue =
            'moteur méta : pas de données de marché ou de prévisions, décision du cœur seule'
      } catch (error) {
        metaIssue = `moteur méta indisponible (${error instanceof Error ? error.name : 'erreur'}) : décision du cœur seule`
      }
    }
    const merged = market
      ? applyMetaDecision(coreOutput, market.meta, decisionInput.asOf)
      : coreOutput
    const output = metaIssue
      ? {
          ...merged,
          dataQuality: { ...merged.dataQuality, issues: [...merged.dataQuality.issues, metaIssue] },
        }
      : merged
    const fingerprint = sha256Hex(canonicalJson(decisionFingerprintMaterial(output)))

    const latestId = await latestCycleId()
    const previous = latestId ? await loadStored(latestId) : null
    // A daily check only becomes an episode when something the owner would be told changed.
    if (
      input.cadence === 'daily' &&
      previous &&
      previous.episode.decision.fingerprint === fingerprint
    ) {
      return { status: 'unchanged', episodeId: previous.episode.id, reconciled }
    }

    const withdrawn = withdrawnRecommendations(previous, output)
    const episodeId = deps.newId()
    const [rulesInForce, profile] = await Promise.all([
      deps.decision.rulesInForce({
        date: decisionInput.asOf,
        knownAt: now,
        includeProposed: false,
      }),
      deps.decision.householdProfileAsOf({ date: decisionInput.asOf, knownAt: now }),
    ])
    const appended = await deps.decision.appendEpisode(
      toEpisodeRecord({
        id: episodeId,
        kind: 'cycle',
        trigger: { cadence: input.cadence, requestId: input.requestId },
        input: decisionInput,
        output,
        rules: rulesInForce
          .map(rule => ({ ruleKey: rule.ruleKey, version: rule.version }))
          .sort((left, right) => left.ruleKey.localeCompare(right.ruleKey)),
        householdProfileVersionId: profile?.id ?? null,
        codeCommit: deps.codeCommit,
        withdrawn,
        fingerprint,
        taxRuleSetId: FRENCH_TAX_RULES_2026.id,
        ...(market
          ? {
              meta: {
                ...market.meta,
                forecastIds: market.forecastIds,
                context: market.context,
              },
            }
          : {}),
      })
    )

    // Every serious alternative the meta engine did not take is kept, frozen at
    // decision time, so it can be scored later (shadow decisions).
    if (market && deps.alpha && market.meta.shadow.length > 0) {
      await deps.alpha.recordShadowDecisions(
        market.meta.shadow.map(item => {
          const evaluation = market.meta.candidates.find(
            candidate => candidate.id === item.candidateId
          )
          return {
            id: `${episodeId}:${item.candidateId}`.slice(0, 250),
            episodeId,
            candidateId: item.candidateId,
            resource: item.resource,
            kind: item.kind,
            origin: evaluation?.origin ?? 'meta',
            reason: item.reason,
            deltaCeEur:
              item.deltaCeEur === null ? null : String(Math.round(item.deltaCeEur * 100) / 100),
            primitives: [...item.primitives],
            metrics: [...(evaluation?.metrics ?? [])],
            decidedAt: now,
            knowledgeCutoff: now,
          }
        })
      )
    }

    // The household graph journal follows each decision: what the decision saw
    // becomes the graph's current statements; what stopped being true is closed.
    await syncGraphJournal({ now, episodeId, decisionInput, output })

    // Candidates the engine rejected are logged in the research lab, so the
    // rejections can be scored later; the log never feeds a decision.
    for (const [index, candidate] of output.candidates.entries()) {
      if (candidate.accepted) continue
      await deps.research.recordOpportunity({
        id: `${episodeId}:candidate:${index}`,
        detectedAt: now,
        knowledgeWatermark: now,
        scanner: 'core_candidates',
        subject: { label: candidate.subject, action: candidate.action },
        rationale: {
          reason: candidate.reason,
          deltaCeNetEur: candidate.deltaCeNetEur,
          thresholdEur: candidate.thresholdEur,
        },
        disposition: 'discarded',
        forecastIds: [],
        thesisId: null,
      })
    }

    // Flash: budget, cooldown and quiet hours decide what interrupts the owner.
    const existing = await recentFlash(now)
    const recent: RecentFlash[] = [...existing]
    let emitted = 0
    let suppressed = 0
    let notifications = 0
    const raise = async (flash: {
      flashClass: FlashRow['flashClass']
      severity: FlashRow['severity']
      dedupeKey: string
      deadline: string | null
      text: string
      payload: Record<string, unknown>
    }) => {
      const verdict = decideFlash({
        flashClass: flash.flashClass,
        dedupeKey: flash.dedupeKey,
        now,
        recent,
      })
      const flashId = deps.newId()
      await deps.decision.recordFlash({
        id: flashId,
        episodeId,
        flashClass: flash.flashClass,
        dedupeKey: flash.dedupeKey,
        severity: flash.severity,
        state: verdict.state,
        suppressionReason: verdict.reason,
        payload: { ...flash.payload, text: flash.text },
        deadline: flash.deadline ? new Date(`${flash.deadline}T23:59:59.000Z`) : null,
      })
      recent.unshift({
        dedupeKey: flash.dedupeKey,
        flashClass: flash.flashClass,
        state: verdict.state,
        createdAt: now,
      })
      if (verdict.state === 'suppressed') {
        suppressed += 1
        return
      }
      emitted += 1
      const release = quietHoursRelease(now, flash.severity)
      const queued = await deps.decision.enqueueNotification({
        channel: 'discord_flash',
        privacyLevel: 'P1',
        idempotencyKey: `flash:${flashId}`,
        payload: { text: flash.text, severity: flash.severity, flashClass: flash.flashClass },
        ...(release ? { notBefore: release } : {}),
      })
      if (queued.created) notifications += 1
    }

    for (const recommendation of output.recommendations) {
      if (!recommendation.flash || !isActionable(recommendation)) continue
      await raise({
        ...recommendation.flash,
        text: flashNotificationText(recommendation, episodeId),
        payload: {
          recommendationId: `${episodeId}:${recommendation.id}`,
          action: recommendation.action,
          wrapper: recommendation.wrapper,
          summary: recommendation.summary,
        },
      })
    }
    // A withdrawn recommendation that had interrupted the owner is cancelled the same way.
    const flashedRecommendations = new Set(
      existing
        .filter(flash => flash.state === 'emitted' || flash.state === 'acknowledged')
        .flatMap(flash =>
          typeof flash.payload.recommendationId === 'string' ? [flash.payload.recommendationId] : []
        )
    )
    for (const item of withdrawn) {
      if (!flashedRecommendations.has(item.recommendationId)) continue
      await raise({
        flashClass: 'CANCEL',
        severity: 'important',
        dedupeKey: `cancel:${item.recommendationId}`,
        deadline: null,
        text: flashNotificationText(
          {
            action: 'CANCEL',
            wrapper:
              previous?.recommendations.find(rec => rec.id === item.recommendationId)?.wrapper ??
              null,
            flash: { flashClass: 'CANCEL', deadline: null },
          },
          episodeId
        ),
        payload: {
          recommendationId: item.recommendationId,
          action: 'CANCEL',
          summary: `Annulé : ${item.summary}`,
        },
      })
    }

    if (input.cadence === 'monthly') {
      const month = now.toISOString().slice(0, 7)
      const queued = await deps.decision.enqueueNotification({
        channel: 'discord_monthly',
        privacyLevel: 'P1',
        idempotencyKey: `monthly:${month}`,
        payload: {
          text: monthlyNotificationText({
            decidedAt: now,
            recommendations: output.recommendations,
            episodeId,
            chainHead: appended.hash,
          }),
        },
      })
      if (queued.created) notifications += 1
    }

    return {
      status: 'appended',
      episodeId,
      hash: appended.hash,
      verdict: output.headline.verdict,
      recommendations: output.recommendations.length,
      withdrawn: withdrawn.length,
      flash: { emitted, suppressed },
      notifications,
      reconciled,
    }
  }

  const getInvestmentsView = async (): Promise<InvestmentsDecisionView> => {
    const now = deps.now()
    const [latestId, flashRows] = await Promise.all([latestCycleId(), recentFlash(now)])
    const flash = flashSummary(flashRows, now)
    const stored = latestId ? await loadStored(latestId) : null
    if (!stored) return emptyInvestmentsView('admin', flash)
    return toInvestmentsView({
      mode: 'admin',
      stored,
      flash,
      today: now.toISOString().slice(0, 10),
    })
  }

  const getEpisodeView = async (episodeId: string): Promise<InvestmentsDecisionView | null> => {
    const now = deps.now()
    const stored = await loadStored(episodeId)
    if (!stored) return null
    const rows = (await deps.decision.listFlashSince(stored.episode.decidedAt)).map(asFlashRow)
    const summary = flashSummary(rows, now)
    return toInvestmentsView({
      mode: 'admin',
      stored,
      flash: {
        ...summary,
        open: summary.open.filter(item => item.episodeId === episodeId),
      },
      today: now.toISOString().slice(0, 10),
    })
  }

  const listDecisionEpisodes = async (input: {
    limit: number
  }): Promise<DecisionEpisodeListDto> => {
    const [items, chain] = await Promise.all([
      deps.decision.listEpisodes({ limit: input.limit }),
      deps.decision.verifyEpisodeChain(),
    ])
    return {
      mode: 'admin',
      items: items.map(item => {
        const decision = item.decision as Partial<StoredDecision['episode']['decision']>
        return {
          id: item.id,
          kind: item.kind,
          decidedAt: item.decidedAt.toISOString(),
          verdict: decision.headline?.verdict ?? 'ABSTAIN',
          headline: decision.headline?.text ?? '',
          recommendationCount: decision.recommendationCount ?? 0,
          hash: item.hash,
        }
      }),
      chain: {
        verified: chain.problems.length === 0,
        checked: chain.checked,
        problems: chain.problems.length,
      },
    }
  }

  const listFlash = async (): Promise<FlashListDto> => {
    const now = deps.now()
    const rows = await recentFlash(now)
    return toFlashList({ mode: 'admin', rows, now })
  }

  const recordRecommendationResponse = async (input: {
    recommendationId: string
    body: OwnerResponseInputDto
  }): Promise<{ ok: true; responseId: number | null } | { ok: false; code: 'NOT_FOUND' }> => {
    const recommendation = await deps.decision.getRecommendation(input.recommendationId)
    if (!recommendation) return { ok: false, code: 'NOT_FOUND' }
    const { body } = input
    const responseId = await deps.decision.recordOwnerResponse({
      recommendationId: input.recommendationId,
      response: body.response,
      executedAt: body.executedAt ? new Date(body.executedAt) : null,
      quantity: body.quantity === undefined ? null : String(body.quantity),
      unitPrice: body.unitPriceEur === undefined ? null : String(body.unitPriceEur),
      amountEur: body.amountEur === undefined ? null : String(body.amountEur),
      reasonCode: body.reasonCode ?? null,
      note: body.note ?? null,
      source: 'owner',
    })
    const now = deps.now()
    const open = (await recentFlash(now)).filter(
      row => row.state === 'emitted' && row.payload.recommendationId === input.recommendationId
    )
    for (const flash of open) {
      await deps.decision.transitionFlash({
        id: flash.id,
        toState: RESPONSE_TO_FLASH_STATE[body.response],
        reason: 'owner_response',
      })
    }
    return { ok: true, responseId }
  }

  /** Held instruments with the classification the engine uses, unclassified first. */
  const listHeldInstruments = async (): Promise<HeldInstrumentListDto> => {
    const now = deps.now()
    const holdings = await deps.ledger.holdingsAsOf({ asOf: now, knownAt: now })
    const accountsByInstrument = new Map<string, Set<string>>()
    for (const holding of holdings) {
      for (const line of holding.lines) {
        if (line.instrumentId.startsWith('cash:')) continue
        const accounts = accountsByInstrument.get(line.instrumentId) ?? new Set<string>()
        accounts.add(holding.accountId)
        accountsByInstrument.set(line.instrumentId, accounts)
      }
    }
    const instrumentIds = [...accountsByInstrument.keys()]
    const [instruments, classifications] = await Promise.all([
      deps.ledger.getInstruments(instrumentIds),
      deps.ledger.classificationsAsOf({ asOf: now, knownAt: now, instrumentIds }),
    ])
    const items = instruments.map(instrument => {
      const resolved = resolveInstrumentClassification({
        kind: instrument.kind,
        metadata: instrument.metadata,
        peaEligible: instrument.peaEligible,
        classification: classifications.get(instrument.id),
      })
      return {
        instrumentId: instrument.id,
        name: instrument.name,
        isin: instrument.isin,
        kind: instrument.kind,
        assetClass:
          resolved.assetClass === 'unclassified' ? ('unclassified' as const) : resolved.assetClass,
        isBroadIndex: resolved.isBroadIndex,
        peaEligible: resolved.peaEligible,
        source: resolved.source,
        accountIds: [...(accountsByInstrument.get(instrument.id) ?? [])].sort(),
      }
    })
    items.sort(
      (left, right) =>
        Number(right.assetClass === 'unclassified') - Number(left.assetClass === 'unclassified') ||
        left.name.localeCompare(right.name)
    )
    return { mode: 'admin', items }
  }

  /**
   * The owner declares what an instrument is. The nature of an instrument is
   * not dated (valid from 1970); what a past decision knew is still governed
   * by the recording time.
   */
  const classifyInstrument = async (input: {
    instrumentId: string
    body: InstrumentClassificationInputDto
  }): Promise<{ ok: true; classificationId: number | null } | { ok: false; code: 'NOT_FOUND' }> => {
    const [instrument] = await deps.ledger.getInstruments([input.instrumentId])
    if (!instrument) return { ok: false, code: 'NOT_FOUND' }
    const classificationId = await deps.ledger.recordClassification({
      instrumentId: input.instrumentId,
      assetClass: input.body.assetClass,
      isBroadIndex: input.body.isBroadIndex,
      peaEligible: input.body.peaEligible ?? null,
      source: 'owner',
      note: input.body.note ?? null,
      validFrom: '1970-01-01',
    })
    return { ok: true, classificationId }
  }

  const toNumber = (value: string | null) => (value === null ? null : Number(value))

  /** Household profile and investment policy in force today (seed policy when none approved). */
  const getSettings = async (): Promise<DecisionSettingsDto> => {
    const now = deps.now()
    const date = now.toISOString().slice(0, 10)
    const [profile, policy] = await Promise.all([
      deps.decision.householdProfileAsOf({ date, knownAt: now }),
      deps.decision.policyAsOf({ date, knownAt: now }),
    ])
    const essential = toNumber(profile?.essentialMonthlySpend ?? null)
    return {
      mode: 'admin',
      household:
        profile && essential !== null && profile.incomeStability
          ? {
              effectiveFrom: String(profile.effectiveFrom).slice(0, 10),
              declaredBy: profile.declaredBy,
              essentialMonthlySpendEur: essential,
              monthlyNetIncomeEur: toNumber(profile.monthlyNetIncome),
              incomeStability: profile.incomeStability,
              bufferMonthsOverride: toNumber(profile.bufferMonthsOverride),
              riskTolerance: profile.riskTolerance,
              maxDrawdownTolerance: toNumber(profile.maxDrawdownTolerance),
              marginalTaxRate: toNumber(profile.marginalTaxRate),
              taxParts: toNumber(profile.taxParts),
              lepEligible: profile.lepEligible,
            }
          : null,
      policy: policy
        ? {
            ...policy.definition,
            satelliteCap: 0,
            rationale: policy.rationale,
            effectiveFrom: String(policy.effectiveFrom).slice(0, 10),
            approvedBy: policy.approvedBy,
          }
        : {
            coreTargets: SEED_POLICY.coreTargets,
            bands: SEED_POLICY.bands,
            singleLineCap: SEED_POLICY.singleLineCap,
            singleLineBand: SEED_POLICY.singleLineBand,
            cryptoCap: SEED_POLICY.cryptoCap,
            satelliteCap: 0,
            minActionGainEur: SEED_POLICY.minActionGainEur,
            rationale: 'Politique par défaut, pas encore validée par le propriétaire.',
            effectiveFrom: null,
            approvedBy: 'seed',
          },
    }
  }

  /** A new household profile version, effective today (earlier versions stay as recorded). */
  const declareHousehold = async (body: HouseholdProfileInputDto) => {
    const now = deps.now()
    const decimal = (value: number | null) => (value === null ? null : String(value))
    const id = await deps.decision.recordHouseholdProfile({
      effectiveFrom: now.toISOString().slice(0, 10),
      essentialMonthlySpend: String(body.essentialMonthlySpendEur),
      monthlyNetIncome: decimal(body.monthlyNetIncomeEur),
      incomeStability: body.incomeStability,
      bufferMonthsOverride: decimal(body.bufferMonthsOverride),
      riskTolerance: body.riskTolerance,
      maxDrawdownTolerance: decimal(body.maxDrawdownTolerance),
      marginalTaxRate: decimal(body.marginalTaxRate),
      taxParts: decimal(body.taxParts),
      lepEligible: body.lepEligible,
      notes: body.note ?? null,
      declaredBy: 'owner',
    })
    return { ok: true as const, profileVersionId: id }
  }

  /** The owner approves a policy; it applies from today to the next decisions. */
  const approvePolicy = async (body: PolicyInputDto) => {
    const now = deps.now()
    const { rationale, ...definition } = body
    const id = await deps.decision.recordPolicy({
      effectiveFrom: now.toISOString().slice(0, 10),
      definition: {
        ...definition,
        coreTargets: { ...definition.coreTargets },
        bands: { ...definition.bands },
      },
      rationale,
      approvedBy: 'owner',
    })
    return { ok: true as const, policyVersionId: id }
  }

  const COUNTERFACTUAL_HORIZON_DAYS = 30
  const PRICE_TOLERANCE_DAYS = 7

  /**
   * Counterfactual of each month's reference decision whose horizon has
   * passed: do nothing vs every recommendation followed, priced from the
   * ledger at the horizon in EUR (a price further than a week from the
   * horizon counts as missing).
   */
  const counterfactuals = async (now: Date): Promise<PerformanceViewDto['counterfactuals']> => {
    const horizonMs = COUNTERFACTUAL_HORIZON_DAYS * DAY_MS
    const episodes = (await deps.decision.listEpisodes({ limit: 400, kind: 'cycle' })).filter(
      episode => episode.decidedAt.getTime() + horizonMs <= now.getTime()
    )
    const months = [
      ...new Set(episodes.map(episode => episode.decidedAt.toISOString().slice(0, 7))),
    ]
      .sort()
      .slice(-12)
    const summaries = episodes.map(episode => ({
      id: episode.id,
      decidedAt: episode.decidedAt,
      trigger: episode.trigger,
    }))
    const rows: PerformanceViewDto['counterfactuals'] = []
    for (const month of months) {
      const picked = pickMonthEpisode(summaries, month)
      const stored = picked ? await loadStored(picked.id) : null
      if (!stored) continue
      const horizon = new Date(stored.episode.decidedAt.getTime() + horizonMs)
      const instrumentIds = [
        ...new Set(
          stored.episode.inputs.holdings
            .map(holding => holding.instrumentId)
            .concat(
              stored.recommendations.flatMap(rec => (rec.instrument ? [rec.instrument.id] : []))
            )
            .filter(id => !id.startsWith('cash:'))
        ),
      ]
      const prices = await deps.ledger.pricesAsOf({ asOf: horizon, knownAt: now, instrumentIds })
      const pricesEur = new Map<string, number>()
      for (const [instrumentId, price] of prices) {
        if (Math.abs(price.priceAt.getTime() - horizon.getTime()) > PRICE_TOLERANCE_DAYS * DAY_MS)
          continue
        const currency = price.currency.toUpperCase()
        if (currency === 'EUR') {
          pricesEur.set(instrumentId, Number(price.value))
          continue
        }
        const fx = await deps.ledger.fxRateAsOf({
          baseCurrency: 'EUR',
          quoteCurrency: currency,
          date: horizon.toISOString().slice(0, 10),
          knownAt: now,
        })
        if (fx && Number(fx.rate) > 0)
          pricesEur.set(instrumentId, Number(price.value) / Number(fx.rate))
      }
      const result = evaluateCounterfactual({
        holdings: stored.episode.inputs.holdings.map(holding => ({
          instrumentId: holding.instrumentId,
          quantity: holding.quantity,
          valueEur: holding.valueEur,
        })),
        trades: stored.recommendations.map(rec => ({
          action: rec.action,
          instrumentId: rec.instrument?.id ?? null,
          amountEur: rec.amountEur,
          referencePriceEur: rec.priceGuard?.referenceEur ?? null,
        })),
        pricesAtHorizon: pricesEur,
      })
      rows.push({
        episodeId: stored.episode.id,
        decidedAt: stored.episode.decidedAt.toISOString(),
        horizonDays: COUNTERFACTUAL_HORIZON_DAYS,
        ...result,
      })
    }
    return rows.reverse()
  }

  /**
   * Asks the configured language model to explain a stored decision, then
   * verifies the text: a narrative with a figure, a sign, a link or a promise
   * is recorded for audit but never shown.
   */
  const writeNarrative = async (
    episodeId: string
  ): Promise<
    | { ok: true; verified: boolean; violations: string[] }
    | { ok: false; code: 'NOT_FOUND' | 'NOT_CONFIGURED' }
    | { ok: false; code: 'NARRATOR_UNAVAILABLE'; errorName: string }
  > => {
    if (!deps.narrator) return { ok: false, code: 'NOT_CONFIGURED' }
    const stored = await loadStored(episodeId)
    if (!stored) return { ok: false, code: 'NOT_FOUND' }
    const prompt = buildNarrativePrompt(stored)
    let result: Awaited<ReturnType<NonNullable<typeof deps.narrator>>>
    try {
      result = await deps.narrator({ ...prompt, schema: NARRATIVE_SCHEMA })
    } catch (error) {
      // The model is down or refused: fail soft with an explicit code. Nothing is recorded,
      // and no text is invented; the decision itself is unaffected. Only the error class goes
      // out (for the route log line): the message may quote the prompt or model output.
      const errorName = error instanceof Error ? error.name : typeof error
      return { ok: false, code: 'NARRATOR_UNAVAILABLE', errorName }
    }
    const verification = verifyNarrative(result.output)
    await deps.decision.recordNarrative({
      episodeId,
      locale: 'fr',
      text: formatNarrative(result.output),
      producer: 'llm',
      model: result.model,
      promptHash: sha256Hex(canonicalJson(prompt)),
      numbersVerified: verification.ok,
    })
    return { ok: true, verified: verification.ok, violations: verification.violations }
  }

  /**
   * Alpha laboratory registries read by the performance view and the monthly
   * report. Without the alpha repository every section is empty (never demo).
   */
  const alphaRegistries = async (now: Date) => {
    const alpha = deps.alpha
    const since = new Date(now.getTime() - MARKET_SCORE_WINDOW_DAYS * DAY_MS)
    const [counts, scores, registrations, verdicts, ledger, regime, shadowKinds, outcomes, models] =
      await Promise.all([
        alpha ? alpha.marketForecastCounts() : [],
        alpha ? alpha.resolvedMarketScores({ since }) : [],
        alpha ? alpha.listRegistrations() : [],
        alpha ? alpha.latestVerdicts() : [],
        alpha ? alpha.researchCounts() : { trialsByKind: [], verdicts: [] },
        alpha ? alpha.latestRegimeState(now) : null,
        alpha ? alpha.shadowSummary() : [],
        Promise.all(
          DECISION_HORIZONS.map(async horizon => ({
            horizon: horizon.label,
            outcomes: alpha ? await alpha.shadowOutcomes({ horizon: horizon.label }) : [],
          }))
        ),
        deps.research.listModels(),
      ])
    const registered: RegisteredModelRow[] = models.map(model => ({
      modelId: model.modelId,
      version: model.version,
      family: model.family,
      kind: model.kind,
      hypothesis: model.hypothesis,
      status: model.status,
      history: model.history.map(event => ({
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        reason: event.reason,
        decidedAt: event.decidedAt,
      })),
    }))
    const marketModels = registered.filter(model => model.family === 'market_returns')
    const rows = marketForecastScores({
      counts,
      scores,
      models: marketModels,
      standings: forecastStandings(registrations, verdicts),
    })
    const research = researchView({
      trialsByKind: ledger.trialsByKind,
      verdictCounts: ledger.verdicts,
      registrations,
      verdicts,
      models: registered,
      regime,
    })
    return {
      models,
      evidence: alphaEvidence({
        counts,
        scores,
        registrations,
        verdicts,
        trials: research.trials.total,
      }),
      marketForecasts: { windowDays: MARKET_SCORE_WINDOW_DAYS, rows },
      research,
      shadow: shadowDecisionSummary({ byKind: shadowKinds, outcomesByHorizon: outcomes }),
    }
  }

  const dateOnly = (value: unknown) =>
    value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)

  /** Counterfactual portfolios of the latest run recorded by the worker. */
  const portfolio = async () => {
    const rows = deps.alpha ? await deps.alpha.latestCounterfactualRuns() : []
    return counterfactualPortfolio(
      rows.map((row): CounterfactualRunRow => ({
        arm: String(row.arm),
        fromDate: dateOnly(row.from_date),
        toDate: dateOnly(row.to_date),
        computedAt: new Date(row.computed_at as string),
        parameters: (row.parameters ?? {}) as Record<string, unknown>,
        valuations: (Array.isArray(row.valuations) ? row.valuations : []) as Array<{
          date: string
          liquidationNetEur: number
        }>,
        metrics: (row.metrics ?? {}) as Record<string, unknown>,
        flags: Array.isArray(row.flags) ? (row.flags as string[]) : [],
      }))
    )
  }

  /** Forecast evaluation, counterfactual portfolios, research ledger and adherence. */
  const getPerformance = async (): Promise<PerformanceViewDto> => {
    const now = deps.now()
    const [forecasts, resolved, adherence, registries, runs] = await Promise.all([
      deps.research.listForecasts({ family: 'household_flows' }),
      deps.research.resolvedForecasts({ family: 'household_flows' }),
      deps.decision.adherenceSummary(),
      alphaRegistries(now),
      portfolio(),
    ])
    const { models, ...alpha } = registries
    return buildPerformanceView({
      mode: 'admin',
      counterfactuals: await counterfactuals(now),
      forecasting: [
        householdFlowPerformance({
          forecasts,
          resolved,
          models: models.map(model => ({
            modelId: model.modelId,
            version: model.version,
            kind: model.kind,
            hypothesis: model.hypothesis,
            status: model.status,
          })),
        }),
      ],
      alpha: { ...alpha, portfolio: runs },
      adherence,
    })
  }

  const getMonthlyReport = async (input: { month: string }): Promise<MonthlyReportDto> => {
    const episodes = await deps.decision.listEpisodes({ limit: 120, kind: 'cycle' })
    const summaries = episodes.map(episode => ({
      id: episode.id,
      decidedAt: episode.decidedAt,
      trigger: episode.trigger,
    }))
    const currentId = pickMonthEpisode(summaries, input.month)?.id
    const previousId = pickMonthEpisode(summaries, previousMonthOf(input.month))?.id
    const [current, previous, registries] = await Promise.all([
      currentId ? loadStored(currentId) : null,
      previousId ? loadStored(previousId) : null,
      alphaRegistries(deps.now()),
    ])
    return buildMonthlyReport({
      mode: 'admin',
      month: input.month,
      current,
      previous,
      context: {
        alphaStatus: registries.evidence.status,
        forecastStatus: registries.evidence.forecastStatus,
        calibration: calibrationSummary(registries.marketForecasts.rows),
        scoreboard: leadingScoreboard(registries.shadow),
        gatesCollecting: gatesCollecting(registries.research),
      },
    })
  }

  return {
    writeNarrative,
    getMonthlyReport,
    getPerformance,
    getSettings,
    declareHousehold,
    approvePolicy,
    runDecisionCycle,
    getInvestmentsView,
    getEpisodeView,
    listDecisionEpisodes,
    listFlash,
    recordRecommendationResponse,
    listHeldInstruments,
    classifyInstrument,
  }
}

export type IntelligenceUseCases = ReturnType<typeof createIntelligenceUseCases>
