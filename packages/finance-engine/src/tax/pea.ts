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
} from './internal'
import type { IsoDate } from './internal'
import { FRENCH_TAX_RULES_2026, resolveRule, TAX_SOURCE_URLS } from './rules'
import type { TaxRuleSet } from './rules'

/**
 * Consequences of a withdrawal from a PEA (plan d'épargne en actions).
 * Sources (retrieved 2026-10-10): service-public F2385 and F22449,
 * BOI-RPPM-RCM-40-50-40 (version of 2024-07-30), service-public F2329.
 *
 * - Holding period: 5 years from the date of the first payment (F2385: "la
 *   date d'ouverture du plan est celle du 1er versement"). A withdrawal on or
 *   after the 5th anniversary is "after 5 years".
 * - Before 5 years, any withdrawal closes the plan, so the gain of the whole
 *   plan is taxed: 12,8 % income tax (progressive-scale option not modeled)
 *   plus social levies. Exceptions keeping the plan open (BOI §160-§180):
 *   business creation or takeover within 3 months (withdrawal free of income
 *   tax, no new payments afterwards), dismissal, invalidity (2nd/3rd category)
 *   or early retirement of the holder or spouse (gain subject to income tax).
 * - After 5 years, a partial withdrawal keeps the plan open; the gain is exempt
 *   from income tax and bears the social levies only.
 * - Gain of a withdrawal that does not close the plan (BOI §240 with CSS
 *   L136-7, II-5°-b): withdrawal − (payments − capital already allocated to
 *   earlier withdrawals) × withdrawal / plan value. §330: the payments
 *   "afférents aux précédents retraits" are excluded. Example: plan opened in
 *   2019, 6 000 € withdrawn in 2022 after early retirement, plan value
 *   10 000 €, payments 9 300 € → gain 6 000 − 5 580 = 420 €. On closure the
 *   same formula with withdrawal = plan value gives plan value − payments.
 * - Social levies: produits de placement, rate in force at the withdrawal date
 *   (18,6 % from 2026-01-01, F2329).
 *
 * UNCERTAIN, flagged in the reasoning: (1) plans opened before 2018 keep
 * historical social-levy rates on gains acquired before 2018 (F2329 mentions
 * "règles particulières"), not modeled; (2) whether gains accrued before
 * 2026-01-01 keep 17,2 % when withdrawn from 2026 could not be checked: the
 * BOSS Q&A of May 2026 cited by secondary sources was unreachable; other
 * secondary sources apply 18,6 % to the whole gain, as this module does.
 * Not modeled: losses on closure (BOI-RPPM-PVBMI-20-10-40), life annuities,
 * closure by death, unlisted securities, PEA-PME specifics.
 */

export type PeaWithdrawalReason =
  | 'STANDARD'
  | 'DISMISSAL'
  | 'INVALIDITY'
  | 'EARLY_RETIREMENT'
  | 'BUSINESS_CREATION'

export interface PeaWithdrawalInput {
  /** Date of the first payment, the fiscal opening date of the plan. */
  readonly openingDate: IsoDate
  readonly withdrawalDate: IsoDate
  readonly withdrawalAmountEur: number
  /** Plan value (securities at market value + cash) on the withdrawal date, before it. */
  readonly planValueEur: number
  /** Every payment made into the plan since opening. */
  readonly totalContributionsEur: number
  /** Sum of `contributionsAllocatedEur` of earlier withdrawals that kept the plan open. */
  readonly contributionsAllocatedToPriorWithdrawalsEur?: number
  /** Legal ground of a withdrawal before 5 years; `STANDARD` by default. */
  readonly reason?: PeaWithdrawalReason
  readonly ruleSet?: TaxRuleSet
}

export interface PeaWithdrawalTax {
  readonly ruleSetId: string
  /** 5th anniversary of the first payment. */
  readonly holdingPeriodEndDate: IsoDate
  readonly afterHoldingPeriod: boolean
  readonly closesPlan: boolean
  /** Amount whose gain is taxed: the withdrawal, or the whole plan when it closes. */
  readonly taxedAmountEur: number
  /** Capital (payments) attributed to the taxed amount; carry it to later withdrawals. */
  readonly contributionsAllocatedEur: number
  /** Gain attributed to the taxed amount; negative for a loss. */
  readonly gainEur: number
  readonly incomeTaxRate: number
  readonly incomeTaxEur: number
  readonly socialLevyRate: number
  readonly socialLeviesEur: number
  readonly totalTaxEur: number
  readonly reasoning: readonly string[]
  readonly sourceUrls: readonly string[]
}

const EXCEPTION_LABELS: Record<Exclude<PeaWithdrawalReason, 'STANDARD'>, string> = {
  DISMISSAL: 'licenciement',
  INVALIDITY: 'invalidité',
  EARLY_RETIREMENT: 'mise à la retraite anticipée',
  BUSINESS_CREATION: 'création ou reprise d’entreprise',
}

export const computePeaWithdrawalTax = (input: PeaWithdrawalInput): PeaWithdrawalTax => {
  const ruleSet = input.ruleSet ?? FRENCH_TAX_RULES_2026
  const reason = input.reason ?? 'STANDARD'
  const date = input.withdrawalDate
  assertIsoDate(input.openingDate, 'openingDate')
  assertIsoDate(date, 'withdrawalDate')
  if (date < input.openingDate) {
    throw new TaxInputError('INVALID_INPUT', 'withdrawalDate precedes openingDate')
  }
  const withdrawalCents = positiveCents(input.withdrawalAmountEur, 'withdrawalAmountEur')
  const planValueCents = positiveCents(input.planValueEur, 'planValueEur')
  if (withdrawalCents > planValueCents) {
    throw new TaxInputError('INVALID_INPUT', 'withdrawalAmountEur exceeds planValueEur')
  }
  const contributionsCents = nonNegativeCents(input.totalContributionsEur, 'totalContributionsEur')
  const priorCents = nonNegativeCents(
    input.contributionsAllocatedToPriorWithdrawalsEur ?? 0,
    'contributionsAllocatedToPriorWithdrawalsEur'
  )
  if (priorCents > contributionsCents) {
    throw new TaxInputError(
      'INVALID_INPUT',
      'contributionsAllocatedToPriorWithdrawalsEur exceeds totalContributionsEur'
    )
  }

  const holdingPeriod = resolveRule(ruleSet, 'pea.holdingPeriodYears', date)
  const holdingPeriodEndDate = addYears(input.openingDate, holdingPeriod.value)
  const afterHoldingPeriod = date >= holdingPeriodEndDate
  const earlyClosure = resolveRule(ruleSet, 'pea.earlyWithdrawalClosesPlan', date)
  const closesPlan =
    withdrawalCents === planValueCents ||
    (!afterHoldingPeriod && reason === 'STANDARD' && earlyClosure.value)
  const taxedCents = closesPlan ? planValueCents : withdrawalCents
  const baseCents = contributionsCents - priorCents
  const allocatedCents = mulDivRound(baseCents, taxedCents, planValueCents)
  const gainCents = taxedCents - allocatedCents

  const exemptAfterHolding = resolveRule(ruleSet, 'pea.gainIncomeTaxExemptAfterHoldingPeriod', date)
  const incomeTaxExempt = afterHoldingPeriod
    ? exemptAfterHolding.value
    : reason === 'BUSINESS_CREATION'
  const pfu = resolveRule(ruleSet, 'pfu.incomeTaxRate', date)
  const socialLevies = resolveRule(ruleSet, 'socialLevies.placement', date)
  const incomeTaxRate = incomeTaxExempt ? 0 : pfu.value
  const taxableCents = Math.max(gainCents, 0)
  const incomeTaxCents = applyRate(taxableCents, incomeTaxRate)
  const socialLeviesCents = applyRate(taxableCents, socialLevies.value)

  const reasoning = [
    `PEA ouvert le ${input.openingDate} : ${holdingPeriod.value} ans atteints le ${holdingPeriodEndDate} ; retrait le ${date} ${afterHoldingPeriod ? 'après' : 'avant'} cette date.`,
  ]
  if (closesPlan && !afterHoldingPeriod && withdrawalCents < planValueCents) {
    reasoning.push(
      `Retrait avant ${holdingPeriod.value} ans : le plan est clos et le gain net de tout le plan (${formatEur(planValueCents)}) est imposé, pas seulement le retrait ; l’antériorité fiscale est perdue.`
    )
  } else if (closesPlan) {
    reasoning.push('Retrait total : le plan est clos.')
  } else if (afterHoldingPeriod) {
    reasoning.push(
      'Retrait partiel après 5 ans : le plan reste ouvert et les versements restent possibles.'
    )
  } else if (reason !== 'STANDARD') {
    reasoning.push(
      `Retrait avant ${holdingPeriod.value} ans pour ${EXCEPTION_LABELS[reason]} : le plan reste ouvert (BOI-RPPM-RCM-40-50-40 §160-§180).`
    )
  }
  reasoning.push(
    `Gain net = ${formatEur(taxedCents)} − (${formatEur(contributionsCents)} de versements${priorCents > 0 ? ` − ${formatEur(priorCents)} déjà imputés` : ''}) × ${formatEur(taxedCents)} / ${formatEur(planValueCents)} = ${formatEur(gainCents)}.`
  )
  if (gainCents <= 0) {
    reasoning.push(
      'Aucun gain net : ni impôt ni prélèvements sociaux (imputation éventuelle d’une perte non modélisée).'
    )
  } else {
    reasoning.push(
      incomeTaxExempt
        ? `Impôt sur le revenu : exonéré${afterHoldingPeriod ? ' après 5 ans' : ' (création ou reprise d’entreprise)'}.`
        : `Impôt sur le revenu : ${formatRate(incomeTaxRate)} × ${formatEur(taxableCents)} = ${formatEur(incomeTaxCents)} (option pour le barème non modélisée).`,
      `Prélèvements sociaux : ${formatRate(socialLevies.value)} × ${formatEur(taxableCents)} = ${formatEur(socialLeviesCents)} (taux en vigueur à la date du retrait).`
    )
  }
  if (input.openingDate < '2018-01-01') {
    reasoning.push(
      'Plan ouvert avant 2018 : les taux historiques de prélèvements sociaux sur les gains acquis avant 2018 ne sont pas modélisés.'
    )
  }
  if (input.openingDate < '2026-01-01' && date >= '2026-01-01' && gainCents > 0) {
    reasoning.push(
      'Incertitude : 18,6 % appliqués à tout le gain ; le maintien de 17,2 % sur les gains acquis avant 2026 n’a pas pu être vérifié (questions-réponses BOSS de mai 2026 inaccessible).'
    )
  }

  return {
    ruleSetId: ruleSet.id,
    holdingPeriodEndDate,
    afterHoldingPeriod,
    closesPlan,
    taxedAmountEur: fromCents(taxedCents),
    contributionsAllocatedEur: fromCents(allocatedCents),
    gainEur: fromCents(gainCents),
    incomeTaxRate,
    incomeTaxEur: fromCents(incomeTaxCents),
    socialLevyRate: socialLevies.value,
    socialLeviesEur: fromCents(socialLeviesCents),
    totalTaxEur: fromCents(incomeTaxCents + socialLeviesCents),
    reasoning,
    sourceUrls: [
      holdingPeriod.sourceUrl,
      TAX_SOURCE_URLS.peaWithdrawals,
      incomeTaxExempt ? exemptAfterHolding.sourceUrl : pfu.sourceUrl,
      socialLevies.sourceUrl,
    ],
  }
}
