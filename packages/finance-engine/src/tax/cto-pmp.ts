import {
  allocateByQuantity,
  assertIsoDate,
  assertNonEmpty,
  endOfYear,
  fromCents,
  nonNegativeCents,
  roundUnitValue,
  TaxInputError,
  toCents,
  yearOf,
} from './internal'
import type { IsoDate } from './internal'
import { computeAnnualGainTax, FRENCH_TAX_RULES_2026, resolveRule } from './rules'
import type { AnnualGainTax, TaxRuleSet } from './rules'

/**
 * Capital gains of an ordinary securities account (CTO) at the weighted average
 * acquisition price of fungible securities (prix moyen pondéré, PMP).
 *
 * Official rules (all sources retrieved 2026-10-10):
 * - CGI art. 150-0 D, 3; BOI-RPPM-PVBMI-20-10-20-40 §20: for securities of the
 *   same series bought at different prices, the acquisition price of the units
 *   sold is their weighted average acquisition value, "Cette méthode s'impose
 *   obligatoirement au contribuable". §50: sales do not change that average
 *   until new purchases of the same series.
 * - Scope, §40 of the same BOI: the principle averages every security of the
 *   series held by the tax household across all its ordinary securities
 *   accounts; §40 then admits two simplifications: "il est admis de déterminer
 *   le gain net pour chacun des membres du foyer fiscal" and, when one person
 *   uses several intermediaries, the average and the gain "peuvent être
 *   effectués de manière autonome par chacun de ces intermédiaires sans tenir
 *   compte des opérations réalisées par ailleurs, et compte par compte". The
 *   default `pmpScope: 'TAXPAYER'` is one average per instrument across all the
 *   owner's ordinary securities accounts (the owner's own share under the
 *   per-member tolerance); `pmpScope: 'ACCOUNT'` applies the per-intermediary
 *   tolerance. PEA holdings follow their own regime and must not be passed here.
 * - BOI-RPPM-PVBMI-20-10-20-10 §40-§50: acquisition fees actually borne
 *   (brokerage, commissions, taxes) increase the acquisition price; impots.gouv
 *   "Les cessions mobilières" says the same and that the sale price "peut être
 *   diminué des frais de cession".
 * - CGI art. 150-0 D, 1: the disposal price is net of the fees and taxes borne
 *   by the seller.
 * - CGI art. 150-0 D, 11; service-public F21618: the year's losses offset the
 *   year's gains in full ("Vous devez déduire la totalité des moins-values de
 *   l'année, dans la limite des plus-values"), the excess is carried forward to
 *   the gains of the 10 following years, oldest losses first.
 *
 * Amounts are EUR converted by the caller at the rate of each trade date. Not
 * modeled: corporate actions (splits, mergers, spin-offs), dismembered
 * ownership (§30), identifiable securities (§10), the progressive-scale option.
 */

export type CtoTradeSide = 'BUY' | 'SELL'

/**
 * `TAXPAYER`: one PMP per instrument across all the owner's ordinary securities
 * accounts (principle). `ACCOUNT`: one PMP per account (BOFiP §40 tolerance).
 */
export type PmpScope = 'TAXPAYER' | 'ACCOUNT'

export interface CtoTrade {
  readonly id: string
  readonly side: CtoTradeSide
  /** Key of the fungible series, normally the ISIN. */
  readonly instrumentId: string
  readonly accountId: string
  readonly date: IsoDate
  /** Units traded, > 0 (fractional units allowed). */
  readonly quantity: number
  /** Unit price in `currency`; informational (audit trail, forms). */
  readonly unitPrice: number
  readonly currency: string
  /** quantity × unit price, converted to EUR at the rate of the trade date. */
  readonly grossAmountEur: number
  /** Fees and taxes borne on the trade, in EUR at the trade date. */
  readonly feesEur: number
}

export interface CtoLossCarryForward {
  /** Year in which the net loss was realized. */
  readonly originYear: number
  readonly amountEur: number
}

export interface CtoCarryForwardBalance {
  readonly originYear: number
  readonly remainingEur: number
  /** Last year whose gains may still absorb this loss. */
  readonly lastUsableYear: number
}

export interface CtoDisposal {
  readonly tradeId: string
  readonly instrumentId: string
  readonly accountId: string
  readonly date: IsoDate
  readonly year: number
  readonly quantity: number
  readonly grossProceedsEur: number
  readonly disposalFeesEur: number
  /** Gross proceeds minus disposal fees (CGI art. 150-0 D, 1). */
  readonly netProceedsEur: number
  /** PMP per unit before the sale, acquisition fees included (informational, 6 decimals). */
  readonly weightedAverageCostEur: number
  /** Acquisition cost of the units sold (PMP × quantity, rounded to the cent). */
  readonly acquisitionCostEur: number
  /** Net proceeds minus acquisition cost; negative for a loss. */
  readonly gainEur: number
}

export interface CtoOpenPosition {
  readonly instrumentId: string
  /** `null` in `TAXPAYER` scope, where one position spans every account. */
  readonly accountId: string | null
  readonly quantity: number
  readonly totalCostEur: number
  readonly weightedAverageCostEur: number
}

export interface CtoYearSummary {
  readonly year: number
  readonly disposalCount: number
  readonly grossProceedsEur: number
  /** Sum of positive disposal results. */
  readonly gainsEur: number
  /** Sum of negative disposal results, as a positive amount. */
  readonly lossesEur: number
  /** gains − losses of the year (same-year offset). */
  readonly netResultEur: number
  readonly carryForwardUsed: readonly CtoLossCarryForward[]
  /** Net gain after all offsets: form 2042 C box 3VG. */
  readonly taxableNetGainEur: number
  /** Net loss of the year, carried forward: form 2042 C box 3VH. */
  readonly netLossEur: number
  /** Losses whose 10-year window closed before this year. */
  readonly expiredCarryForwards: readonly CtoLossCarryForward[]
  readonly carryForwardsAfter: readonly CtoCarryForwardBalance[]
}

export interface CtoCapitalGains {
  readonly ruleSetId: string
  readonly pmpScope: PmpScope
  readonly disposals: readonly CtoDisposal[]
  readonly openPositions: readonly CtoOpenPosition[]
  /** Years with at least one disposal, ascending. */
  readonly years: readonly CtoYearSummary[]
}

export interface CtoComputationOptions {
  readonly pmpScope?: PmpScope
  /**
   * Net losses of years before the first disposal year of the history that are
   * still available (e.g. from earlier 2074 returns or another broker).
   */
  readonly openingLossCarryForwards?: readonly CtoLossCarryForward[]
  readonly ruleSet?: TaxRuleSet
}

/** Tolerance on unit quantities (fractional shares): below it a position is empty. */
const QUANTITY_EPSILON = 1e-9

interface PositionState {
  readonly instrumentId: string
  readonly accountId: string | null
  quantity: number
  costCents: number
}

interface CarryForwardState {
  readonly originYear: number
  remainingCents: number
}

const validateTrade = (trade: CtoTrade, index: number): void => {
  const field = `trades[${index}]`
  assertNonEmpty(trade.id, `${field}.id`)
  assertNonEmpty(trade.instrumentId, `${field}.instrumentId`)
  assertNonEmpty(trade.accountId, `${field}.accountId`)
  assertNonEmpty(trade.currency, `${field}.currency`)
  assertIsoDate(trade.date, `${field}.date`)
  if (!Number.isFinite(trade.quantity) || trade.quantity <= 0) {
    throw new TaxInputError('INVALID_INPUT', `${field}.quantity must be > 0, got ${trade.quantity}`)
  }
  if (!Number.isFinite(trade.unitPrice) || trade.unitPrice < 0) {
    throw new TaxInputError('INVALID_INPUT', `${field}.unitPrice must be >= 0`)
  }
}

const positionKey = (scope: PmpScope, trade: CtoTrade): string =>
  scope === 'ACCOUNT' ? JSON.stringify([trade.accountId, trade.instrumentId]) : trade.instrumentId

const unitCost = (costCents: number, quantity: number): number =>
  roundUnitValue(costCents / quantity / 100)

/**
 * Replays an ordered trade history (dates must not decrease; same-day trades
 * keep their given order) and returns every disposal, the open positions and
 * the yearly netting with the 10-year loss carry-forward.
 *
 * The history must contain every taxable securities disposal of the household
 * for the years it covers, otherwise the yearly net is partial. Throws
 * `TaxInputError` on invalid input, unordered dates (`UNORDERED_EVENTS`) or a
 * sale exceeding the position (`OVERSOLD_POSITION`, usually a gap in history).
 */
export const computeCtoCapitalGains = (
  trades: readonly CtoTrade[],
  options: CtoComputationOptions = {}
): CtoCapitalGains => {
  const ruleSet = options.ruleSet ?? FRENCH_TAX_RULES_2026
  const pmpScope = options.pmpScope ?? 'TAXPAYER'
  const positions = new Map<string, PositionState>()
  const disposals: CtoDisposal[] = []
  let previousDate: IsoDate | null = null

  for (const [index, trade] of trades.entries()) {
    validateTrade(trade, index)
    if (previousDate !== null && trade.date < previousDate) {
      throw new TaxInputError(
        'UNORDERED_EVENTS',
        `trades[${index}] (${trade.date}) is dated before the previous trade (${previousDate})`
      )
    }
    previousDate = trade.date
    const grossCents = nonNegativeCents(trade.grossAmountEur, `trades[${index}].grossAmountEur`)
    const feesCents = nonNegativeCents(trade.feesEur, `trades[${index}].feesEur`)
    const key = positionKey(pmpScope, trade)
    const position = positions.get(key) ?? {
      instrumentId: trade.instrumentId,
      accountId: pmpScope === 'ACCOUNT' ? trade.accountId : null,
      quantity: 0,
      costCents: 0,
    }

    if (trade.side === 'BUY') {
      // Acquisition fees increase the acquisition price (BOI-RPPM-PVBMI-20-10-20-10 §40).
      position.quantity += trade.quantity
      position.costCents += grossCents + feesCents
      positions.set(key, position)
      continue
    }

    if (trade.quantity > position.quantity + QUANTITY_EPSILON) {
      throw new TaxInputError(
        'OVERSOLD_POSITION',
        `trades[${index}] sells ${trade.quantity} ${trade.instrumentId} but the history holds ${position.quantity}`
      )
    }
    const closesPosition = trade.quantity >= position.quantity - QUANTITY_EPSILON
    const costCents = closesPosition
      ? position.costCents
      : allocateByQuantity(position.costCents, trade.quantity, position.quantity)
    const netCents = grossCents - feesCents
    disposals.push({
      tradeId: trade.id,
      instrumentId: trade.instrumentId,
      accountId: trade.accountId,
      date: trade.date,
      year: yearOf(trade.date),
      quantity: trade.quantity,
      grossProceedsEur: fromCents(grossCents),
      disposalFeesEur: fromCents(feesCents),
      netProceedsEur: fromCents(netCents),
      weightedAverageCostEur: unitCost(position.costCents, position.quantity),
      acquisitionCostEur: fromCents(costCents),
      gainEur: fromCents(netCents - costCents),
    })
    if (closesPosition) {
      positions.delete(key)
    } else {
      position.quantity -= trade.quantity
      position.costCents -= costCents
    }
  }

  return {
    ruleSetId: ruleSet.id,
    pmpScope,
    disposals,
    openPositions: [...positions.values()].map(position => ({
      instrumentId: position.instrumentId,
      accountId: position.accountId,
      quantity: position.quantity,
      totalCostEur: fromCents(position.costCents),
      weightedAverageCostEur: unitCost(position.costCents, position.quantity),
    })),
    years: summarizeYears(disposals, options.openingLossCarryForwards ?? [], ruleSet),
  }
}

const toCarryForward = ({
  originYear,
  remainingCents,
}: CarryForwardState): CtoLossCarryForward => ({
  originYear,
  amountEur: fromCents(remainingCents),
})

const summarizeYears = (
  disposals: readonly CtoDisposal[],
  opening: readonly CtoLossCarryForward[],
  ruleSet: TaxRuleSet
): CtoYearSummary[] => {
  const byYear = new Map<number, CtoDisposal[]>()
  for (const disposal of disposals) {
    const yearDisposals = byYear.get(disposal.year) ?? []
    yearDisposals.push(disposal)
    byYear.set(disposal.year, yearDisposals)
  }
  const firstYear = disposals[0]?.year
  let carryForwards: CarryForwardState[] = opening
    .map((loss, index) => {
      const field = `openingLossCarryForwards[${index}]`
      if (!Number.isInteger(loss.originYear)) {
        throw new TaxInputError('INVALID_INPUT', `${field}.originYear must be an integer year`)
      }
      if (firstYear !== undefined && loss.originYear >= firstYear) {
        throw new TaxInputError(
          'INVALID_INPUT',
          `${field}.originYear (${loss.originYear}) must precede the first disposal year of the history (${firstYear})`
        )
      }
      const remainingCents = toCents(loss.amountEur, `${field}.amountEur`)
      if (remainingCents <= 0) {
        throw new TaxInputError('INVALID_INPUT', `${field}.amountEur must be > 0`)
      }
      return { originYear: loss.originYear, remainingCents }
    })
    .sort((left, right) => left.originYear - right.originYear)

  const summaries: CtoYearSummary[] = []
  for (const [year, yearDisposals] of byYear) {
    const horizon = resolveRule(ruleSet, 'securities.lossCarryForwardYears', endOfYear(year)).value
    const expired = carryForwards.filter(loss => loss.originYear + horizon < year)
    carryForwards = carryForwards.filter(loss => loss.originYear + horizon >= year)

    let gainsCents = 0
    let lossesCents = 0
    let grossCents = 0
    for (const disposal of yearDisposals) {
      const resultCents = toCents(disposal.gainEur, 'gain')
      grossCents += toCents(disposal.grossProceedsEur, 'grossProceeds')
      if (resultCents >= 0) {
        gainsCents += resultCents
      } else {
        lossesCents -= resultCents
      }
    }
    const netCents = gainsCents - lossesCents
    const used: CtoLossCarryForward[] = []
    let taxableCents = Math.max(netCents, 0)
    // Carried-forward losses absorb the net gain, oldest first (F21618).
    for (const loss of carryForwards) {
      const take = Math.min(loss.remainingCents, taxableCents)
      if (take > 0) {
        loss.remainingCents -= take
        taxableCents -= take
        used.push({ originYear: loss.originYear, amountEur: fromCents(take) })
      }
    }
    carryForwards = carryForwards.filter(loss => loss.remainingCents > 0)
    if (netCents < 0) {
      carryForwards.push({ originYear: year, remainingCents: -netCents })
    }

    summaries.push({
      year,
      disposalCount: yearDisposals.length,
      grossProceedsEur: fromCents(grossCents),
      gainsEur: fromCents(gainsCents),
      lossesEur: fromCents(lossesCents),
      netResultEur: fromCents(netCents),
      carryForwardUsed: used,
      taxableNetGainEur: fromCents(taxableCents),
      netLossEur: fromCents(Math.max(-netCents, 0)),
      expiredCarryForwards: expired.map(toCarryForward),
      carryForwardsAfter: carryForwards.map(loss => ({
        originYear: loss.originYear,
        remainingEur: fromCents(loss.remainingCents),
        lastUsableYear: loss.originYear + horizon,
      })),
    })
  }
  return summaries
}

/** PFU estimate of a CTO year: 12,8 % income tax + social levies on the net taxable gain (box 3VG). */
export const estimateCtoYearTax = (
  summary: CtoYearSummary,
  ruleSet: TaxRuleSet = FRENCH_TAX_RULES_2026
): AnnualGainTax =>
  computeAnnualGainTax(
    ruleSet,
    summary.year,
    toCents(summary.taxableNetGainEur, 'taxableNetGainEur'),
    'pfu.incomeTaxRate'
  )
