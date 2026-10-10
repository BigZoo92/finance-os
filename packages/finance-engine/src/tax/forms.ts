import type { CryptoCapitalGains } from './crypto-150vhbis'
import type { CtoCapitalGains, CtoCarryForwardBalance, CtoLossCarryForward } from './cto-pmp'
import {
  applyRate,
  assertIsoDate,
  assertNonEmpty,
  endOfYear,
  fromCents,
  nonNegativeCents,
  roundUnitValue,
  TaxInputError,
  yearOf,
} from './internal'
import type { IsoDate } from './internal'
import { TAX_SOURCE_URLS } from './rules'

/**
 * Structured summaries (not PDFs) that prepare the annual return from computed
 * results: 2074 (securities disposals of a foreign broker without IFU), 2086
 * (digital assets), 3916-3916-bis (accounts abroad) and 2047 (foreign
 * dividends with withholding tax).
 *
 * Box numbers are given only where an official page was read on 2026-10-10:
 * 3VG / 3VH (impots.gouv simulator help, revenus 2025), 3AN / 3BN (impots.gouv
 * pages on digital assets), 8VL (brochure pratique IR 2025, read through search
 * excerpts). The line numbers of the PDF forms could not be parsed and are
 * deliberately not asserted: every amount carries its form label instead.
 */

const S = TAX_SOURCE_URLS

const assertTaxYear = (taxYear: number): void => {
  if (!Number.isInteger(taxYear) || taxYear < 1900 || taxYear > 2999) {
    throw new TaxInputError('INVALID_INPUT', `taxYear must be a calendar year, got ${taxYear}`)
  }
}

const COUNTRY_CODE = /^[A-Z]{2}$/

const normalizeCountry = (country: string, field: string): string => {
  const code = country.trim().toUpperCase()
  if (!COUNTRY_CODE.test(code)) {
    throw new TaxInputError(
      'INVALID_INPUT',
      `${field} must be an ISO 3166-1 alpha-2 code, got "${country}"`
    )
  }
  return code
}

export interface Form2074Line {
  readonly tradeId: string
  readonly designation: string
  readonly intermediary: string
  readonly date: IsoDate
  readonly quantity: number
  readonly unitDisposalPriceEur: number
  readonly grossDisposalPriceEur: number
  readonly disposalFeesEur: number
  readonly netDisposalPriceEur: number
  /** Weighted average acquisition price per unit, acquisition fees included. */
  readonly unitAcquisitionPriceEur: number
  readonly acquisitionPriceEur: number
  readonly resultEur: number
}

export interface Form2074Summary {
  readonly form: '2074'
  readonly taxYear: number
  readonly lines: readonly Form2074Line[]
  readonly gainsEur: number
  readonly lossesEur: number
  readonly netResultEur: number
  readonly carryForwardUsed: readonly CtoLossCarryForward[]
  readonly expiredCarryForwards: readonly CtoLossCarryForward[]
  readonly carryForwardsAfter: readonly CtoCarryForwardBalance[]
  /** Form 2042 C box 3VG: net gain after the year's and carried-forward losses. */
  readonly box3VG: number
  /** Form 2042 C box 3VH: net loss of the year, carried forward 10 years. */
  readonly box3VH: number
  readonly notes: readonly string[]
  readonly sourceUrls: readonly string[]
}

export interface Form2074Input {
  readonly computation: CtoCapitalGains
  readonly taxYear: number
  /** Display names by instrument id; the id is used when absent. */
  readonly instrumentNames?: Readonly<Record<string, string>>
  /** Intermediary names by account id, e.g. "Interactive Brokers Ireland Limited". */
  readonly intermediaryNames?: Readonly<Record<string, string>>
}

/**
 * Form 2074 data for a CTO held with a foreign broker (no IFU, the owner
 * computes the gains). A year without disposal reports the carry-forwards
 * left by the last year with disposals.
 */
export const buildForm2074Summary = (input: Form2074Input): Form2074Summary => {
  const { computation, taxYear } = input
  assertTaxYear(taxYear)
  const lines = computation.disposals
    .filter(disposal => disposal.year === taxYear)
    .map(disposal => ({
      tradeId: disposal.tradeId,
      designation: input.instrumentNames?.[disposal.instrumentId] ?? disposal.instrumentId,
      intermediary: input.intermediaryNames?.[disposal.accountId] ?? disposal.accountId,
      date: disposal.date,
      quantity: disposal.quantity,
      unitDisposalPriceEur: roundUnitValue(disposal.grossProceedsEur / disposal.quantity),
      grossDisposalPriceEur: disposal.grossProceedsEur,
      disposalFeesEur: disposal.disposalFeesEur,
      netDisposalPriceEur: disposal.netProceedsEur,
      unitAcquisitionPriceEur: disposal.weightedAverageCostEur,
      acquisitionPriceEur: disposal.acquisitionCostEur,
      resultEur: disposal.gainEur,
    }))
  const year = computation.years.find(summary => summary.year === taxYear)
  const previous = computation.years.filter(summary => summary.year < taxYear).at(-1)
  const notes = [
    'Courtier étranger sans IFU : plus-values calculées par le contribuable, détaillées sur la 2074 puis reportées sur la 2042 C (case 3VG ou 3VH).',
    'Prix d’acquisition au prix moyen pondéré, frais d’acquisition inclus ; prix de cession net des frais de cession.',
    computation.pmpScope === 'ACCOUNT'
      ? 'Prix moyen pondéré calculé compte par compte (tolérance BOI-RPPM-PVBMI-20-10-20-40 §40).'
      : 'Prix moyen pondéré calculé sur l’ensemble des comptes-titres ordinaires (CGI art. 150-0 D, 3).',
    'Montants en euros au cours du jour de chaque opération ; la déclaration attend des euros entiers.',
    'Numéros de lignes du formulaire non vérifiés : reporter chaque montant à son libellé.',
  ]
  return {
    form: '2074',
    taxYear,
    lines,
    gainsEur: year?.gainsEur ?? 0,
    lossesEur: year?.lossesEur ?? 0,
    netResultEur: year?.netResultEur ?? 0,
    carryForwardUsed: year?.carryForwardUsed ?? [],
    expiredCarryForwards: year?.expiredCarryForwards ?? [],
    carryForwardsAfter:
      year?.carryForwardsAfter ??
      previous?.carryForwardsAfter.filter(balance => balance.lastUsableYear >= taxYear) ??
      [],
    box3VG: year?.taxableNetGainEur ?? 0,
    box3VH: year?.netLossEur ?? 0,
    notes,
    sourceUrls: [
      S.weightedAverageCost,
      S.acquisitionFees,
      S.securitiesDisposals,
      S.securitiesBoxes,
    ],
  }
}

export interface Form2086Line {
  readonly eventId: string
  readonly date: IsoDate
  /** Valeur globale du portefeuille au moment de la cession. */
  readonly portfolioValueEur: number
  /** Prix de cession. */
  readonly disposalPriceEur: number
  /** Frais de cession. */
  readonly disposalFeesEur: number
  /** Prix de cession net des frais. */
  readonly netDisposalPriceEur: number
  /** Prix total d'acquisition net, avant la cession. */
  readonly totalAcquisitionPriceEur: number
  /** Fraction de capital initial contenue dans la cession. */
  readonly acquisitionFractionEur: number
  /** Plus-value ou moins-value. */
  readonly resultEur: number
}

export interface Form2086Summary {
  readonly form: '2086'
  readonly taxYear: number
  readonly lines: readonly Form2086Line[]
  readonly totalDisposalPricesEur: number
  /** Null when the year has no taxable disposal. */
  readonly exemptionThresholdEur: number | null
  readonly exempt: boolean
  readonly netResultEur: number
  /** Form 2042 C box 3AN: net gain when the year is not exempt. */
  readonly box3AN: number
  /** Form 2042 C box 3BN: net loss, neither carried forward nor offset elsewhere. */
  readonly box3BN: number
  readonly notes: readonly string[]
  readonly sourceUrls: readonly string[]
}

export const buildForm2086Summary = ({
  computation,
  taxYear,
}: {
  readonly computation: CryptoCapitalGains
  readonly taxYear: number
}): Form2086Summary => {
  assertTaxYear(taxYear)
  const year = computation.years.find(summary => summary.year === taxYear)
  const lines = computation.disposals
    .filter(disposal => disposal.year === taxYear)
    .map(disposal => ({
      eventId: disposal.eventId,
      date: disposal.date,
      portfolioValueEur: disposal.portfolioValueEur,
      disposalPriceEur: disposal.proceedsEur,
      disposalFeesEur: disposal.feesEur,
      netDisposalPriceEur: disposal.netProceedsEur,
      totalAcquisitionPriceEur: disposal.totalAcquisitionPriceBeforeEur,
      acquisitionFractionEur: disposal.acquisitionFractionEur,
      resultEur: disposal.gainEur,
    }))
  const exempt = year?.exempt ?? true
  const notes: string[] = []
  if (year === undefined) {
    notes.push(`Aucune cession imposable d’actifs numériques en ${taxYear}.`)
  } else if (exempt) {
    notes.push(
      `Total des prix de cession ≤ ${year.exemptionThresholdEur} € : cessions exonérées (BOI-RPPM-PVBMC-30-10 §90-§110) ; aucune plus-value à reporter.`
    )
  } else if (year.netResultEur >= 0) {
    notes.push(
      'Plus-value nette à reporter case 3AN de la 2042 C (option pour le barème : case 3CN, non modélisée).'
    )
  } else {
    notes.push(
      'Moins-value nette à reporter case 3BN : ni reportable ni imputable sur d’autres plus-values.'
    )
  }
  notes.push(
    'Échanges entre actifs numériques sans soulte (stablecoins compris) : sursis d’imposition, non déclarés comme cessions.',
    'Comptes d’actifs numériques ouverts auprès d’entités établies à l’étranger : formulaire 3916-3916-bis.',
    'Numéros de lignes du formulaire non vérifiés : reporter chaque montant à son libellé.'
  )
  return {
    form: '2086',
    taxYear,
    lines,
    totalDisposalPricesEur: year?.totalProceedsEur ?? 0,
    exemptionThresholdEur: year?.exemptionThresholdEur ?? null,
    exempt,
    netResultEur: year?.netResultEur ?? 0,
    box3AN: year === undefined || exempt ? 0 : year.taxableNetGainEur,
    box3BN: year === undefined || exempt ? 0 : year.netLossEur,
    notes,
    sourceUrls: [S.cryptoTaxBase, S.cryptoScope, S.cryptoDeclaration],
  }
}

export type ForeignAccountKind =
  | 'BANK'
  | 'SECURITIES'
  | 'DIGITAL_ASSETS'
  | 'LIFE_INSURANCE_OR_CAPITALISATION'

export interface ForeignAccountInput {
  readonly id: string
  readonly kind: ForeignAccountKind
  readonly institutionName: string
  readonly institutionAddress?: string
  /** ISO 3166-1 alpha-2 code of the establishment keeping the account; a French branch is "FR". */
  readonly country: string
  /** Account number, IBAN or platform identifier. */
  readonly accountReference?: string
  readonly openedOn?: IsoDate
  readonly closedOn?: IsoDate
}

export interface Form3916Entry {
  readonly accountId: string
  readonly kind: ForeignAccountKind
  readonly institutionName: string
  readonly institutionAddress: string | null
  readonly country: string
  readonly accountReference: string | null
  readonly openedOn: IsoDate | null
  readonly closedOn: IsoDate | null
}

export interface Form3916Exclusion {
  readonly accountId: string
  readonly reason: 'HELD_IN_FRANCE' | 'NOT_OPEN_DURING_YEAR'
}

export interface Form3916Summary {
  readonly form: '3916-3916-bis'
  readonly taxYear: number
  /** Bank, securities and capitalisation or life-insurance accounts held abroad. */
  readonly accounts: readonly Form3916Entry[]
  /** Digital-asset accounts with an entity established abroad (3916-bis part). */
  readonly digitalAssetAccounts: readonly Form3916Entry[]
  readonly excluded: readonly Form3916Exclusion[]
  readonly issues: readonly string[]
  readonly notes: readonly string[]
  readonly sourceUrls: readonly string[]
}

/**
 * Accounts to declare for `taxYear`: every account kept by an establishment
 * outside France and open at some point of the year (opened, held, used or
 * closed during it), with or without income. An unknown opening date keeps
 * the account in the list and raises an issue.
 */
export const buildForm3916Summary = ({
  taxYear,
  accounts,
}: {
  readonly taxYear: number
  readonly accounts: readonly ForeignAccountInput[]
}): Form3916Summary => {
  assertTaxYear(taxYear)
  const yearStart = `${taxYear}-01-01`
  const yearEnd = endOfYear(taxYear)
  const declared: Form3916Entry[] = []
  const excluded: Form3916Exclusion[] = []
  const issues: string[] = []

  for (const [index, account] of accounts.entries()) {
    const field = `accounts[${index}]`
    assertNonEmpty(account.id, `${field}.id`)
    assertNonEmpty(account.institutionName, `${field}.institutionName`)
    const country = normalizeCountry(account.country, `${field}.country`)
    if (account.openedOn !== undefined) {
      assertIsoDate(account.openedOn, `${field}.openedOn`)
    }
    if (account.closedOn !== undefined) {
      assertIsoDate(account.closedOn, `${field}.closedOn`)
      if (account.openedOn !== undefined && account.closedOn < account.openedOn) {
        throw new TaxInputError('INVALID_INPUT', `${field}.closedOn precedes openedOn`)
      }
    }
    if (country === 'FR') {
      excluded.push({ accountId: account.id, reason: 'HELD_IN_FRANCE' })
      continue
    }
    const openedAfterYear = account.openedOn !== undefined && account.openedOn > yearEnd
    const closedBeforeYear = account.closedOn !== undefined && account.closedOn < yearStart
    if (openedAfterYear || closedBeforeYear) {
      excluded.push({ accountId: account.id, reason: 'NOT_OPEN_DURING_YEAR' })
      continue
    }
    if (account.openedOn === undefined) {
      issues.push(
        `Compte ${account.id} (${account.institutionName}) : date d’ouverture inconnue, déclaré par prudence.`
      )
    }
    declared.push({
      accountId: account.id,
      kind: account.kind,
      institutionName: account.institutionName,
      institutionAddress: account.institutionAddress ?? null,
      country,
      accountReference: account.accountReference ?? null,
      openedOn: account.openedOn ?? null,
      closedOn: account.closedOn ?? null,
    })
  }

  const byCountryThenInstitution = (left: Form3916Entry, right: Form3916Entry) =>
    left.country.localeCompare(right.country) ||
    left.institutionName.localeCompare(right.institutionName) ||
    left.accountId.localeCompare(right.accountId)
  const sorted = [...declared].sort(byCountryThenInstitution)
  return {
    form: '3916-3916-bis',
    taxYear,
    accounts: sorted.filter(entry => entry.kind !== 'DIGITAL_ASSETS'),
    digitalAssetAccounts: sorted.filter(entry => entry.kind === 'DIGITAL_ASSETS'),
    excluded,
    issues,
    notes: [
      'Déclaration annexée à la déclaration de revenus : comptes ouverts, détenus, utilisés ou clos à l’étranger pendant l’année, même sans revenu (formulaire 3916-3916-bis).',
      'Le pays retenu est celui de l’établissement qui tient le compte : un compte tenu par une succursale française n’est pas un compte à l’étranger.',
      'La case de la 2042 signalant des comptes à l’étranger (8UU selon des sources secondaires) n’a pas été vérifiée.',
    ],
    sourceUrls: [S.foreignAccounts, S.cryptoDeclaration],
  }
}

export interface ForeignDividendInput {
  readonly id: string
  readonly paymentDate: IsoDate
  /** ISO 3166-1 alpha-2 code of the paying company's state. */
  readonly sourceCountry: string
  readonly payerName?: string
  /** Dividend before foreign withholding, EUR at the payment date. */
  readonly grossAmountEur: number
  readonly foreignTaxWithheldEur: number
}

export interface Form2047CountryLine {
  readonly country: string
  readonly dividendCount: number
  readonly grossAmountEur: number
  readonly foreignTaxWithheldEur: number
  /** Amount received: gross − foreign tax. */
  readonly netAmountEur: number
  /** Rate of the 2047 notice for the country, applied to the net amount; null when not supplied. */
  readonly creditRateOnNet: number | null
  /** Sum per dividend of min(net × rate, foreign tax); null without a rate. */
  readonly taxCreditEur: number | null
  /** Foreign tax above the credit (to reclaim abroad, or lost); null without a rate. */
  readonly nonCreditableForeignTaxEur: number | null
}

export interface Form2047Summary {
  readonly form: '2047'
  readonly taxYear: number
  readonly countries: readonly Form2047CountryLine[]
  readonly grossAmountEur: number
  readonly foreignTaxWithheldEur: number
  readonly netAmountEur: number
  /** Form 2042 C box 8VL: total tax credit; partial when `complete` is false. */
  readonly box8VL: number
  readonly complete: boolean
  readonly issues: readonly string[]
  readonly notes: readonly string[]
  readonly sourceUrls: readonly string[]
}

interface CountryTotals {
  dividendCount: number
  grossCents: number
  withheldCents: number
  creditCents: number
}

/**
 * Dividends received abroad (foreign broker, no French paying agent) for
 * `taxYear`; dividends paid in other years are ignored. The credit of each
 * dividend is the foreign tax, capped at the net amount × the country rate of
 * the 2047 notice (brochure IR 2025: "il correspond à l'impôt étranger, sauf
 * lorsque le produit du montant net par le taux applicable est inférieur").
 * The country rates are inputs: the notice table was not read by this module.
 * The credit is further limited to the French tax on that income when the
 * return is computed, which this summary does not do.
 */
export const buildForm2047Summary = ({
  taxYear,
  dividends,
  creditRatesOnNet,
}: {
  readonly taxYear: number
  readonly dividends: readonly ForeignDividendInput[]
  readonly creditRatesOnNet: Readonly<Record<string, number>>
}): Form2047Summary => {
  assertTaxYear(taxYear)
  const totals = new Map<string, CountryTotals>()
  for (const [index, dividend] of dividends.entries()) {
    const field = `dividends[${index}]`
    assertNonEmpty(dividend.id, `${field}.id`)
    assertIsoDate(dividend.paymentDate, `${field}.paymentDate`)
    const country = normalizeCountry(dividend.sourceCountry, `${field}.sourceCountry`)
    const grossCents = nonNegativeCents(dividend.grossAmountEur, `${field}.grossAmountEur`)
    const withheldCents = nonNegativeCents(
      dividend.foreignTaxWithheldEur,
      `${field}.foreignTaxWithheldEur`
    )
    if (withheldCents > grossCents) {
      throw new TaxInputError(
        'INVALID_INPUT',
        `${field}.foreignTaxWithheldEur exceeds grossAmountEur`
      )
    }
    if (yearOf(dividend.paymentDate) !== taxYear) {
      continue
    }
    const rate = creditRatesOnNet[country]
    if (rate !== undefined && (!Number.isFinite(rate) || rate < 0 || rate > 1)) {
      throw new TaxInputError(
        'INVALID_INPUT',
        `creditRatesOnNet.${country} must be a rate between 0 and 1`
      )
    }
    const line = totals.get(country) ?? {
      dividendCount: 0,
      grossCents: 0,
      withheldCents: 0,
      creditCents: 0,
    }
    line.dividendCount += 1
    line.grossCents += grossCents
    line.withheldCents += withheldCents
    if (rate !== undefined) {
      line.creditCents += Math.min(applyRate(grossCents - withheldCents, rate), withheldCents)
    }
    totals.set(country, line)
  }

  const countries = [...totals]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([country, line]): Form2047CountryLine => {
      const rate = creditRatesOnNet[country] ?? null
      return {
        country,
        dividendCount: line.dividendCount,
        grossAmountEur: fromCents(line.grossCents),
        foreignTaxWithheldEur: fromCents(line.withheldCents),
        netAmountEur: fromCents(line.grossCents - line.withheldCents),
        creditRateOnNet: rate,
        taxCreditEur: rate === null ? null : fromCents(line.creditCents),
        nonCreditableForeignTaxEur:
          rate === null ? null : fromCents(line.withheldCents - line.creditCents),
      }
    })
  const issues = countries
    .filter(line => line.creditRateOnNet === null)
    .map(
      line =>
        `${line.country} : taux de crédit d’impôt de la notice 2047 non fourni, crédit non calculé.`
    )
  const sum = (pick: (line: CountryTotals) => number) =>
    [...totals.values()].reduce((total, line) => total + pick(line), 0)
  const grossCents = sum(line => line.grossCents)
  const withheldCents = sum(line => line.withheldCents)
  return {
    form: '2047',
    taxYear,
    countries,
    grossAmountEur: fromCents(grossCents),
    foreignTaxWithheldEur: fromCents(withheldCents),
    netAmountEur: fromCents(grossCents - withheldCents),
    box8VL: fromCents(sum(line => line.creditCents)),
    complete: issues.length === 0,
    issues,
    notes: [
      'Dividendes encaissés à l’étranger : déclaration 2047, crédit d’impôt conventionnel reporté case 8VL de la 2042 C.',
      'Crédit par dividende = impôt étranger, plafonné au montant net × taux de la notice 2047 du pays ; il ne peut excéder l’impôt français afférent à ces revenus.',
      'Le dividende brut reste imposable en France (PFU ou barème) ; son report sur la 2042 n’est pas déterminé ici.',
      'Taux par pays fournis par l’appelant depuis la notice 2047 de l’année : non vérifiés par le module.',
    ],
    sourceUrls: [S.foreignIncome],
  }
}
