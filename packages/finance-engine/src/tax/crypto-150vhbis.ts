import {
  assertIsoDate,
  assertNonEmpty,
  endOfYear,
  fromCents,
  mulDivRound,
  nonNegativeCents,
  positiveCents,
  TaxInputError,
  toCents,
  yearOf,
} from './internal'
import type { IsoDate } from './internal'
import { computeAnnualGainTax, FRENCH_TAX_RULES_2026, resolveRule } from './rules'
import type { AnnualGainTax, TaxRuleSet } from './rules'

/**
 * Occasional disposals of digital assets by an individual: CGI art. 150 VH bis,
 * global-portfolio method. Sources (retrieved 2026-10-10): BOI-RPPM-PVBMC-30-10
 * (champ d'application), BOI-RPPM-PVBMC-30-20 (base d'imposition), impots.gouv
 * « Comment déclarer les plus ou moins values sur cessions d'actifs numériques ».
 *
 * - Taxable events (30-10 §70): disposal for legal tender, for a good other
 *   than a digital asset, for a service, or an exchange between digital assets
 *   with a soulte. Exchanges without soulte between digital assets are
 *   deferred (sursis, §80): they only change the composition of the portfolio,
 *   which this module never needs because the global portfolio value is an
 *   input of each taxable disposal.
 * - Gain (30-20 §1): disposal price − total acquisition price × disposal price
 *   / global portfolio value.
 * - Fees (30-20 §50): deductible disposal fees, whatever they are (including
 *   fees paid in digital assets to platforms or miners, treated as one
 *   operation with the disposal), are deducted from the disposal price of the
 *   first term only: they "ne viennent pas en diminution du prix de cession"
 *   used in the quotient.
 * - Total acquisition price (30-20 §70-§110): sum of the prices paid in legal
 *   tender, or in goods and services (soulte paid included), for the
 *   acquisitions; after each taxable disposal it is reduced by the fraction of
 *   initial capital that disposal contained (the subtracted term above). §110
 *   example: 1 000 € bought, 450 € sold out of a 1 200 € portfolio → gain 75 €,
 *   price reduced to 625 €; then the whole 1 300 € portfolio sold → gain 675 €.
 * - Global portfolio value (30-20 §140): value at the moment of the disposal,
 *   before it, of every digital asset held by the tax household, wherever held.
 * - EUR conversion (30-20 §10): at the rate of each operation date; the inputs
 *   are already EUR.
 * - Exemption (30-10 §90-§110): no tax when the gross disposal prices of the
 *   year ("montant annuel brut des cessions"), exchanges in sursis excluded,
 *   total 305 € or less; above it every disposal of the year is taxed (four
 *   100 € disposals → the whole 120 € gain is taxed).
 * - Losses (30-20 §160-§170): offset the gains of the same year only; a net
 *   loss is neither carried forward nor offset against other gains.
 *
 * Acquisition fees: BOI-RPPM-PVBMC-30-20 does not mention them. `amountPaidEur`
 * is the total amount paid in legal tender, fees charged on the purchase
 * included, read as the "prix effectivement acquitté" (UNVERIFIED reading).
 *
 * Stablecoins: no official source distinguishes e-money tokens (USDC, EURC)
 * from other digital assets for this formula, so they are treated alike:
 * crypto → stablecoin is a deferred exchange, stablecoin → EUR a taxable
 * disposal, and stablecoin balances count in the portfolio value. UNCERTAIN:
 * post-MiCA tax status of EMTs (research ledger RG-08) and PLF 2027 proposals
 * to tax crypto → stablecoin conversions (RG-14, HH-36).
 *
 * Not modeled: exchanges with soulte (taxable, with the acquisition-price
 * reduction of 30-20 §120), professional activity, the progressive-scale
 * option (box 3CN), and history before 2019-01-01: per 30-20 §130 the caller
 * supplies the opening total acquisition price of the assets held on that date.
 */

/** What the taxpayer received in a taxable disposal. */
export type CryptoDisposalConsideration = 'FIAT' | 'GOODS_OR_SERVICES'

export type CryptoTaxEvent =
  | {
      readonly kind: 'ACQUISITION'
      readonly id: string
      readonly date: IsoDate
      /** Legal tender paid (fees included), or value of the goods or services given. */
      readonly amountPaidEur: number
    }
  | {
      /** Exchange between digital assets without soulte (stablecoins included): deferred. */
      readonly kind: 'EXCHANGE'
      readonly id: string
      readonly date: IsoDate
    }
  | {
      readonly kind: 'DISPOSAL'
      readonly id: string
      readonly date: IsoDate
      readonly consideration: CryptoDisposalConsideration
      /** Price received, before fees (form 2086 "prix de cession"). */
      readonly proceedsEur: number
      readonly feesEur: number
      /** Value of every digital asset of the household just before the disposal. */
      readonly portfolioValueEur: number
    }

export interface CryptoDisposal {
  readonly eventId: string
  readonly date: IsoDate
  readonly year: number
  readonly consideration: CryptoDisposalConsideration
  readonly portfolioValueEur: number
  readonly proceedsEur: number
  readonly feesEur: number
  readonly netProceedsEur: number
  /** Net total acquisition price of the portfolio before this disposal. */
  readonly totalAcquisitionPriceBeforeEur: number
  /** Fraction of initial capital: total acquisition price × proceeds / portfolio value. */
  readonly acquisitionFractionEur: number
  /** Net proceeds minus the acquisition fraction; negative for a loss. */
  readonly gainEur: number
  readonly totalAcquisitionPriceAfterEur: number
}

export interface CryptoYearSummary {
  readonly year: number
  readonly disposalCount: number
  readonly deferredExchangeCount: number
  /** Gross disposal prices of the year, the basis of the exemption test. */
  readonly totalProceedsEur: number
  readonly exemptionThresholdEur: number
  readonly exempt: boolean
  readonly gainsEur: number
  readonly lossesEur: number
  readonly netResultEur: number
  /** Box 3AN when positive and not exempt. */
  readonly taxableNetGainEur: number
  /** Box 3BN; lost, never carried forward. */
  readonly netLossEur: number
}

export interface CryptoCapitalGains {
  readonly ruleSetId: string
  readonly disposals: readonly CryptoDisposal[]
  /** Years with at least one taxable disposal, ascending. */
  readonly years: readonly CryptoYearSummary[]
  readonly totalAcquisitionPriceEur: number
}

export interface CryptoComputationOptions {
  /**
   * Net total acquisition price at the start of the history: the portfolio held
   * on 2019-01-01 (BOI-RPPM-PVBMC-30-20 §130) or the closing value of the last
   * filed form 2086 when the history starts later.
   */
  readonly openingTotalAcquisitionPriceEur?: number
  readonly ruleSet?: TaxRuleSet
}

const FIRST_SUPPORTED_DATE: IsoDate = '2019-01-01'

/**
 * Replays an ordered event history (dates must not decrease) of the whole
 * household (every platform and wallet) and returns each taxable disposal and
 * the yearly totals. Throws `TaxInputError` on invalid input, unordered dates,
 * pre-2019 events, or a rule set in which the modeled regime no longer holds.
 */
export const computeCryptoCapitalGains = (
  events: readonly CryptoTaxEvent[],
  options: CryptoComputationOptions = {}
): CryptoCapitalGains => {
  const ruleSet = options.ruleSet ?? FRENCH_TAX_RULES_2026
  let totalAcquisitionCents = nonNegativeCents(
    options.openingTotalAcquisitionPriceEur ?? 0,
    'openingTotalAcquisitionPriceEur'
  )
  const disposals: CryptoDisposal[] = []
  const exchangesByYear = new Map<number, number>()
  let previousDate: IsoDate | null = null

  for (const [index, event] of events.entries()) {
    const field = `events[${index}]`
    assertNonEmpty(event.id, `${field}.id`)
    assertIsoDate(event.date, `${field}.date`)
    if (event.date < FIRST_SUPPORTED_DATE) {
      throw new TaxInputError(
        'UNSUPPORTED_PERIOD',
        `${field} is dated ${event.date}: article 150 VH bis applies from ${FIRST_SUPPORTED_DATE}; pass the acquisition price of the assets held on that date as openingTotalAcquisitionPriceEur (BOI-RPPM-PVBMC-30-20 §130)`
      )
    }
    if (previousDate !== null && event.date < previousDate) {
      throw new TaxInputError(
        'UNORDERED_EVENTS',
        `${field} (${event.date}) is dated before the previous event (${previousDate})`
      )
    }
    previousDate = event.date

    switch (event.kind) {
      case 'ACQUISITION':
        totalAcquisitionCents += nonNegativeCents(event.amountPaidEur, `${field}.amountPaidEur`)
        break
      case 'EXCHANGE': {
        const deferral = resolveRule(ruleSet, 'crypto.exchangeWithoutSoulteDeferred', event.date)
        if (!deferral.value) {
          throw new TaxInputError(
            'UNSUPPORTED_PERIOD',
            `${field}: rule set ${ruleSet.id} taxes exchanges between digital assets on ${event.date}; this model only covers the sursis regime`
          )
        }
        const year = yearOf(event.date)
        exchangesByYear.set(year, (exchangesByYear.get(year) ?? 0) + 1)
        break
      }
      case 'DISPOSAL': {
        const proceedsCents = positiveCents(event.proceedsEur, `${field}.proceedsEur`)
        const feesCents = nonNegativeCents(event.feesEur, `${field}.feesEur`)
        const portfolioCents = positiveCents(event.portfolioValueEur, `${field}.portfolioValueEur`)
        if (proceedsCents > portfolioCents) {
          throw new TaxInputError(
            'INVALID_INPUT',
            `${field}: proceeds (${event.proceedsEur}) exceed the global portfolio value (${event.portfolioValueEur}) measured before the disposal`
          )
        }
        // Fees reduce the first term only, never the quotient (BOI-RPPM-PVBMC-30-20 §50).
        const fractionCents = mulDivRound(totalAcquisitionCents, proceedsCents, portfolioCents)
        const netCents = proceedsCents - feesCents
        disposals.push({
          eventId: event.id,
          date: event.date,
          year: yearOf(event.date),
          consideration: event.consideration,
          portfolioValueEur: fromCents(portfolioCents),
          proceedsEur: fromCents(proceedsCents),
          feesEur: fromCents(feesCents),
          netProceedsEur: fromCents(netCents),
          totalAcquisitionPriceBeforeEur: fromCents(totalAcquisitionCents),
          acquisitionFractionEur: fromCents(fractionCents),
          gainEur: fromCents(netCents - fractionCents),
          totalAcquisitionPriceAfterEur: fromCents(totalAcquisitionCents - fractionCents),
        })
        totalAcquisitionCents -= fractionCents
        break
      }
    }
  }

  return {
    ruleSetId: ruleSet.id,
    disposals,
    years: summarizeYears(disposals, exchangesByYear, ruleSet),
    totalAcquisitionPriceEur: fromCents(totalAcquisitionCents),
  }
}

const summarizeYears = (
  disposals: readonly CryptoDisposal[],
  exchangesByYear: ReadonlyMap<number, number>,
  ruleSet: TaxRuleSet
): CryptoYearSummary[] => {
  const byYear = new Map<number, CryptoDisposal[]>()
  for (const disposal of disposals) {
    const yearDisposals = byYear.get(disposal.year) ?? []
    yearDisposals.push(disposal)
    byYear.set(disposal.year, yearDisposals)
  }

  return [...byYear].map(([year, yearDisposals]) => {
    const date = endOfYear(year)
    const carryForward = resolveRule(ruleSet, 'crypto.lossCarryForwardYears', date)
    if (carryForward.value !== 0) {
      throw new TaxInputError(
        'UNSUPPORTED_PERIOD',
        `rule set ${ruleSet.id} carries digital-asset losses forward in ${year}; this model only covers same-year offsets`
      )
    }
    const thresholdCents = toCents(
      resolveRule(ruleSet, 'crypto.annualExemptionThresholdEur', date).value,
      'crypto.annualExemptionThresholdEur'
    )
    let totalProceedsCents = 0
    let gainsCents = 0
    let lossesCents = 0
    for (const disposal of yearDisposals) {
      totalProceedsCents += toCents(disposal.proceedsEur, 'proceeds')
      const resultCents = toCents(disposal.gainEur, 'gain')
      if (resultCents >= 0) {
        gainsCents += resultCents
      } else {
        lossesCents -= resultCents
      }
    }
    const netCents = gainsCents - lossesCents
    const exempt = totalProceedsCents <= thresholdCents
    return {
      year,
      disposalCount: yearDisposals.length,
      deferredExchangeCount: exchangesByYear.get(year) ?? 0,
      totalProceedsEur: fromCents(totalProceedsCents),
      exemptionThresholdEur: fromCents(thresholdCents),
      exempt,
      gainsEur: fromCents(gainsCents),
      lossesEur: fromCents(lossesCents),
      netResultEur: fromCents(netCents),
      taxableNetGainEur: exempt ? 0 : fromCents(Math.max(netCents, 0)),
      netLossEur: fromCents(Math.max(-netCents, 0)),
    }
  })
}

/** Flat-rate estimate of a digital-asset year: 12,8 % income tax + social levies on box 3AN. */
export const estimateCryptoYearTax = (
  summary: CryptoYearSummary,
  ruleSet: TaxRuleSet = FRENCH_TAX_RULES_2026
): AnnualGainTax =>
  computeAnnualGainTax(
    ruleSet,
    summary.year,
    toCents(summary.taxableNetGainEur, 'taxableNetGainEur'),
    'crypto.incomeTaxRate'
  )
