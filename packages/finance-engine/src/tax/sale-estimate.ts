import { computeCryptoCapitalGains, estimateCryptoYearTax } from './crypto-150vhbis'
import type {
  CryptoComputationOptions,
  CryptoDisposalConsideration,
  CryptoTaxEvent,
} from './crypto-150vhbis'
import { computeCtoCapitalGains, estimateCtoYearTax } from './cto-pmp'
import type { CtoComputationOptions, CtoLossCarryForward, CtoTrade, PmpScope } from './cto-pmp'
import {
  addYears,
  applyRate,
  assertIsoDate,
  formatEur,
  formatRate,
  fromCents,
  mulDivRound,
  nonNegativeCents,
  positiveCents,
  TaxInputError,
  toCents,
  yearOf,
} from './internal'
import type { IsoDate } from './internal'
import { computePeaWithdrawalTax } from './pea'
import type { PeaWithdrawalReason } from './pea'
import { FRENCH_TAX_RULES_2026, resolveRule, TAX_SOURCE_URLS } from './rules'
import type { AnnualGainTax, TaxRuleKey, TaxRuleSet } from './rules'

/**
 * Tax triggered by a sale (REDUCE / SELL) per wrapper, priced before the
 * decision engine recommends it (docs/finance-os-intelligence/05 §10.4:
 * "Fiscalité de la vente calculée avant de recommander"). Each result carries
 * French reasoning lines for the owner and the URLs of the rules used.
 *
 * - `estimated`: tax of the sale. For CTO and CRYPTO it is the change of the
 *   sale year's tax, so same-year offsets, carried-forward losses and the 305 €
 *   threshold are included; it is negative when realizing a loss lowers the
 *   year's tax (HARVEST).
 * - `insufficient_data`: a needed input is missing (`missing` names it); the
 *   module never guesses an acquisition cost, a plan state or a tax bracket.
 * - `unsupported`: the case is outside the modeled regimes.
 */

export type SaleTaxWrapper = 'PEA' | 'CTO' | 'CRYPTO' | 'ASSURANCE_VIE' | 'PER' | 'LIVRET'

interface SaleTaxInputBase {
  readonly saleDate: IsoDate
  /** Gross proceeds of the sale (or amount withdrawn), EUR. */
  readonly saleProceedsEur: number
  readonly ruleSet?: TaxRuleSet
}

export interface PeaPlanState {
  /** Date of the first payment. */
  readonly openingDate: IsoDate
  /** Plan value before the withdrawal (securities + cash). */
  readonly planValueEur: number
  readonly totalContributionsEur: number
  readonly contributionsAllocatedToPriorWithdrawalsEur?: number
}

export interface PeaSaleInput extends SaleTaxInputBase {
  readonly wrapper: 'PEA'
  /** false: the cash stays in the plan (untaxed arbitrage); true: it is withdrawn. */
  readonly withdrawProceeds: boolean
  readonly plan?: PeaPlanState
  readonly withdrawalReason?: PeaWithdrawalReason
}

export interface CtoSaleInput extends SaleTaxInputBase {
  readonly wrapper: 'CTO'
  readonly instrumentId: string
  readonly accountId: string
  readonly quantity: number
  readonly feesEur: number
  /** Every CTO trade of the household up to the sale date, ordered (see `computeCtoCapitalGains`). */
  readonly history?: readonly CtoTrade[]
  readonly openingLossCarryForwards?: readonly CtoLossCarryForward[]
  readonly pmpScope?: PmpScope
}

export interface CryptoSaleInput extends SaleTaxInputBase {
  readonly wrapper: 'CRYPTO'
  /** `CRYPTO`: exchange for another digital asset, stablecoins included, without soulte. */
  readonly consideration: CryptoDisposalConsideration | 'CRYPTO'
  readonly feesEur: number
  /** Value of every digital asset of the household just before the sale. */
  readonly portfolioValueEur?: number
  /** Every acquisition, exchange and disposal since 2019 (or since the opening price). */
  readonly history?: readonly CryptoTaxEvent[]
  readonly openingTotalAcquisitionPriceEur?: number
}

export interface AssuranceVieContractState {
  /** Effective date of the contract; the 8 years run from it. */
  readonly openingDate: IsoDate
  /** Surrender value before this surrender. */
  readonly contractValueEur: number
  /** Premiums paid minus the premium share of earlier partial surrenders (BOI-RPPM-RCM-20-10-20-50 §90). */
  readonly premiumsNotRepaidEur: number
  /** Premiums paid before 2017-09-27 still in the contract: their regime is not modeled. */
  readonly premiumsPaidBefore20170927Eur: number
  /** Premiums not repaid on every contract of the insured (150 000 € test), needed from 8 years. */
  readonly insuredPremiumsNotRepaidAllContractsEur?: number
}

export interface AssuranceVieSaleInput extends SaleTaxInputBase {
  readonly wrapper: 'ASSURANCE_VIE'
  /** false: arbitrage inside the contract (untaxed); true: surrender of the proceeds. */
  readonly withdrawProceeds: boolean
  readonly contract?: AssuranceVieContractState
  /** Single person or couple taxed jointly, for the annual allowance. */
  readonly household?: 'SINGLE' | 'COUPLE'
  /** Allowance already used this year by other surrenders (every contract). */
  readonly allowanceUsedThisYearEur?: number
}

export type PerExitReason = 'RETIREMENT' | 'MAIN_RESIDENCE_PURCHASE' | 'LIFE_ACCIDENT'

export interface PerPlanState {
  readonly planValueEur: number
  /** Voluntary contributions deducted from taxable income and still in the plan. */
  readonly deductedContributionsEur: number
  readonly nonDeductedContributionsEur: number
}

export interface PerSaleInput extends SaleTaxInputBase {
  readonly wrapper: 'PER'
  /** false: arbitrage inside the plan (untaxed); true: exit of the proceeds. */
  readonly withdrawProceeds: boolean
  readonly exitReason?: PerExitReason
  readonly plan?: PerPlanState
  /** Marginal income-tax rate (TMI), e.g. 0.3; needed when deducted contributions leave the plan. */
  readonly marginalIncomeTaxRate?: number
}

export type LivretKind = 'LIVRET_A' | 'LDDS' | 'LEP'

export interface LivretSaleInput extends SaleTaxInputBase {
  readonly wrapper: 'LIVRET'
  readonly livret: LivretKind
}

export type SaleTaxInput =
  | PeaSaleInput
  | CtoSaleInput
  | CryptoSaleInput
  | AssuranceVieSaleInput
  | PerSaleInput
  | LivretSaleInput

export interface EstimatedSaleTax {
  readonly status: 'estimated'
  readonly wrapper: SaleTaxWrapper
  readonly saleDate: IsoDate
  readonly ruleSetId: string
  /** Gain realized for tax purposes; null when nothing is realized (arbitrage, deferred exchange, livret). */
  readonly realizedGainEur: number | null
  readonly incomeTaxEur: number
  readonly socialLeviesEur: number
  /** Income tax + social levies; negative when the sale lowers the year's tax (CTO, CRYPTO). */
  readonly totalTaxEur: number
  /** The sale closes the wrapper and loses its tax seniority. */
  readonly closesWrapper: boolean
  readonly reasoning: readonly string[]
  readonly sourceUrls: readonly string[]
}

export interface InsufficientDataSaleTax {
  readonly status: 'insufficient_data'
  readonly wrapper: SaleTaxWrapper
  readonly saleDate: IsoDate
  readonly missing: readonly string[]
  readonly reasoning: readonly string[]
}

export interface UnsupportedSaleTax {
  readonly status: 'unsupported'
  readonly wrapper: SaleTaxWrapper
  readonly saleDate: IsoDate
  readonly reasoning: readonly string[]
}

export type SaleTaxResult = EstimatedSaleTax | InsufficientDataSaleTax | UnsupportedSaleTax

interface EstimateFields {
  readonly realizedGainCents: number | null
  readonly incomeTaxCents: number
  readonly socialLeviesCents: number
  readonly closesWrapper: boolean
  readonly reasoning: readonly string[]
  readonly sourceUrls: readonly string[]
}

const SALE_EVENT_ID = 'estimate:sale'
const S = TAX_SOURCE_URLS

const estimated = (
  input: SaleTaxInput,
  ruleSet: TaxRuleSet,
  fields: EstimateFields
): EstimatedSaleTax => ({
  status: 'estimated',
  wrapper: input.wrapper,
  saleDate: input.saleDate,
  ruleSetId: ruleSet.id,
  realizedGainEur: fields.realizedGainCents === null ? null : fromCents(fields.realizedGainCents),
  incomeTaxEur: fromCents(fields.incomeTaxCents),
  socialLeviesEur: fromCents(fields.socialLeviesCents),
  totalTaxEur: fromCents(fields.incomeTaxCents + fields.socialLeviesCents),
  closesWrapper: fields.closesWrapper,
  reasoning: fields.reasoning,
  sourceUrls: [...new Set(fields.sourceUrls)],
})

const untaxedArbitrage = (
  input: SaleTaxInput,
  ruleSet: TaxRuleSet,
  line: string,
  sourceUrl: string
): EstimatedSaleTax =>
  estimated(input, ruleSet, {
    realizedGainCents: null,
    incomeTaxCents: 0,
    socialLeviesCents: 0,
    closesWrapper: false,
    reasoning: [line],
    sourceUrls: [sourceUrl],
  })

const insufficient = (
  input: SaleTaxInput,
  missing: readonly string[],
  reasoning: readonly string[]
): InsufficientDataSaleTax => ({
  status: 'insufficient_data',
  wrapper: input.wrapper,
  saleDate: input.saleDate,
  missing,
  reasoning,
})

const unsupported = (input: SaleTaxInput, reasoning: readonly string[]): UnsupportedSaleTax => ({
  status: 'unsupported',
  wrapper: input.wrapper,
  saleDate: input.saleDate,
  reasoning,
})

const assertRate = (rate: number, field: string): void => {
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new TaxInputError('INVALID_INPUT', `${field} must be a rate between 0 and 1, got ${rate}`)
  }
}

const assertHistoryBefore = (
  dates: readonly { id: string; date: IsoDate }[],
  saleDate: IsoDate
) => {
  const later = dates.find(event => event.date > saleDate)
  if (later !== undefined) {
    throw new TaxInputError(
      'INVALID_INPUT',
      `history entry ${later.id} (${later.date}) is dated after the sale (${saleDate})`
    )
  }
}

/** Display only: up to 6 decimals (fractional shares, crypto units), French comma. */
const trimDecimals = (value: number, digits: number): string =>
  String(Number(value.toFixed(digits))).replace('.', ',')

const formatQuantity = (quantity: number): string => trimDecimals(quantity, 6)

const formatUnitEur = (value: number): string => `${trimDecimals(value, 4)} €`

/** Change of a year's tax caused by the sale, in cents. */
const yearTaxDelta = (withSale: AnnualGainTax, withoutSale: AnnualGainTax | null) => ({
  incomeTaxCents:
    toCents(withSale.incomeTaxEur, 'incomeTax') -
    (withoutSale === null ? 0 : toCents(withoutSale.incomeTaxEur, 'incomeTax')),
  socialLeviesCents:
    toCents(withSale.socialLeviesEur, 'socialLevies') -
    (withoutSale === null ? 0 : toCents(withoutSale.socialLeviesEur, 'socialLevies')),
})

const describeYearTax = (
  year: number,
  tax: AnnualGainTax,
  delta: { incomeTaxCents: number; socialLeviesCents: number }
): string => {
  const total = delta.incomeTaxCents + delta.socialLeviesCents
  const rates = `${formatRate(tax.incomeTaxRate)} d’impôt sur le revenu + ${formatRate(tax.socialLevyRate)} de prélèvements sociaux`
  if (total < 0) {
    return `Économie d’impôt sur l’année ${year} : ${formatEur(-total)} (${rates}).`
  }
  return `Impôt supplémentaire sur l’année ${year} : ${formatEur(total)} (${rates} sur la base imposable).`
}

type HistoryAttempt<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string }

/** A sale beyond the reconstructed position means the history has a gap: reported, not thrown. */
const withHistoryGap = <T>(compute: () => T): HistoryAttempt<T> => {
  try {
    return { ok: true, value: compute() }
  } catch (error) {
    if (error instanceof TaxInputError && error.code === 'OVERSOLD_POSITION') {
      return { ok: false, message: error.message }
    }
    throw error
  }
}

const estimatePeaSale = (input: PeaSaleInput): SaleTaxResult => {
  const ruleSet = input.ruleSet ?? FRENCH_TAX_RULES_2026
  positiveCents(input.saleProceedsEur, 'saleProceedsEur')
  if (!input.withdrawProceeds) {
    return untaxedArbitrage(
      input,
      ruleSet,
      'Vente à l’intérieur du PEA : aucune imposition tant que les sommes restent dans le plan ; l’impôt n’intervient qu’au retrait.',
      S.peaTax
    )
  }
  const { plan } = input
  if (plan === undefined) {
    return insufficient(
      input,
      ['plan'],
      [
        'Retrait du PEA : la date du premier versement, la valeur du plan et le cumul des versements sont nécessaires pour calculer le gain net et une éventuelle clôture.',
      ]
    )
  }
  const result = computePeaWithdrawalTax({
    openingDate: plan.openingDate,
    withdrawalDate: input.saleDate,
    withdrawalAmountEur: input.saleProceedsEur,
    planValueEur: plan.planValueEur,
    totalContributionsEur: plan.totalContributionsEur,
    ...(plan.contributionsAllocatedToPriorWithdrawalsEur === undefined
      ? {}
      : {
          contributionsAllocatedToPriorWithdrawalsEur:
            plan.contributionsAllocatedToPriorWithdrawalsEur,
        }),
    ...(input.withdrawalReason === undefined ? {} : { reason: input.withdrawalReason }),
    ruleSet,
  })
  return estimated(input, ruleSet, {
    realizedGainCents: toCents(result.gainEur, 'gain'),
    incomeTaxCents: toCents(result.incomeTaxEur, 'incomeTax'),
    socialLeviesCents: toCents(result.socialLeviesEur, 'socialLevies'),
    closesWrapper: result.closesPlan,
    reasoning: result.reasoning,
    sourceUrls: result.sourceUrls,
  })
}

const estimateCtoSale = (input: CtoSaleInput): SaleTaxResult => {
  const ruleSet = input.ruleSet ?? FRENCH_TAX_RULES_2026
  const { history } = input
  if (history === undefined) {
    return insufficient(
      input,
      ['history'],
      [
        'CTO : l’historique des achats est nécessaire ; sans lui le prix moyen pondéré d’acquisition ne peut pas être reconstitué.',
      ]
    )
  }
  assertHistoryBefore(history, input.saleDate)
  const options: CtoComputationOptions = {
    ruleSet,
    ...(input.pmpScope === undefined ? {} : { pmpScope: input.pmpScope }),
    ...(input.openingLossCarryForwards === undefined
      ? {}
      : { openingLossCarryForwards: input.openingLossCarryForwards }),
  }
  const sale: CtoTrade = {
    id: SALE_EVENT_ID,
    side: 'SELL',
    instrumentId: input.instrumentId,
    accountId: input.accountId,
    date: input.saleDate,
    quantity: input.quantity,
    unitPrice: input.saleProceedsEur / input.quantity,
    currency: 'EUR',
    grossAmountEur: input.saleProceedsEur,
    feesEur: input.feesEur,
  }
  const baseline = withHistoryGap(() => computeCtoCapitalGains(history, options))
  if (!baseline.ok) {
    return insufficient(
      input,
      ['history'],
      [
        `CTO : historique incomplet, une vente passée dépasse la position reconstituée (${baseline.message}).`,
      ]
    )
  }
  const withSale = withHistoryGap(() => computeCtoCapitalGains([...history, sale], options))
  if (!withSale.ok) {
    return insufficient(
      input,
      ['history'],
      [
        `CTO : l’historique ne couvre pas les ${formatQuantity(input.quantity)} titres vendus (${withSale.message}).`,
      ]
    )
  }

  const year = yearOf(input.saleDate)
  const disposal = withSale.value.disposals.at(-1)
  const yearWith = withSale.value.years.find(summary => summary.year === year)
  if (disposal?.tradeId !== SALE_EVENT_ID || yearWith === undefined) {
    throw new Error('The simulated sale is missing from the CTO computation')
  }
  const yearWithout = baseline.value.years.find(summary => summary.year === year)
  const taxWith = estimateCtoYearTax(yearWith, ruleSet)
  const taxWithout = yearWithout === undefined ? null : estimateCtoYearTax(yearWithout, ruleSet)
  const delta = yearTaxDelta(taxWith, taxWithout)
  const sumUsed = (used: readonly CtoLossCarryForward[]) =>
    used.reduce((total, loss) => total + toCents(loss.amountEur, 'carryForward'), 0)
  const extraCarryForwardCents =
    sumUsed(yearWith.carryForwardUsed) -
    (yearWithout === undefined ? 0 : sumUsed(yearWithout.carryForwardUsed))

  const reasoning = [
    `CTO : plus-value au prix moyen pondéré d’acquisition (CGI art. 150-0 D, 3), frais d’acquisition inclus et frais de cession déduits, ${withSale.value.pmpScope === 'ACCOUNT' ? 'compte par compte (tolérance BOI-RPPM-PVBMI-20-10-20-40 §40)' : 'tous comptes-titres ordinaires confondus'}.`,
    `PMP avant la vente : ${formatUnitEur(disposal.weightedAverageCostEur)} ; coût d’acquisition des ${formatQuantity(disposal.quantity)} titres : ${formatEur(toCents(disposal.acquisitionCostEur, 'cost'))} ; prix de cession net de frais : ${formatEur(toCents(disposal.netProceedsEur, 'net'))} ; résultat : ${formatEur(toCents(disposal.gainEur, 'gain'))}.`,
    `Résultat net des cessions de ${year} : ${formatEur(yearWithout === undefined ? 0 : toCents(yearWithout.netResultEur, 'net'))} avant la vente, ${formatEur(toCents(yearWith.netResultEur, 'net'))} après.`,
  ]
  if (extraCarryForwardCents > 0) {
    reasoning.push(
      `Moins-values reportables consommées par la vente : ${formatEur(extraCarryForwardCents)} (indisponibles ensuite pour les années suivantes).`
    )
  }
  const newLoss = yearWith.carryForwardsAfter.find(balance => balance.originYear === year)
  if (newLoss !== undefined) {
    reasoning.push(
      `Moins-value nette de ${year} : ${formatEur(toCents(newLoss.remainingEur, 'loss'))}, imputable sur les plus-values de même nature jusqu’en ${newLoss.lastUsableYear}.`
    )
  }
  reasoning.push(
    describeYearTax(year, taxWith, delta),
    'Option globale pour le barème progressif (case 2OP) non modélisée.'
  )
  return estimated(input, ruleSet, {
    realizedGainCents: toCents(disposal.gainEur, 'gain'),
    incomeTaxCents: delta.incomeTaxCents,
    socialLeviesCents: delta.socialLeviesCents,
    closesWrapper: false,
    reasoning,
    sourceUrls: [
      S.weightedAverageCost,
      S.acquisitionFees,
      S.securitiesGains,
      ...taxWith.sourceUrls,
    ],
  })
}

const estimateCryptoSale = (input: CryptoSaleInput): SaleTaxResult => {
  const ruleSet = input.ruleSet ?? FRENCH_TAX_RULES_2026
  positiveCents(input.saleProceedsEur, 'saleProceedsEur')
  nonNegativeCents(input.feesEur, 'feesEur')
  if (input.consideration === 'CRYPTO') {
    const deferral = resolveRule(ruleSet, 'crypto.exchangeWithoutSoulteDeferred', input.saleDate)
    if (!deferral.value) {
      return unsupported(input, [
        'Échange entre actifs numériques imposable selon les règles en vigueur à cette date : régime non modélisé.',
      ])
    }
    return estimated(input, ruleSet, {
      realizedGainCents: null,
      incomeTaxCents: 0,
      socialLeviesCents: 0,
      closesWrapper: false,
      reasoning: [
        'Échange contre un autre actif numérique (stablecoin compris) sans soulte : sursis d’imposition (CGI art. 150 VH bis ; BOI-RPPM-PVBMC-30-10 §80) ; le prix total d’acquisition du portefeuille est inchangé.',
        'À surveiller : le PLF 2027 envisage de taxer les conversions vers les stablecoins (non adopté au 2026-10-10).',
      ],
      sourceUrls: [deferral.sourceUrl],
    })
  }
  const { history, portfolioValueEur } = input
  if (history === undefined || portfolioValueEur === undefined) {
    return insufficient(
      input,
      [
        ...(history === undefined ? ['history'] : []),
        ...(portfolioValueEur === undefined ? ['portfolioValueEur'] : []),
      ],
      [
        'Crypto : la formule du portefeuille global exige l’historique des acquisitions (prix total d’acquisition) et la valeur globale du portefeuille au moment de la cession.',
      ]
    )
  }
  assertHistoryBefore(history, input.saleDate)
  const options: CryptoComputationOptions = {
    ruleSet,
    ...(input.openingTotalAcquisitionPriceEur === undefined
      ? {}
      : { openingTotalAcquisitionPriceEur: input.openingTotalAcquisitionPriceEur }),
  }
  const sale: CryptoTaxEvent = {
    kind: 'DISPOSAL',
    id: SALE_EVENT_ID,
    date: input.saleDate,
    consideration: input.consideration,
    proceedsEur: input.saleProceedsEur,
    feesEur: input.feesEur,
    portfolioValueEur,
  }
  const baseline = computeCryptoCapitalGains(history, options)
  const withSale = computeCryptoCapitalGains([...history, sale], options)
  const year = yearOf(input.saleDate)
  const disposal = withSale.disposals.at(-1)
  const yearWith = withSale.years.find(summary => summary.year === year)
  if (disposal?.eventId !== SALE_EVENT_ID || yearWith === undefined) {
    throw new Error('The simulated sale is missing from the digital-asset computation')
  }
  const yearWithout = baseline.years.find(summary => summary.year === year)
  const taxWith = estimateCryptoYearTax(yearWith, ruleSet)
  const taxWithout = yearWithout === undefined ? null : estimateCryptoYearTax(yearWithout, ruleSet)
  const delta = yearTaxDelta(taxWith, taxWithout)
  const cents = (eur: number) => toCents(eur, 'amount')

  const reasoning = [
    `Crypto : formule du portefeuille global (CGI art. 150 VH bis) : ${formatEur(cents(disposal.netProceedsEur))} (prix net de frais) − ${formatEur(cents(disposal.totalAcquisitionPriceBeforeEur))} × ${formatEur(cents(disposal.proceedsEur))} / ${formatEur(cents(disposal.portfolioValueEur))} = ${formatEur(cents(disposal.gainEur))} ; les frais ne réduisent pas le prix retenu dans le rapport (BOI-RPPM-PVBMC-30-20 §50).`,
    `Prix total d’acquisition ramené de ${formatEur(cents(disposal.totalAcquisitionPriceBeforeEur))} à ${formatEur(cents(disposal.totalAcquisitionPriceAfterEur))}.`,
  ]
  const totalLine = `cessions de ${year} : ${formatEur(cents(yearWith.totalProceedsEur))} pour un seuil de ${formatEur(cents(yearWith.exemptionThresholdEur))}`
  if (yearWith.exempt) {
    reasoning.push(`Exonération : ${totalLine} ; aucun impôt.`)
  } else if (yearWithout !== undefined && yearWithout.exempt) {
    reasoning.push(
      `La vente fait dépasser le seuil (${totalLine}) : les plus-values des cessions antérieures de l’année deviennent aussi imposables.`
    )
  } else {
    reasoning.push(`Seuil dépassé : ${totalLine}.`)
  }
  reasoning.push(
    `Résultat net de ${year} : ${formatEur(yearWithout === undefined ? 0 : cents(yearWithout.netResultEur))} avant la vente, ${formatEur(cents(yearWith.netResultEur))} après ; les moins-values ne s’imputent que sur la même année et ne se reportent pas.`,
    describeYearTax(year, taxWith, delta),
    'Option pour le barème progressif (case 3CN) non modélisée.'
  )
  return estimated(input, ruleSet, {
    realizedGainCents: cents(disposal.gainEur),
    incomeTaxCents: delta.incomeTaxCents,
    socialLeviesCents: delta.socialLeviesCents,
    closesWrapper: false,
    reasoning,
    sourceUrls: [S.cryptoTaxBase, S.cryptoScope, ...taxWith.sourceUrls],
  })
}

const estimateAssuranceVieSale = (input: AssuranceVieSaleInput): SaleTaxResult => {
  const ruleSet = input.ruleSet ?? FRENCH_TAX_RULES_2026
  const surrenderCents = positiveCents(input.saleProceedsEur, 'saleProceedsEur')
  if (!input.withdrawProceeds) {
    return untaxedArbitrage(
      input,
      ruleSet,
      'Arbitrage à l’intérieur du contrat d’assurance vie : non imposable ; seul un rachat l’est.',
      S.assuranceVie
    )
  }
  const { contract } = input
  if (contract === undefined) {
    return insufficient(
      input,
      ['contract'],
      [
        'Rachat d’assurance vie : la date d’effet, la valeur de rachat et les primes non remboursées du contrat sont nécessaires.',
      ]
    )
  }
  assertIsoDate(contract.openingDate, 'contract.openingDate')
  if (input.saleDate < contract.openingDate) {
    throw new TaxInputError('INVALID_INPUT', 'saleDate precedes contract.openingDate')
  }
  const valueCents = positiveCents(contract.contractValueEur, 'contract.contractValueEur')
  if (surrenderCents > valueCents) {
    throw new TaxInputError('INVALID_INPUT', 'saleProceedsEur exceeds contract.contractValueEur')
  }
  const premiumsCents = nonNegativeCents(
    contract.premiumsNotRepaidEur,
    'contract.premiumsNotRepaidEur'
  )
  if (
    nonNegativeCents(
      contract.premiumsPaidBefore20170927Eur,
      'contract.premiumsPaidBefore20170927Eur'
    ) > 0
  ) {
    return unsupported(input, [
      'Primes versées avant le 27/09/2017 : leur régime fiscal n’est pas modélisé ; estimation impossible sans ventilation par date de versement.',
    ])
  }

  // BOI-RPPM-RCM-20-10-20-50 §80: produits = rachat − primes × rachat / valeur de rachat.
  const premiumShareCents = mulDivRound(premiumsCents, surrenderCents, valueCents)
  const gainCents = surrenderCents - premiumShareCents
  const taxableCents = Math.max(gainCents, 0)
  const holding = resolveRule(ruleSet, 'assuranceVie.holdingPeriodYears', input.saleDate)
  const matureDate = addYears(contract.openingDate, holding.value)
  const mature = input.saleDate >= matureDate
  const pfu = resolveRule(ruleSet, 'pfu.incomeTaxRate', input.saleDate)
  const socialLevies = resolveRule(ruleSet, 'socialLevies.reducedRateProducts', input.saleDate)
  const reasoning = [
    `Assurance vie : produits du rachat = ${formatEur(surrenderCents)} − ${formatEur(premiumsCents)} × ${formatEur(surrenderCents)} / ${formatEur(valueCents)} = ${formatEur(gainCents)} (BOI-RPPM-RCM-20-10-20-50 §80).`,
    `Contrat ouvert le ${contract.openingDate} : ${holding.value} ans atteints le ${matureDate} ; rachat ${mature ? 'après' : 'avant'} cette date.`,
  ]
  const sourceUrls: string[] = [S.assuranceVieSurrenders, holding.sourceUrl, socialLevies.sourceUrl]

  let incomeTaxCents: number
  if (!mature) {
    incomeTaxCents = applyRate(taxableCents, pfu.value)
    reasoning.push(
      `Contrat de moins de ${holding.value} ans : ${formatRate(pfu.value)} × ${formatEur(taxableCents)} = ${formatEur(incomeTaxCents)} d’impôt sur le revenu (option pour le barème non modélisée).`
    )
    sourceUrls.push(pfu.sourceUrl)
  } else {
    const { household } = input
    const allContractsEur = contract.insuredPremiumsNotRepaidAllContractsEur
    if (household === undefined || allContractsEur === undefined) {
      return insufficient(
        input,
        [
          ...(household === undefined ? ['household'] : []),
          ...(allContractsEur === undefined
            ? ['contract.insuredPremiumsNotRepaidAllContractsEur']
            : []),
        ],
        [
          `Contrat de ${holding.value} ans ou plus : la situation du foyer (abattement annuel) et les primes non remboursées de tous les contrats (seuil du taux de 7,5 %) sont nécessaires.`,
        ]
      )
    }
    const allowanceRule = resolveRule(
      ruleSet,
      household === 'COUPLE'
        ? 'assuranceVie.annualAllowanceCoupleEur'
        : 'assuranceVie.annualAllowanceSingleEur',
      input.saleDate
    )
    const usedCents = nonNegativeCents(
      input.allowanceUsedThisYearEur ?? 0,
      'allowanceUsedThisYearEur'
    )
    const allowanceCents = Math.max(toCents(allowanceRule.value, 'allowance') - usedCents, 0)
    const capRule = resolveRule(ruleSet, 'assuranceVie.reducedRatePremiumCapEur', input.saleDate)
    const capCents = toCents(capRule.value, 'cap')
    const allPremiumsCents = nonNegativeCents(
      allContractsEur,
      'contract.insuredPremiumsNotRepaidAllContractsEur'
    )
    if (allPremiumsCents < premiumsCents) {
      throw new TaxInputError(
        'INVALID_INPUT',
        'contract.insuredPremiumsNotRepaidAllContractsEur must include the premiums of this contract'
      )
    }
    // Pro-rata split above the cap (secondary sources; F22414 states the cap, not the formula).
    const reducedShareCents =
      allPremiumsCents <= capCents
        ? taxableCents
        : mulDivRound(taxableCents, capCents, allPremiumsCents)
    const standardShareCents = taxableCents - reducedShareCents
    // The allowance applies first to the 7,5 % share, then to the 12,8 % share (BOI-RPPM-RCM-20-10-20-50).
    const allowanceOnReducedCents = Math.min(allowanceCents, reducedShareCents)
    const allowanceOnStandardCents = Math.min(
      allowanceCents - allowanceOnReducedCents,
      standardShareCents
    )
    const reducedRate = resolveRule(ruleSet, 'assuranceVie.reducedIncomeTaxRate', input.saleDate)
    const reducedTaxCents = applyRate(
      reducedShareCents - allowanceOnReducedCents,
      reducedRate.value
    )
    const standardTaxCents = applyRate(standardShareCents - allowanceOnStandardCents, pfu.value)
    incomeTaxCents = reducedTaxCents + standardTaxCents
    reasoning.push(
      `Abattement annuel disponible : ${formatEur(allowanceCents)} (${household === 'COUPLE' ? 'couple' : 'personne seule'}), imputé d’abord sur la part à ${formatRate(reducedRate.value)}.`,
      allPremiumsCents <= capCents
        ? `Primes non remboursées de tous les contrats ≤ ${formatEur(capCents)} : tout le gain relève du taux de ${formatRate(reducedRate.value)}.`
        : `Primes non remboursées de tous les contrats > ${formatEur(capCents)} : ${formatEur(reducedShareCents)} à ${formatRate(reducedRate.value)} et ${formatEur(standardShareCents)} à ${formatRate(pfu.value)} (répartition au prorata des primes, source secondaire).`,
      `Impôt sur le revenu : ${formatEur(incomeTaxCents)}.`
    )
    sourceUrls.push(allowanceRule.sourceUrl, capRule.sourceUrl, reducedRate.sourceUrl)
  }
  const socialLeviesCents = applyRate(taxableCents, socialLevies.value)
  const closesWrapper = surrenderCents === valueCents
  reasoning.push(
    `Prélèvements sociaux : ${formatRate(socialLevies.value)} × ${formatEur(taxableCents)} = ${formatEur(socialLeviesCents)} ; sur la part en fonds euros ils sont déjà prélevés chaque année, l’estimation les recompte et majore alors l’impôt.`
  )
  if (closesWrapper) {
    reasoning.push('Rachat total : le contrat est clos et son antériorité est perdue.')
  }
  return estimated(input, ruleSet, {
    realizedGainCents: gainCents,
    incomeTaxCents,
    socialLeviesCents,
    closesWrapper,
    reasoning,
    sourceUrls,
  })
}

const estimatePerSale = (input: PerSaleInput): SaleTaxResult => {
  const ruleSet = input.ruleSet ?? FRENCH_TAX_RULES_2026
  const withdrawalCents = positiveCents(input.saleProceedsEur, 'saleProceedsEur')
  if (!input.withdrawProceeds) {
    return untaxedArbitrage(
      input,
      ruleSet,
      'Arbitrage à l’intérieur du PER : non imposable ; l’impôt intervient à la sortie.',
      S.per
    )
  }
  const { exitReason, plan } = input
  if (exitReason === undefined || plan === undefined) {
    return insufficient(
      input,
      [
        ...(exitReason === undefined ? ['exitReason'] : []),
        ...(plan === undefined ? ['plan'] : []),
      ],
      [
        'PER : l’épargne est bloquée jusqu’à la retraite, sauf déblocage anticipé légal (achat de la résidence principale, accidents de la vie) ; le motif de sortie et l’état du plan sont nécessaires.',
      ]
    )
  }
  const valueCents = positiveCents(plan.planValueEur, 'plan.planValueEur')
  if (withdrawalCents > valueCents) {
    throw new TaxInputError('INVALID_INPUT', 'saleProceedsEur exceeds plan.planValueEur')
  }
  const deductedCents = nonNegativeCents(
    plan.deductedContributionsEur,
    'plan.deductedContributionsEur'
  )
  const nonDeductedCents = nonNegativeCents(
    plan.nonDeductedContributionsEur,
    'plan.nonDeductedContributionsEur'
  )
  const contributionsCents = deductedCents + nonDeductedCents
  // ASSUMPTION: each withdrawal is split pro rata between contributions and gains, as for
  // life insurance (BOI-RPPM-RCM-20-10-20-50 §80); the PER-specific split was not verified.
  const capitalCents = Math.min(
    withdrawalCents,
    mulDivRound(contributionsCents, withdrawalCents, valueCents)
  )
  const gainCents = withdrawalCents - capitalCents
  const deductedShareCents =
    contributionsCents === 0 ? 0 : mulDivRound(capitalCents, deductedCents, contributionsCents)
  const exitRule = resolveRule(ruleSet, 'per.deductedContributionsTaxedAtExit', input.saleDate)
  const pfu = resolveRule(ruleSet, 'pfu.incomeTaxRate', input.saleDate)
  const socialLevies = resolveRule(ruleSet, 'socialLevies.placement', input.saleDate)
  const reasoning = [
    `PER : retrait de ${formatEur(withdrawalCents)} réparti au prorata entre versements (${formatEur(capitalCents)}, dont ${formatEur(deductedShareCents)} déduits à l’entrée) et gains (${formatEur(gainCents)}) — hypothèse de répartition non vérifiée pour le PER.`,
  ]

  const tmi = input.marginalIncomeTaxRate
  if (tmi !== undefined) {
    assertRate(tmi, 'marginalIncomeTaxRate')
  }
  let incomeTaxCents = 0
  if (exitReason === 'LIFE_ACCIDENT') {
    reasoning.push(
      'Déblocage pour accident de la vie : capital exonéré d’impôt sur le revenu, gains soumis aux seuls prélèvements sociaux.'
    )
  } else {
    const taxesDeductedShare = exitRule.value && deductedShareCents > 0
    if (taxesDeductedShare && tmi === undefined) {
      return insufficient(
        input,
        ['marginalIncomeTaxRate'],
        [
          'PER : la part de versements déduits est imposée au barème à la sortie ; le taux marginal d’imposition est nécessaire.',
        ]
      )
    }
    const deductedTaxCents =
      taxesDeductedShare && tmi !== undefined ? applyRate(deductedShareCents, tmi) : 0
    const gainTaxCents = applyRate(gainCents, pfu.value)
    incomeTaxCents = deductedTaxCents + gainTaxCents
    reasoning.push(
      `${exitReason === 'RETIREMENT' ? 'Sortie en capital à la retraite' : 'Déblocage pour l’achat de la résidence principale'} : ${
        taxesDeductedShare && tmi !== undefined
          ? `versements déduits au barème, TMI ${formatRate(tmi)} × ${formatEur(deductedShareCents)} = ${formatEur(deductedTaxCents)} (approximation qui ignore un éventuel changement de tranche)`
          : 'aucun versement déduit à imposer'
      } ; versements non déduits exonérés ; gains à ${formatRate(pfu.value)} = ${formatEur(gainTaxCents)}.`
    )
  }
  const socialLeviesCents = applyRate(gainCents, socialLevies.value)
  const closesWrapper = withdrawalCents === valueCents
  reasoning.push(
    `Prélèvements sociaux sur les gains : ${formatRate(socialLevies.value)} × ${formatEur(gainCents)} = ${formatEur(socialLeviesCents)} ; aucun sur les versements.`
  )
  return estimated(input, ruleSet, {
    realizedGainCents: gainCents,
    incomeTaxCents,
    socialLeviesCents,
    closesWrapper,
    reasoning,
    sourceUrls: [exitRule.sourceUrl, pfu.sourceUrl, socialLevies.sourceUrl],
  })
}

const LIVRET_RULE_KEYS = {
  LIVRET_A: 'livretA.exempt',
  LDDS: 'ldds.exempt',
  LEP: 'lep.exempt',
} as const satisfies Record<LivretKind, TaxRuleKey>

const LIVRET_LABELS: Record<LivretKind, string> = {
  LIVRET_A: 'Livret A',
  LDDS: 'LDDS',
  LEP: 'LEP',
}

const estimateLivretSale = (input: LivretSaleInput): SaleTaxResult => {
  const ruleSet = input.ruleSet ?? FRENCH_TAX_RULES_2026
  positiveCents(input.saleProceedsEur, 'saleProceedsEur')
  const rule = resolveRule(ruleSet, LIVRET_RULE_KEYS[input.livret], input.saleDate)
  if (!rule.value) {
    return unsupported(input, [
      `${LIVRET_LABELS[input.livret]} : exonération non applicable à cette date.`,
    ])
  }
  return estimated(input, ruleSet, {
    realizedGainCents: null,
    incomeTaxCents: 0,
    socialLeviesCents: 0,
    closesWrapper: false,
    reasoning: [
      `${LIVRET_LABELS[input.livret]} : intérêts exonérés d’impôt sur le revenu et de prélèvements sociaux ; un retrait n’est pas imposable.`,
    ],
    sourceUrls: [rule.sourceUrl],
  })
}

/** Tax of selling `saleProceedsEur` of a holding at `saleDate` in the given wrapper. */
export const estimateSaleTax = (input: SaleTaxInput): SaleTaxResult => {
  assertIsoDate(input.saleDate, 'saleDate')
  switch (input.wrapper) {
    case 'PEA':
      return estimatePeaSale(input)
    case 'CTO':
      return estimateCtoSale(input)
    case 'CRYPTO':
      return estimateCryptoSale(input)
    case 'ASSURANCE_VIE':
      return estimateAssuranceVieSale(input)
    case 'PER':
      return estimatePerSale(input)
    case 'LIVRET':
      return estimateLivretSale(input)
  }
}

export interface PerContributionDeductionInput {
  readonly contributionDate: IsoDate
  readonly contributionEur: number
  /** Remaining retirement-savings deduction ceiling of the year (avis d'imposition). */
  readonly deductionCeilingEur: number
  /** Marginal income-tax rate (TMI), e.g. 0.3. */
  readonly marginalIncomeTaxRate: number
  readonly ruleSet?: TaxRuleSet
}

export interface PerContributionDeduction {
  readonly deductibleEur: number
  readonly incomeTaxSavingEur: number
  readonly reasoning: readonly string[]
  readonly sourceUrls: readonly string[]
}

/**
 * Value of the PER entry deduction: deductible amount × marginal rate. The
 * counterpart, taxation of the deducted share at the progressive scale on a
 * capital exit, is what `estimateSaleTax({ wrapper: 'PER' })` prices.
 */
export const estimatePerContributionDeduction = (
  input: PerContributionDeductionInput
): PerContributionDeduction => {
  const ruleSet = input.ruleSet ?? FRENCH_TAX_RULES_2026
  assertIsoDate(input.contributionDate, 'contributionDate')
  assertRate(input.marginalIncomeTaxRate, 'marginalIncomeTaxRate')
  const contributionCents = positiveCents(input.contributionEur, 'contributionEur')
  const ceilingCents = nonNegativeCents(input.deductionCeilingEur, 'deductionCeilingEur')
  const rule = resolveRule(ruleSet, 'per.voluntaryContributionsDeductible', input.contributionDate)
  const deductibleCents = rule.value ? Math.min(contributionCents, ceilingCents) : 0
  const savingCents = applyRate(deductibleCents, input.marginalIncomeTaxRate)
  return {
    deductibleEur: fromCents(deductibleCents),
    incomeTaxSavingEur: fromCents(savingCents),
    reasoning: [
      `Versement PER de ${formatEur(contributionCents)} : ${formatEur(deductibleCents)} déductibles dans la limite du plafond disponible (${formatEur(ceilingCents)}).`,
      `Économie d’impôt ≈ ${formatEur(deductibleCents)} × TMI ${formatRate(input.marginalIncomeTaxRate)} = ${formatEur(savingCents)} (approximation qui ignore un éventuel changement de tranche).`,
      'Contrepartie : à la sortie en capital, la part issue de versements déduits est imposée au barème sans abattement de 10 %, les gains au PFU.',
    ],
    sourceUrls: [rule.sourceUrl],
  }
}
