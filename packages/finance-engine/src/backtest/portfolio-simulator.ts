import type { Wrapper } from '../decision/types'
import { tradeCost, type CostModel, type TradeCost } from '../market/costs'
import type { MarketIndex, PanelMode, PointInTimePanel } from '../market/panel'
import type { IsoDate, IsoInstant, MarketInstrument } from '../market/types'
import { resolveRule, type TaxRuleKey, type TaxRuleSet } from '../tax/rules'

/**
 * Portfolio simulator for counterfactual portfolios and strategy backtests.
 *
 * - Positions are held in units of the instrument's total-return index
 *   rebuilt by the point-in-time panel, so dividends are reinvested and
 *   splits are neutral by construction; a known delisting turns the
 *   position into cash at its final value.
 * - An order decided at instant T fills at the close of the first session of
 *   the instrument strictly after T's day (never on the signal bar).
 * - Every fill pays an explicit cost (commission, half-spread, slippage, FX).
 * - Taxes follow the wrapper: CTO and crypto realised gains are netted per
 *   calendar year with loss carry-forward and taxed at 31 December with the
 *   dated rule set (crypto: average-cost approximation of the 150 VH bis
 *   formula, flagged); PEA, assurance-vie and PER sales are not taxed inside;
 *   regulated savings accrue tax-free interest. Rates before the first
 *   dated version are extrapolated and flagged.
 * - Valuations report gross value and the after-tax liquidation value.
 *
 * Pure and deterministic. A simulation is research evidence, never
 * prospective evidence.
 */

export type SimTaxRegime =
  | 'pea'
  | 'cto'
  | 'crypto'
  | 'assurance_vie'
  | 'per'
  | 'regulated_savings'
  | 'current'

export type SimAccount = {
  readonly id: string
  readonly wrapper: Wrapper
  readonly regime: SimTaxRegime
  readonly venueId: string
  /** PEA / assurance-vie clock for liquidation taxes. */
  readonly openedAt: IsoDate | null
  /** Annual interest on the account's cash (regulated savings), as a function of the date. */
  readonly cashRate?: (date: IsoDate) => number
}

export type SimOrder = {
  readonly id: string
  readonly decidedAt: IsoInstant
  readonly accountId: string
  readonly instrumentId: string
  /** BUY: EUR notional to spend (costs included); SELL: fraction of the position (0, 1]. */
  readonly side: 'BUY' | 'SELL'
  readonly amountEur?: number
  readonly sellFraction?: number
  readonly label: string
}

export type SimCashFlow = {
  readonly date: IsoDate
  readonly accountId: string
  readonly amountEur: number
}

export type SimPosition = {
  readonly accountId: string
  readonly instrumentId: string
  readonly valueEur: number
  readonly costBasisEur: number
}

export type SimFill = {
  readonly orderId: string
  readonly session: IsoDate
  readonly side: 'BUY' | 'SELL'
  readonly accountId: string
  readonly instrumentId: string
  readonly notionalEur: number
  readonly cost: TradeCost
  readonly realisedGainEur: number
  /** Cash requested but unavailable (a BUY reduced to the cash on hand). */
  readonly shortfallEur: number
}

export type SimValuation = {
  readonly date: IsoDate
  readonly grossEur: number
  readonly liquidationNetEur: number
  readonly byAccount: Readonly<Record<string, number>>
  readonly cumulativeExternalFlowsEur: number
}

export type SimulationResult = {
  readonly valuations: readonly SimValuation[]
  readonly fills: readonly SimFill[]
  readonly unfilledOrders: ReadonlyArray<{ orderId: string; reason: string }>
  readonly taxesPaidByYear: Readonly<Record<string, number>>
  readonly feesPaidEur: number
  readonly tradedNotionalEur: number
  readonly flags: readonly string[]
}

export type SimulationInput = {
  readonly index: MarketIndex
  readonly mode: PanelMode
  /** Cutoff of the panel that provides the price paths (end of the data). */
  readonly priceCutoff: IsoInstant
  readonly accounts: readonly SimAccount[]
  readonly initialPositions: readonly SimPosition[]
  readonly initialCash: Readonly<Record<string, number>>
  readonly orders: readonly SimOrder[]
  readonly cashFlows: readonly SimCashFlow[]
  readonly start: IsoDate
  readonly valuationDates: readonly IsoDate[]
  readonly costModel: CostModel
  readonly taxRuleSet: TaxRuleSet
}

type PricePath = {
  readonly instrument: MarketInstrument
  readonly dates: readonly IsoDate[]
  /** Total-return index in EUR at each session close. */
  readonly values: Float64Array
  readonly delistedOn: IsoDate | null
}

/** Last index with dates[i] ≤ date, or −1. */
const lastAtOrBefore = (dates: readonly string[], date: string) => {
  let low = 0
  let high = dates.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if ((dates[mid] as string) <= date) low = mid + 1
    else high = mid
  }
  return low - 1
}

const fxToEurPath = (panel: PointInTimePanel, currency: string) =>
  currency === 'EUR' ? null : panel.fx(currency, 'EUR')

const buildPricePath = (panel: PointInTimePanel, instrumentId: string): PricePath | null => {
  const instrument = panel.instrument(instrumentId)
  if (!instrument) return null
  const series = panel.totalReturns(instrumentId)
  const closes = panel.closes(instrumentId)
  if (closes.dates.length === 0) return null
  const fx = fxToEurPath(panel, instrument.currency)
  const dates: IsoDate[] = [closes.dates[0] as IsoDate, ...series.dates]
  const values = new Float64Array(dates.length)
  let level = 1
  for (let index = 0; index < dates.length; index += 1) {
    if (index > 0) level *= 1 + (series.values[index - 1] as number)
    let rate = 1
    if (fx) {
      // ECB fixing of the previous day or earlier: known at the session close.
      const position = lastAtOrBefore(fx.dates, dates[index] as string)
      rate = position >= 0 ? (fx.values[position] as number) : Number.NaN
    }
    values[index] = level * rate
  }
  return { instrument, dates, values, delistedOn: panel.delisting(instrumentId)?.exDate ?? null }
}

const rate = (ruleSet: TaxRuleSet, key: TaxRuleKey, date: IsoDate, flags: Set<string>): number => {
  try {
    return resolveRule(ruleSet, key, date).value as number
  } catch {
    // Before the first dated version: extrapolate the earliest one and say so.
    const versions = ruleSet.rules[key].versions
    const earliest = [...versions].sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1))[0]
    if (!earliest) throw new RangeError(`no version of ${key}`)
    flags.add(`tax_rule_extrapolated:${key}:${date.slice(0, 4)}`)
    return earliest.value as number
  }
}

export const simulatePortfolio = (input: SimulationInput): SimulationResult => {
  const panel = input.index.panelAt(input.priceCutoff, input.mode)
  const accounts = new Map(input.accounts.map(account => [account.id, account]))
  const flags = new Set<string>()
  const paths = new Map<string, PricePath | null>()
  const pathOf = (instrumentId: string) => {
    if (!paths.has(instrumentId)) paths.set(instrumentId, buildPricePath(panel, instrumentId))
    return paths.get(instrumentId) ?? null
  }
  const priceOn = (path: PricePath, date: IsoDate) => {
    const position = lastAtOrBefore(path.dates, date)
    return position >= 0 ? (path.values[position] as number) : Number.NaN
  }

  type Holding = { units: number; costBasis: number }
  const holdings = new Map<string, Holding>()
  const holdingKey = (accountId: string, instrumentId: string) => `${accountId}|${instrumentId}`
  const cash = new Map<string, number>(
    input.accounts.map(account => [account.id, input.initialCash[account.id] ?? 0])
  )
  const addCash = (accountId: string, amount: number) =>
    cash.set(accountId, (cash.get(accountId) ?? 0) + amount)

  for (const position of input.initialPositions) {
    const path = pathOf(position.instrumentId)
    const price = path ? priceOn(path, input.start) : Number.NaN
    if (!path || !Number.isFinite(price) || price <= 0) {
      flags.add(`initial_position_unpriced:${position.instrumentId}`)
      addCash(position.accountId, position.valueEur)
      continue
    }
    holdings.set(holdingKey(position.accountId, position.instrumentId), {
      units: position.valueEur / price,
      costBasis: position.costBasisEur,
    })
  }

  // Fill schedule: first session of the instrument strictly after the decision day.
  type Scheduled = { order: SimOrder; session: IsoDate }
  const scheduled: Scheduled[] = []
  const unfilled: Array<{ orderId: string; reason: string }> = []
  for (const order of input.orders) {
    const path = pathOf(order.instrumentId)
    if (!path) {
      unfilled.push({ orderId: order.id, reason: 'instrument without prices' })
      continue
    }
    const decisionDay = order.decidedAt.slice(0, 10)
    const next = path.dates.find(date => date > decisionDay)
    if (!next) {
      unfilled.push({ orderId: order.id, reason: 'no session after the decision' })
      continue
    }
    if (path.delistedOn && next > path.delistedOn) {
      unfilled.push({ orderId: order.id, reason: 'instrument delisted' })
      continue
    }
    scheduled.push({ order, session: next })
  }
  scheduled.sort((a, b) =>
    a.session < b.session
      ? -1
      : a.session > b.session
        ? 1
        : a.order.decidedAt < b.order.decidedAt
          ? -1
          : 1
  )

  // Realised gains per tax regime and year, losses carried forward.
  const realised = new Map<string, number>()
  const disposals = new Map<string, number>()
  const carried = new Map<string, Array<{ year: number; amount: number }>>()
  const taxesPaidByYear: Record<string, number> = {}
  let fees = 0
  let traded = 0
  const fills: SimFill[] = []

  const settleYear = (year: number) => {
    for (const regime of ['cto', 'crypto'] as const) {
      const key = `${regime}|${year}`
      const gain = realised.get(key) ?? 0
      const pool = carried.get(regime) ?? []
      const date = `${year}-12-31`
      const carryYears = rate(
        input.taxRuleSet,
        regime === 'cto' ? 'securities.lossCarryForwardYears' : 'crypto.lossCarryForwardYears',
        date,
        flags
      )
      const usable = pool.filter(loss => year - loss.year <= carryYears && loss.amount > 0)
      if (gain < 0) {
        usable.push({ year, amount: -gain })
        carried.set(regime, usable)
        continue
      }
      let taxable = gain
      for (const loss of usable) {
        const used = Math.min(loss.amount, taxable)
        loss.amount -= used
        taxable -= used
      }
      carried.set(
        regime,
        usable.filter(loss => loss.amount > 0)
      )
      if (regime === 'crypto') {
        const threshold = rate(input.taxRuleSet, 'crypto.annualExemptionThresholdEur', date, flags)
        if ((disposals.get(key) ?? 0) <= threshold) taxable = 0
        if (taxable > 0) flags.add('crypto_tax_average_cost_approximation')
      }
      if (taxable <= 0) continue
      const incomeRate = rate(
        input.taxRuleSet,
        regime === 'cto' ? 'pfu.incomeTaxRate' : 'crypto.incomeTaxRate',
        date,
        flags
      )
      const levies = rate(input.taxRuleSet, 'socialLevies.patrimoine', date, flags)
      const tax = taxable * (incomeRate + levies)
      taxesPaidByYear[String(year)] = (taxesPaidByYear[String(year)] ?? 0) + tax
      // Paid from the regime's first account (taxes are owed by the household).
      const payer = input.accounts.find(account => account.regime === regime)
      if (payer) addCash(payer.id, -tax)
    }
  }

  const liquidationTaxRate = (account: SimAccount, date: IsoDate) => {
    switch (account.regime) {
      case 'cto':
        return (
          rate(input.taxRuleSet, 'pfu.incomeTaxRate', date, flags) +
          rate(input.taxRuleSet, 'socialLevies.patrimoine', date, flags)
        )
      case 'crypto':
        return (
          rate(input.taxRuleSet, 'crypto.incomeTaxRate', date, flags) +
          rate(input.taxRuleSet, 'socialLevies.patrimoine', date, flags)
        )
      case 'pea': {
        const years = account.openedAt
          ? (Date.parse(date) - Date.parse(account.openedAt)) / (365.25 * 86_400_000)
          : 0
        const holding = rate(input.taxRuleSet, 'pea.holdingPeriodYears', date, flags)
        const levies = rate(input.taxRuleSet, 'socialLevies.placement', date, flags)
        return years >= holding
          ? levies
          : levies + rate(input.taxRuleSet, 'pfu.incomeTaxRate', date, flags)
      }
      case 'assurance_vie':
      case 'per':
        // Simplified: social levies on gains plus the PFU income-tax part (no allowance).
        flags.add(`liquidation_tax_simplified:${account.regime}`)
        return (
          rate(input.taxRuleSet, 'socialLevies.placement', date, flags) +
          rate(input.taxRuleSet, 'pfu.incomeTaxRate', date, flags)
        )
      default:
        return 0
    }
  }

  const executeFill = ({ order, session }: Scheduled) => {
    const account = accounts.get(order.accountId)
    const path = pathOf(order.instrumentId)
    if (!account || !path) {
      unfilled.push({ orderId: order.id, reason: 'unknown account or instrument' })
      return
    }
    const price = priceOn(path, session)
    if (!Number.isFinite(price) || price <= 0) {
      unfilled.push({ orderId: order.id, reason: 'no usable price at the fill session' })
      return
    }
    const key = holdingKey(order.accountId, order.instrumentId)
    const holding = holdings.get(key) ?? { units: 0, costBasis: 0 }
    if (order.side === 'BUY') {
      const requested = order.amountEur ?? 0
      const available = Math.max(0, cash.get(order.accountId) ?? 0)
      const notional = Math.min(requested, available)
      if (notional <= 0) {
        unfilled.push({ orderId: order.id, reason: 'no cash' })
        return
      }
      const cost = tradeCost(input.costModel, {
        venueId: account.venueId,
        instrument: path.instrument,
        notionalEur: notional,
      })
      const invested = Math.max(0, notional - cost.totalEur)
      holdings.set(key, {
        units: holding.units + invested / price,
        costBasis: holding.costBasis + notional,
      })
      addCash(order.accountId, -notional)
      fees += cost.totalEur
      traded += notional
      fills.push({
        orderId: order.id,
        session,
        side: 'BUY',
        accountId: order.accountId,
        instrumentId: order.instrumentId,
        notionalEur: notional,
        cost,
        realisedGainEur: 0,
        shortfallEur: requested - notional,
      })
      return
    }
    const fraction = Math.min(1, Math.max(0, order.sellFraction ?? 1))
    if (holding.units <= 0 || fraction <= 0) {
      unfilled.push({ orderId: order.id, reason: 'nothing to sell' })
      return
    }
    const units = holding.units * fraction
    const gross = units * price
    const cost = tradeCost(input.costModel, {
      venueId: account.venueId,
      instrument: path.instrument,
      notionalEur: gross,
    })
    const proceeds = gross - cost.totalEur
    const basis = holding.costBasis * fraction
    const gain = proceeds - basis
    holdings.set(key, { units: holding.units - units, costBasis: holding.costBasis - basis })
    addCash(order.accountId, proceeds)
    fees += cost.totalEur
    traded += gross
    if (account.regime === 'cto' || account.regime === 'crypto') {
      const yearKey = `${account.regime}|${session.slice(0, 4)}`
      realised.set(yearKey, (realised.get(yearKey) ?? 0) + gain)
      disposals.set(yearKey, (disposals.get(yearKey) ?? 0) + gross)
    }
    fills.push({
      orderId: order.id,
      session,
      side: 'SELL',
      accountId: order.accountId,
      instrumentId: order.instrumentId,
      notionalEur: gross,
      cost,
      realisedGainEur: gain,
      shortfallEur: 0,
    })
  }

  const valuations: SimValuation[] = []
  const flows = [...input.cashFlows].sort((a, b) => (a.date < b.date ? -1 : 1))
  let flowIndex = 0
  let fillIndex = 0
  let externalFlows = 0
  let lastDate = input.start
  let currentYear = Number(input.start.slice(0, 4))

  const accrueInterest = (from: IsoDate, to: IsoDate) => {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000
    if (days <= 0) return
    for (const account of input.accounts) {
      if (!account.cashRate) continue
      const balance = cash.get(account.id) ?? 0
      if (balance > 0) addCash(account.id, balance * account.cashRate(from) * (days / 365))
    }
  }

  const delist = (date: IsoDate) => {
    for (const [key, holding] of holdings) {
      const [accountId, instrumentId] = key.split('|') as [string, string]
      const path = pathOf(instrumentId)
      if (!path?.delistedOn || path.delistedOn > date || holding.units <= 0) continue
      const value = holding.units * priceOn(path, path.delistedOn)
      addCash(accountId, Number.isFinite(value) ? value : 0)
      const account = accounts.get(accountId)
      if (account && (account.regime === 'cto' || account.regime === 'crypto')) {
        const yearKey = `${account.regime}|${path.delistedOn.slice(0, 4)}`
        realised.set(yearKey, (realised.get(yearKey) ?? 0) + (value - holding.costBasis))
      }
      holdings.set(key, { units: 0, costBasis: 0 })
      flags.add(`delisted:${instrumentId}`)
    }
  }

  const advanceTo = (date: IsoDate) => {
    while (fillIndex < scheduled.length || flowIndex < flows.length) {
      const nextFill = scheduled[fillIndex]
      const nextFlow = flows[flowIndex]
      const fillDate = nextFill?.session ?? '9999-12-31'
      const flowDate = nextFlow?.date ?? '9999-12-31'
      const eventDate = fillDate < flowDate ? fillDate : flowDate
      if (eventDate > date) break
      while (Number(eventDate.slice(0, 4)) > currentYear) {
        accrueInterest(lastDate, `${currentYear}-12-31`)
        lastDate = `${currentYear}-12-31`
        settleYear(currentYear)
        currentYear += 1
      }
      accrueInterest(lastDate, eventDate)
      lastDate = eventDate
      delist(eventDate)
      if (flowDate <= fillDate && nextFlow) {
        addCash(nextFlow.accountId, nextFlow.amountEur)
        externalFlows += nextFlow.amountEur
        flowIndex += 1
      } else if (nextFill) {
        executeFill(nextFill)
        fillIndex += 1
      }
    }
    while (Number(date.slice(0, 4)) > currentYear) {
      accrueInterest(lastDate, `${currentYear}-12-31`)
      lastDate = `${currentYear}-12-31`
      settleYear(currentYear)
      currentYear += 1
    }
    accrueInterest(lastDate, date)
    lastDate = date
    delist(date)
  }

  for (const date of [...input.valuationDates].sort()) {
    advanceTo(date)
    const byAccount: Record<string, number> = {}
    let gross = 0
    let net = 0
    for (const account of input.accounts) {
      let value = cash.get(account.id) ?? 0
      let unrealised = 0
      for (const [key, holding] of holdings) {
        if (!key.startsWith(`${account.id}|`) || holding.units <= 0) continue
        const path = pathOf(key.slice(account.id.length + 1))
        const price = path ? priceOn(path, date) : Number.NaN
        if (!Number.isFinite(price)) {
          flags.add(`unpriced_at_valuation:${key}`)
          continue
        }
        const lineValue = holding.units * price
        value += lineValue
        unrealised += lineValue - holding.costBasis
      }
      byAccount[account.id] = value
      gross += value
      net += value - Math.max(0, unrealised) * liquidationTaxRate(account, date)
    }
    // Tax still owed on this year's realised gains (settled on 31 December).
    for (const regime of ['cto', 'crypto'] as const) {
      const pending = realised.get(`${regime}|${currentYear}`) ?? 0
      if (pending > 0) {
        const incomeRate = rate(
          input.taxRuleSet,
          regime === 'cto' ? 'pfu.incomeTaxRate' : 'crypto.incomeTaxRate',
          date,
          flags
        )
        net -=
          pending * (incomeRate + rate(input.taxRuleSet, 'socialLevies.patrimoine', date, flags))
      }
    }
    valuations.push({
      date,
      grossEur: gross,
      liquidationNetEur: net,
      byAccount,
      cumulativeExternalFlowsEur: externalFlows,
    })
  }

  for (const order of scheduled.slice(fillIndex))
    unfilled.push({ orderId: order.order.id, reason: 'after the last valuation date' })

  return {
    valuations,
    fills,
    unfilledOrders: unfilled,
    taxesPaidByYear,
    feesPaidEur: fees,
    tradedNotionalEur: traded,
    flags: [...flags].sort(),
  }
}
