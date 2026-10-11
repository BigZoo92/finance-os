import type { LedgerRepository } from '@finance-os/db/ledger'
import type { ResearchRepository } from '@finance-os/db/research'
import {
  comparisonScale,
  forecastEwmaResiduals,
  forecastTrailingQuantiles,
  HOUSEHOLD_FLOW_MODELS,
  HOUSEHOLD_FLOW_PREREGISTRATION,
  scoreQuantileForecast,
  type MonthlyTotal,
  type QuantileForecast,
} from '@finance-os/finance-engine/forecast'

/**
 * Monthly cycle of the household-flow forecasts (06 §3): at the start of a
 * month both models forecast its current-account outflows from complete past
 * months only; once the month has closed and bank data had time to arrive,
 * each forecast is resolved once against the ledger and scored. Forecasts are
 * registered before their outcome exists and never edited.
 */

export const HOUSEHOLD_FLOWS_FAMILY = 'household_flows' as const
const RESOLUTION_LAG_DAYS = 7
/** After this day of the month a forecast would already know part of its outcome period. */
const LAST_ISSUE_DAY = 10
const RESOLVER_VERSION = 'household_flows.resolver.1'

type LedgerDeps = Pick<LedgerRepository, 'listAccounts' | 'transactionsAsOf'>
type ResearchDeps = Pick<
  ResearchRepository,
  'registerModel' | 'issueForecast' | 'dueForResolution' | 'recordResolution'
>

const monthStart = (month: string) => new Date(`${month}-01T00:00:00.000Z`)

export const nextMonth = (month: string) => {
  const date = monthStart(month)
  date.setUTCMonth(date.getUTCMonth() + 1)
  return date.toISOString().slice(0, 7)
}

const forecastId = (modelId: string, month: string) => `hf:${modelId}:${month}`

/**
 * Monthly outflows (debits) of the current accounts, in EUR, for complete
 * months strictly before `untilMonth`. The first month seen is partial (the
 * history starts mid-month) and dropped; a month without any debit inside the
 * range is treated as a data gap: only the contiguous recent run is kept.
 */
export const monthlyOutflows = (input: {
  transactions: Awaited<ReturnType<LedgerRepository['transactionsAsOf']>>
  currentAccountIds: ReadonlySet<string>
  untilMonth: string
}): MonthlyTotal[] => {
  const totals = new Map<string, number>()
  for (const transaction of input.transactions) {
    if (transaction.kind !== 'BANK_EXPENSE') continue
    if (!input.currentAccountIds.has(transaction.accountId)) continue
    if (transaction.currency.toUpperCase() !== 'EUR') continue
    const month = transaction.occurredAt.toISOString().slice(0, 7)
    if (month >= input.untilMonth) continue
    totals.set(month, (totals.get(month) ?? 0) + Math.abs(Number(transaction.grossAmount ?? 0)))
  }
  const seen = [...totals.keys()].sort()
  const first = seen[0]
  if (!first) return []
  const result: MonthlyTotal[] = []
  for (let month = nextMonth(first); month < input.untilMonth; month = nextMonth(month)) {
    const total = totals.get(month)
    if (total === undefined || total === 0) {
      result.length = 0
      continue
    }
    result.push({ month, total: Math.round(total * 100) / 100 })
  }
  return result
}

/**
 * The month's observed outflows, or null when the ledger cannot vouch for the
 * whole month yet: no debit at all, or no current-account transaction dated
 * after the month end (the last sync may have stopped mid-month).
 */
export const observedMonthOutflows = (input: {
  transactions: Awaited<ReturnType<LedgerRepository['transactionsAsOf']>>
  currentAccountIds: ReadonlySet<string>
  month: string
}) => {
  const end = nextMonth(input.month)
  let total = 0
  let debits = 0
  let coveredAfterEnd = false
  for (const transaction of input.transactions) {
    if (!input.currentAccountIds.has(transaction.accountId)) continue
    const month = transaction.occurredAt.toISOString().slice(0, 7)
    if (month >= end) coveredAfterEnd = true
    if (month !== input.month || transaction.kind !== 'BANK_EXPENSE') continue
    if (transaction.currency.toUpperCase() !== 'EUR') continue
    total += Math.abs(Number(transaction.grossAmount ?? 0))
    debits += 1
  }
  return debits > 0 && coveredAfterEnd ? Math.round(total * 100) / 100 : null
}

const outflowOf = async (ledger: LedgerDeps, input: { month: string; knownAt: Date }) => {
  const accounts = await ledger.listAccounts()
  const currentAccountIds = new Set(
    accounts.filter(account => account.wrapper === 'CURRENT').map(account => account.id)
  )
  const transactions = await ledger.transactionsAsOf({
    asOf: input.knownAt,
    knownAt: input.knownAt,
    from: monthStart(input.month),
    accountIds: [...currentAccountIds],
  })
  return observedMonthOutflows({ transactions, currentAccountIds, month: input.month })
}

export const registerHouseholdFlowModels = async (research: ResearchDeps, now: Date) => {
  for (const model of [HOUSEHOLD_FLOW_MODELS.reference, HOUSEHOLD_FLOW_MODELS.challenger]) {
    await research.registerModel({
      modelId: model.modelId,
      version: model.version,
      family: HOUSEHOLD_FLOWS_FAMILY,
      kind: model.kind,
      hypothesis: model.hypothesis,
      preRegistration: HOUSEHOLD_FLOW_PREREGISTRATION,
      registeredAt: now,
      // The reference is the default forecaster; the challenger only runs in shadow.
      initialStatus: model.kind === 'reference' ? 'champion' : 'shadow',
    })
  }
}

const distributionOf = (forecast: QuantileForecast) =>
  forecast.status === 'issued'
    ? { kind: 'quantiles' as const, levels: forecast.levels, values: forecast.quantiles }
    : { kind: 'quantiles' as const, levels: [], values: [] }

/** Issues this month's two forecasts once, in the first days of the month. */
export const issueHouseholdFlowForecasts = async (deps: {
  ledger: LedgerDeps
  research: ResearchDeps
  now: Date
}) => {
  const month = deps.now.toISOString().slice(0, 7)
  if (deps.now.getUTCDate() > LAST_ISSUE_DAY) return { status: 'too_late' as const, month }
  const accounts = await deps.ledger.listAccounts()
  const currentAccountIds = new Set(
    accounts.filter(account => account.wrapper === 'CURRENT').map(account => account.id)
  )
  const transactions = await deps.ledger.transactionsAsOf({
    asOf: new Date(monthStart(month).getTime() - 1),
    knownAt: deps.now,
    accountIds: [...currentAccountIds],
  })
  const history = monthlyOutflows({ transactions, currentAccountIds, untilMonth: month })
  const reference = forecastTrailingQuantiles(history)
  const challenger = forecastEwmaResiduals(history)
  const resolvesAt = new Date(
    monthStart(nextMonth(month)).getTime() + RESOLUTION_LAG_DAYS * 86_400_000
  )
  const scaleEur = reference.status === 'issued' ? comparisonScale(reference.quantiles) : null
  const target = {
    metric: 'current_account_outflows_eur',
    month,
    historyMonths: history.length,
    scaleEur,
  }
  const resolutionRule = {
    source: 'ledger_transaction',
    method: 'sum of EUR BANK_EXPENSE debits on CURRENT accounts within the month',
    resolvableAt: resolvesAt.toISOString(),
  }
  const referenceId = forecastId(HOUSEHOLD_FLOW_MODELS.reference.modelId, month)
  const issued = []
  for (const [model, forecast, baseline] of [
    [HOUSEHOLD_FLOW_MODELS.reference, reference, null],
    [HOUSEHOLD_FLOW_MODELS.challenger, challenger, referenceId],
  ] as const) {
    issued.push(
      await deps.research.issueForecast({
        id: forecastId(model.modelId, month),
        family: HOUSEHOLD_FLOWS_FAMILY,
        target,
        horizonDays: Math.round((resolvesAt.getTime() - deps.now.getTime()) / 86_400_000),
        issuedAt: deps.now,
        knowledgeWatermark: deps.now,
        resolvesAt,
        distribution: distributionOf(forecast),
        baselineForecastId: baseline,
        modelId: model.modelId,
        modelVersion: model.version,
        resolutionRule,
        status: forecast.status,
        abstentionCode: forecast.status === 'abstained' ? forecast.code : null,
      })
    )
  }
  return {
    status: 'issued' as const,
    month,
    created: issued.filter(item => item.created).length,
    reference: reference.status,
    challenger: challenger.status,
  }
}

/** Resolves every due forecast once against the ledger as known now. */
export const resolveHouseholdFlowForecasts = async (deps: {
  ledger: LedgerDeps
  research: ResearchDeps
  now: Date
}) => {
  const due = await deps.research.dueForResolution({
    now: deps.now,
    limit: 100,
    family: HOUSEHOLD_FLOWS_FAMILY,
  })
  let resolved = 0
  let missing = 0
  for (const forecast of due) {
    const month = String(forecast.target.month)
    const observed = await outflowOf(deps.ledger, { month, knownAt: deps.now })
    if (observed === null) {
      // No complete observation of the month (sync gap): leave it unresolved, it is retried.
      missing += 1
      continue
    }
    const distribution = forecast.distribution
    const scores =
      forecast.status === 'issued' &&
      distribution.kind === 'quantiles' &&
      distribution.values.length > 0
        ? scoreQuantileForecast({
            levels: distribution.levels,
            quantiles: distribution.values,
            outcome: observed,
          })
        : {}
    const result = await deps.research.recordResolution({
      forecastId: forecast.id,
      resolvedAt: deps.now,
      outcome: { value: observed },
      scores,
      resolverVersion: RESOLVER_VERSION,
    })
    if (result.created) resolved += 1
  }
  return { due: due.length, resolved, missing }
}
