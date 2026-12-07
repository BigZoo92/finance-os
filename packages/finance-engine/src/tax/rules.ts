import { applyRate, assertIsoDate, endOfYear, fromCents } from './internal'
import type { IsoDate } from './internal'

/**
 * Versioned French tax rules (design: docs/finance-os-intelligence/05 §8 and
 * §10.8; research ledger RG-07, RG-08, HH-33, HH-34).
 *
 * Every parameter is dated data with provenance, never a constant buried in
 * code: validity window, official source, verification date and strength of
 * the evidence. `resolveRule` returns the single version in force at a date
 * and fails loudly otherwise; a missing rule must never become a zero rate.
 *
 * Every source URL below was retrieved and read on 2026-10-10.
 */

/**
 * - `verified`: the value was read on the cited official page on `verifiedAt`.
 * - `secondary`: the value is official but one aspect, typically the start
 *   date, rests on secondary sources (law-firm notes, press citing the BOSS);
 *   `note` says which. The decision layer may route dependent actions to review.
 */
export type TaxRuleConfidence = 'verified' | 'secondary'

/**
 * Which date selects the version:
 * - `INCOME_YEAR`: any date of the income year (revenus du patrimoine are taxed
 *   per year of realization: pass the disposal date or 31 December);
 * - `PAYMENT_DATE`: the date the income is paid or withdrawn (produits de placement);
 * - `EVENT_DATE`: the date of the operation (withdrawal, surrender, contribution, exchange).
 */
export type TaxRuleTimeAxis = 'INCOME_YEAR' | 'PAYMENT_DATE' | 'EVENT_DATE'

export interface TaxRuleVersion<V> {
  readonly value: V
  readonly validFrom: IsoDate
  /** Inclusive; absent while the version is in force. */
  readonly validTo?: IsoDate
  readonly sourceUrl: string
  readonly verifiedAt: IsoDate
  readonly confidence: TaxRuleConfidence
  readonly note: string
}

export interface TaxRule<V> {
  readonly description: string
  readonly timeAxis: TaxRuleTimeAxis
  readonly versions: readonly TaxRuleVersion<V>[]
}

/** Value type of every rule key. Rates are decimals (0.128 = 12.8 %), amounts are EUR. */
export interface TaxRuleValues {
  readonly 'pfu.incomeTaxRate': number
  readonly 'socialLevies.patrimoine': number
  readonly 'socialLevies.placement': number
  readonly 'socialLevies.reducedRateProducts': number
  readonly 'securities.lossCarryForwardYears': number
  readonly 'crypto.incomeTaxRate': number
  readonly 'crypto.annualExemptionThresholdEur': number
  readonly 'crypto.lossCarryForwardYears': number
  readonly 'crypto.exchangeWithoutSoulteDeferred': boolean
  readonly 'pea.holdingPeriodYears': number
  readonly 'pea.earlyWithdrawalClosesPlan': boolean
  readonly 'pea.gainIncomeTaxExemptAfterHoldingPeriod': boolean
  readonly 'assuranceVie.holdingPeriodYears': number
  readonly 'assuranceVie.annualAllowanceSingleEur': number
  readonly 'assuranceVie.annualAllowanceCoupleEur': number
  readonly 'assuranceVie.reducedIncomeTaxRate': number
  readonly 'assuranceVie.reducedRatePremiumCapEur': number
  readonly 'per.voluntaryContributionsDeductible': boolean
  readonly 'per.deductedContributionsTaxedAtExit': boolean
  readonly 'livretA.exempt': boolean
  readonly 'ldds.exempt': boolean
  readonly 'lep.exempt': boolean
}

export type TaxRuleKey = keyof TaxRuleValues

export interface TaxRuleSet {
  readonly id: string
  readonly jurisdiction: 'FR'
  readonly rules: { readonly [K in TaxRuleKey]: TaxRule<TaxRuleValues[K]> }
}

/** Official pages cited by the rule set and the computations (all retrieved 2026-10-10). */
export const TAX_SOURCE_URLS = {
  /** Service-public F2329, prélèvements sociaux (vérifié le 30 juin 2026). */
  socialLevies: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2329',
  /** Service-public F21618, plus-values sur valeurs mobilières (vérifié le 15 avril 2026). */
  securitiesGains: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F21618',
  /** impots.gouv.fr, « Les cessions mobilières » (modifié le 08/04/2026). */
  securitiesDisposals: 'https://www.impots.gouv.fr/particulier/les-cessions-mobilieres',
  /** BOFiP BOI-RPPM-PVBMI-20-10-20-40 (20/12/2019): valeur moyenne pondérée d'acquisition. */
  weightedAverageCost:
    'https://bofip.impots.gouv.fr/bofip/3619-PGP.html/identifiant=BOI-RPPM-PVBMI-20-10-20-40-20191220',
  /** BOFiP BOI-RPPM-PVBMI-20-10-20-10 (25/05/2023): prix d'acquisition et frais d'acquisition. */
  acquisitionFees: 'https://bofip.impots.gouv.fr/doctrine/BOI-RPPM-PVBMI-20-10-20-10',
  /** impots.gouv.fr simulator help, boxes 3VG / 3VH (revenus 2025). */
  securitiesBoxes: 'https://simulateur-ir-ifi.impots.gouv.fr/calcul_impot/2026/aides/gains.htm',
  /** impots.gouv.fr, déclaration des cessions d'actifs numériques (modifié le 17/07/2026). */
  cryptoDeclaration:
    'https://www.impots.gouv.fr/particulier/questions/comment-declarer-les-plus-ou-moins-values-sur-cessions-dactifs-numeriques',
  /** BOFiP BOI-RPPM-PVBMC-30-10 (02/09/2019): champ d'application, sursis, seuil de 305 €. */
  cryptoScope: 'https://bofip.impots.gouv.fr/bofip/11967-PGP.html',
  /** BOFiP BOI-RPPM-PVBMC-30-20 (02/09/2019): base d'imposition, formule, exemples. */
  cryptoTaxBase: 'https://bofip.impots.gouv.fr/bofip/11968-PGP.html',
  /** Service-public F2385, PEA (vérifié le 22 mai 2026). */
  pea: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2385',
  /** Service-public F22449, imposition des revenus d'un PEA (vérifié le 15 avril 2026). */
  peaTax: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F22449',
  /** BOFiP BOI-RPPM-RCM-40-50-40 (30/07/2024): conséquences des retraits d'un PEA. */
  peaWithdrawals: 'https://bofip.impots.gouv.fr/doctrine/BOI-RPPM-RCM-40-50-40',
  /** Service-public F22414, fiscalité de l'assurance vie (vérifié le 15 avril 2026). */
  assuranceVie: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F22414',
  /** BOFiP BOI-RPPM-RCM-20-10-20-50 (30/06/2022): produits des rachats, abattement. */
  assuranceVieSurrenders: 'https://bofip.impots.gouv.fr/doctrine/BOI-RPPM-RCM-20-10-20-50',
  /** Service-public F34982, plan d'épargne retraite (vérifié le 18 juin 2026). */
  per: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F34982',
  /** Service-public F2365, Livret A (vérifié le 01 août 2026). */
  livretA: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2365',
  /** Service-public F2368, LDDS (vérifié le 01 août 2026). */
  ldds: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2368',
  /** Service-public F2367, LEP (vérifié le 01 août 2026). */
  lep: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2367',
  /** impots.gouv.fr, formulaire 3916-3916-bis (comptes et contrats à l'étranger). */
  foreignAccounts: 'https://www.impots.gouv.fr/node/9106',
  /** Brochure pratique IR 2025, revenus de source étrangère (2047 → 2042 C case 8VL); PDF read through search excerpts only. */
  foreignIncome:
    'https://www.impots.gouv.fr/www2/fichiers/documentation/brochure/ir_2025/pdf_som/20-revenus_etranger_357a360.pdf',
} as const

const VERIFIED_AT: IsoDate = '2026-10-10'
const S = TAX_SOURCE_URLS

export const FRENCH_TAX_RULES_2026: TaxRuleSet = {
  id: 'fr-tax-2026-10-10',
  jurisdiction: 'FR',
  rules: {
    'pfu.incomeTaxRate': {
      description: 'Income-tax part of the prélèvement forfaitaire unique (CGI art. 200 A).',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: 0.128,
          validFrom: '2018-01-01',
          sourceUrl: S.securitiesGains,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F21618: "31,4 % (12,8 % d\'impôt sur le revenu et 18,6 % de prélèvements sociaux)". Start date = PFU reform of the loi de finances 2018 (not re-read). The global progressive-scale option (box 2OP) is not modeled.',
        },
      ],
    },
    'socialLevies.patrimoine': {
      description:
        'Social levies on revenus du patrimoine (CSS L136-6): securities capital gains (CGI 150-0 A) and digital-asset gains (CGI 150 VH bis).',
      timeAxis: 'INCOME_YEAR',
      versions: [
        {
          value: 0.172,
          validFrom: '2018-01-01',
          validTo: '2024-12-31',
          sourceUrl: S.socialLevies,
          verifiedAt: VERIFIED_AT,
          confidence: 'secondary',
          note: 'CSG 9,2 + CRDS 0,5 + solidarité 7,5. The pre-2025 rate is no longer displayed on F2329; secondary sources give 17,2 % "jusqu\'ici".',
        },
        {
          value: 0.186,
          validFrom: '2025-01-01',
          validTo: '2025-12-31',
          sourceUrl: S.socialLevies,
          verifiedAt: VERIFIED_AT,
          confidence: 'secondary',
          note: 'LFSS 2026 (loi n° 2025-1403 du 30 décembre 2025) art. 12: CSG 10,6 + CRDS 0,5 + solidarité 7,5. Applies from the taxation of 2025 income for revenus du patrimoine per law-firm and press sources citing the BOSS (the LFSS text and the BOSS were not retrieved); consistent with F2329 showing no 2025/2026 split for patrimoine and with the impots.gouv crypto page (31,4 %, July 2026).',
        },
        {
          value: 0.186,
          validFrom: '2026-01-01',
          sourceUrl: S.socialLevies,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F2329 "Revenus du patrimoine, cas général": CSG 10,6 + CRDS 0,5 + solidarité 7,5 = 18,6 % (LFSS 2026 art. 12).',
        },
      ],
    },
    'socialLevies.placement': {
      description:
        'Social levies on produits de placement (CSS L136-7): dividends and interest paid through a French institution, PEA gains on withdrawal or closure, PER gains on exit.',
      timeAxis: 'PAYMENT_DATE',
      versions: [
        {
          value: 0.172,
          validFrom: '2018-01-01',
          validTo: '2025-12-31',
          sourceUrl: S.socialLevies,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F2329 "Revenus de placements — Revenus de 2025": 17,2 %. Start date = LFSS 2018 CSG increase (not re-read).',
        },
        {
          value: 0.186,
          validFrom: '2026-01-01',
          sourceUrl: S.socialLevies,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F2329 "Revenus de 2026 — cas général": 18,6 %, by year of receipt; F2329 lists the "gain réalisé en cas de retrait ou de clôture d\'un PEA" in this category; F34982 applies 18,6 % to PER interest received from 2026-01-01.',
        },
      ],
    },
    'socialLevies.reducedRateProducts': {
      description:
        'Social levies kept at 17,2 % by LFSS 2026: assurance-vie and capitalisation contracts, PEL, CEL, PEP (also revenus fonciers and plus-values immobilières).',
      timeAxis: 'PAYMENT_DATE',
      versions: [
        {
          value: 0.172,
          validFrom: '2018-01-01',
          sourceUrl: S.socialLevies,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F2329 2026 tables "Assurance vie", "Plan épargne logement", "Compte épargne logement", "Plan d\'épargne populaire": 17,2 %. PER assurantiels are not assurance-vie for this purpose (18,6 %, F34982).',
        },
      ],
    },
    'securities.lossCarryForwardYears': {
      description:
        'Years after the loss year during which a net securities loss offsets gains of the same nature (CGI art. 150-0 D, 11).',
      timeAxis: 'INCOME_YEAR',
      versions: [
        {
          value: 10,
          validFrom: '2018-01-01',
          sourceUrl: S.securitiesGains,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F21618: excess losses offset gains "au cours des 10 années suivantes"; the year\'s losses first, then carried-forward losses starting with the oldest. Earlier years are outside this rule set on purpose.',
        },
      ],
    },
    'crypto.incomeTaxRate': {
      description: 'Flat income-tax rate on digital-asset gains (CGI art. 150 VH bis, 200 C).',
      timeAxis: 'INCOME_YEAR',
      versions: [
        {
          value: 0.128,
          validFrom: '2019-01-01',
          sourceUrl: S.cryptoDeclaration,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'impots.gouv.fr: "PFU de 31,4 %" = 12,8 % IR + 18,6 % PS. The definitive progressive-scale option (box 3CN, since 2023 income) is not modeled. PLF 2027 proposals (PFU 34,4 %) are not adopted on 2026-10-10 (RG-14).',
        },
      ],
    },
    'crypto.annualExemptionThresholdEur': {
      description:
        'Disposals are exempt when the gross disposal prices of the year (household, exchanges in sursis excluded) do not exceed this amount.',
      timeAxis: 'INCOME_YEAR',
      versions: [
        {
          value: 305,
          validFrom: '2019-01-01',
          sourceUrl: S.cryptoScope,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'BOI-RPPM-PVBMC-30-10 §90-§110; impots.gouv.fr: "montant annuel brut des cessions et non les plus-values". Exceeding it taxes every disposal of the year.',
        },
      ],
    },
    'crypto.lossCarryForwardYears': {
      description: 'Digital-asset losses offset gains of the same year only.',
      timeAxis: 'INCOME_YEAR',
      versions: [
        {
          value: 0,
          validFrom: '2019-01-01',
          sourceUrl: S.cryptoTaxBase,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'BOI-RPPM-PVBMC-30-20 §160-§170; impots.gouv.fr: a net loss "ne se reporte pas sur les années suivantes" and is not offset against other gains.',
        },
      ],
    },
    'crypto.exchangeWithoutSoulteDeferred': {
      description:
        "Exchanges between digital assets without soulte (stablecoins included) are deferred (sursis d'imposition).",
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: true,
          validFrom: '2019-01-01',
          sourceUrl: S.cryptoScope,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: "BOI-RPPM-PVBMC-30-10 §80: \"les opérations d'échanges sans soulte entre actifs numériques [...] bénéficient d'un sursis d'imposition\". UNSTABLE: PLF 2027 amendments may tax crypto → stablecoin conversions from 2027 (RG-14, HH-36); re-verify after the vote.",
        },
      ],
    },
    'pea.holdingPeriodYears': {
      description:
        'PEA age (from the first payment) after which gains are exempt from income tax and partial withdrawals no longer close the plan.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: 5,
          validFrom: '2019-05-24',
          sourceUrl: S.pea,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F2385: "tout retrait (total ou partiel) avant la fin de la 5ème année du PEA entraîne la clôture du plan"; the plan opening date is the date of the first payment. Start date = loi PACTE n° 2019-486 (not re-read); the earlier 8-year regime is not modeled.',
        },
      ],
    },
    'pea.earlyWithdrawalClosesPlan': {
      description:
        'A withdrawal before the holding period closes the plan, except the legal exceptions (dismissal, invalidity, early retirement, business creation or takeover).',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: true,
          validFrom: '2019-05-24',
          sourceUrl: S.peaWithdrawals,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'BOI-RPPM-RCM-40-50-40 §160 (business creation: plan kept open, withdrawal free of income tax) and §170-§180 (dismissal, invalidity, early retirement: plan kept open, gain subject to income tax); F2385.',
        },
      ],
    },
    'pea.gainIncomeTaxExemptAfterHoldingPeriod': {
      description:
        'After the holding period the net gain is exempt from income tax but remains subject to social levies.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: true,
          validFrom: '2019-05-24',
          sourceUrl: S.peaTax,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F22449: gains "exonérés d\'impôt sur le revenu"; BOI-RPPM-RCM-40-50-40 §320: "exonéré d\'impôt sur le revenu mais reste soumis aux prélèvements sociaux". Before the holding period the gain bears 12,8 % (or the progressive scale).',
        },
      ],
    },
    'assuranceVie.holdingPeriodYears': {
      description:
        'Contract age from which surrenders get the annual allowance and the 7,5 % rate (premiums paid since 2017-09-27).',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: 8,
          validFrom: '2017-09-27',
          sourceUrl: S.assuranceVie,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F22414: contracts of 8 years or more. Regime of premiums paid from 2017-09-27; earlier premiums are not modeled.',
        },
      ],
    },
    'assuranceVie.annualAllowanceSingleEur': {
      description: 'Annual allowance on gains of contracts of 8 years or more, single person.',
      timeAxis: 'INCOME_YEAR',
      versions: [
        {
          value: 4600,
          validFrom: '2017-09-27',
          sourceUrl: S.assuranceVieSurrenders,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'BOI-RPPM-RCM-20-10-20-50: "abattement annuel de 4 600 € pour une personne seule ou 9 200 € pour un couple marié"; all contracts of the taxpayer; not carried forward; applied first to the 7,5 % share, then to the 12,8 % share. F22414.',
        },
      ],
    },
    'assuranceVie.annualAllowanceCoupleEur': {
      description:
        'Annual allowance on gains of contracts of 8 years or more, couple taxed jointly (married or PACS).',
      timeAxis: 'INCOME_YEAR',
      versions: [
        {
          value: 9200,
          validFrom: '2017-09-27',
          sourceUrl: S.assuranceVieSurrenders,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'BOI-RPPM-RCM-20-10-20-50; F22414 ("9 200 € (couple)").',
        },
      ],
    },
    'assuranceVie.reducedIncomeTaxRate': {
      description:
        'Income-tax rate on gains of contracts of 8 years or more, after the allowance, for premiums up to the cap.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: 0.075,
          validFrom: '2017-09-27',
          sourceUrl: S.assuranceVie,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F22414: "imposée à 7,5 % sous conditions, sinon à 12,8 %".',
        },
      ],
    },
    'assuranceVie.reducedRatePremiumCapEur': {
      description:
        'Premiums not repaid (all contracts of the insured) up to which gains keep the 7,5 % rate; the share of gains above it bears 12,8 %.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: 150_000,
          validFrom: '2017-09-27',
          sourceUrl: S.assuranceVie,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F22414: the 7,5 % rate depends on the global amount of premiums not repaid, all contracts, compared to 150 000 €; "La fraction des gains qui ne bénéficie pas du taux de 7,5 % est imposée à 12,8 %". The pro-rata split used by `estimateSaleTax` comes from secondary sources.',
        },
      ],
    },
    'per.voluntaryContributionsDeductible': {
      description:
        'Voluntary PER contributions are deductible from taxable income within the retirement-savings ceiling; the deduction is worth deduction × marginal rate.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: true,
          validFrom: '2019-10-01',
          sourceUrl: S.per,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F34982: deductible "par principe et non déductibles sur option"; ceiling 10 % of professional income (max 37 680 €, min 4 710 €), printed on the avis d\'imposition; since 2026-01-01 contributions after age 70 are no longer deductible (age not modeled).',
        },
      ],
    },
    'per.deductedContributionsTaxedAtExit': {
      description:
        'At a capital exit (retirement or main-residence purchase) the share of deducted contributions is taxed at the progressive scale (no 10 % allowance, no social levies); gains bear the PFU.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: true,
          validFrom: '2019-10-01',
          sourceUrl: S.per,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F34982: deducted contributions at the "barème progressif" without the 10 % allowance; non-deducted contributions exempt; gains at the PFU; "accidents de la vie": capital exempt, gains subject to social levies only.',
        },
      ],
    },
    'livretA.exempt': {
      description: 'Livret A interest is exempt from income tax and social levies.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: true,
          validFrom: '2018-01-01',
          sourceUrl: S.livretA,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F2365: "Les intérêts sont exonérés d\'impôt sur le revenu et de prélèvements sociaux."',
        },
      ],
    },
    'ldds.exempt': {
      description: 'LDDS interest is exempt from income tax and social levies.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: true,
          validFrom: '2018-01-01',
          sourceUrl: S.ldds,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F2368: "exonérés d\'impôt sur le revenu et de prélèvements sociaux".',
        },
      ],
    },
    'lep.exempt': {
      description: 'LEP interest is exempt from income tax and social levies.',
      timeAxis: 'EVENT_DATE',
      versions: [
        {
          value: true,
          validFrom: '2018-01-01',
          sourceUrl: S.lep,
          verifiedAt: VERIFIED_AT,
          confidence: 'verified',
          note: 'F2367: "exonérés d\'impôt sur le revenu et de prélèvements sociaux".',
        },
      ],
    },
  },
}

export interface ResolvedTaxRule<V> extends TaxRuleVersion<V> {
  readonly key: TaxRuleKey
  readonly ruleSetId: string
  readonly resolvedFor: IsoDate
}

export class TaxRuleResolutionError extends Error {
  readonly key: TaxRuleKey
  readonly date: IsoDate
  readonly ruleSetId: string

  constructor(ruleSetId: string, key: TaxRuleKey, date: IsoDate, matches: number) {
    super(
      matches === 0
        ? `No version of tax rule "${key}" in rule set ${ruleSetId} applies on ${date}`
        : `${matches} versions of tax rule "${key}" in rule set ${ruleSetId} overlap on ${date}`
    )
    this.name = 'TaxRuleResolutionError'
    this.key = key
    this.date = date
    this.ruleSetId = ruleSetId
  }
}

/** The single version of `key` in force on `date` (see the rule's `timeAxis`); throws otherwise. */
export const resolveRule = <K extends TaxRuleKey>(
  ruleSet: TaxRuleSet,
  key: K,
  date: IsoDate
): ResolvedTaxRule<TaxRuleValues[K]> => {
  assertIsoDate(date, 'date')
  const matches = ruleSet.rules[key].versions.filter(
    version =>
      version.validFrom <= date && (version.validTo === undefined || date <= version.validTo)
  )
  const version = matches[0]
  if (matches.length !== 1 || version === undefined) {
    throw new TaxRuleResolutionError(ruleSet.id, key, date, matches.length)
  }
  return { ...version, key, ruleSetId: ruleSet.id, resolvedFor: date }
}

/** Flat-rate tax of one income year's net taxable gain (PFU income-tax part + social levies). */
export interface AnnualGainTax {
  readonly year: number
  readonly taxableNetGainEur: number
  readonly incomeTaxRate: number
  readonly socialLevyRate: number
  readonly incomeTaxEur: number
  readonly socialLeviesEur: number
  readonly totalTaxEur: number
  readonly sourceUrls: readonly string[]
}

/** Shared by the CTO and digital-asset computations; rates resolved on 31 December of `year`. */
export const computeAnnualGainTax = (
  ruleSet: TaxRuleSet,
  year: number,
  taxableNetGainCents: number,
  incomeTaxRateKey: 'pfu.incomeTaxRate' | 'crypto.incomeTaxRate'
): AnnualGainTax => {
  const date = endOfYear(year)
  const incomeTax = resolveRule(ruleSet, incomeTaxRateKey, date)
  const socialLevies = resolveRule(ruleSet, 'socialLevies.patrimoine', date)
  const incomeTaxCents = applyRate(taxableNetGainCents, incomeTax.value)
  const socialLeviesCents = applyRate(taxableNetGainCents, socialLevies.value)
  return {
    year,
    taxableNetGainEur: fromCents(taxableNetGainCents),
    incomeTaxRate: incomeTax.value,
    socialLevyRate: socialLevies.value,
    incomeTaxEur: fromCents(incomeTaxCents),
    socialLeviesEur: fromCents(socialLeviesCents),
    totalTaxEur: fromCents(incomeTaxCents + socialLeviesCents),
    sourceUrls: [incomeTax.sourceUrl, socialLevies.sourceUrl],
  }
}
