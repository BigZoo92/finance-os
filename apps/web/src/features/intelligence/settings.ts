import {
  type DecisionSettingsDto,
  type HeldInstrumentDto,
  type HouseholdProfileInputDto,
  householdProfileInputSchema,
  type InstrumentClassificationInputDto,
  instrumentAssetClassSchema,
  instrumentClassificationInputSchema,
  type PolicyInputDto,
  policyInputSchema,
} from '@finance-os/api-contract/intelligence'
import { ApiRequestError } from '@/lib/api'
import { toErrorMessage } from '@/lib/format'
import { parseDecimalInput } from './owner-response'

/*
 * Decision settings: what the owner declares about the household, the investment policy they
 * approve and the class of each held instrument. Forms keep raw field strings (percentages as the
 * owner types them); every body is validated by the shared contract schema before it is sent.
 * Versions are append-only: a form always records a new version, it never edits one.
 */

export type Household = NonNullable<DecisionSettingsDto['household']>
export type Policy = NonNullable<DecisionSettingsDto['policy']>
export type InstrumentAssetClass = InstrumentClassificationInputDto['assetClass']
export type CoreClass = keyof PolicyInputDto['coreTargets']
export type IncomeStability = HouseholdProfileInputDto['incomeStability']
type RiskTolerance = NonNullable<HouseholdProfileInputDto['riskTolerance']>

/** A yes/no answer the owner may also leave unknown (`null` in the contract). */
export type TriState = 'yes' | 'no' | 'unknown'

export const toTriState = (value: boolean | null): TriState =>
  value === null ? 'unknown' : value ? 'yes' : 'no'

const fromTriState = (value: TriState) => (value === 'unknown' ? null : value === 'yes')

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

export const CORE_CLASSES: readonly CoreClass[] = [
  'equity',
  'bond',
  'money_market',
  'euro_fund',
  'real_estate',
]

export const ASSET_CLASS_OPTIONS: readonly InstrumentAssetClass[] =
  instrumentAssetClassSchema.options

export const ASSET_CLASS_LABEL: Record<InstrumentAssetClass | 'unclassified', string> = {
  equity: 'Actions',
  bond: 'Obligations',
  money_market: 'Monétaire',
  euro_fund: 'Fonds en euros',
  cash: 'Liquidités',
  crypto: 'Crypto',
  stablecoin: 'Stablecoins',
  real_estate: 'Immobilier',
  other: 'Autre',
  unclassified: 'Non classé',
}

export const CLASSIFICATION_SOURCE_LABEL: Record<HeldInstrumentDto['source'], string> = {
  owner: 'Déclaré par vous',
  provider: 'Fournisseur',
  seed: 'Référentiel',
  inferred: 'Déduit du type',
}

const INSTRUMENT_KIND_LABEL: Record<string, string> = {
  equity: 'Action',
  etf: 'ETF',
  fund: 'Fonds',
  bond: 'Obligation',
  crypto: 'Crypto',
  stablecoin: 'Stablecoin',
  cash: 'Liquidités',
  euro_fund: 'Fonds en euros',
  money_market: 'Monétaire',
  real_estate: 'Immobilier',
  other: 'Autre',
}

/** A provider kind without a human label is not shown rather than exposed raw. */
export const instrumentKindLabel = (kind: string) => INSTRUMENT_KIND_LABEL[kind] ?? null

export const peaEligibilityLabel = (value: boolean | null) =>
  value === null ? 'Éligibilité PEA inconnue' : value ? 'Éligible PEA' : 'Non éligible PEA'

export const INCOME_STABILITY_LABEL: Record<IncomeStability, string> = {
  stable: 'Stables',
  variable: 'Variables',
  irregular: 'Irréguliers',
}

export const RISK_TOLERANCE_LABEL: Record<RiskTolerance, string> = {
  low: 'Faible',
  medium: 'Moyenne',
  high: 'Élevée',
}

export const TRI_STATE_LABEL: Record<TriState, string> = {
  yes: 'Oui',
  no: 'Non',
  unknown: 'Inconnu',
}

/** What each declaration changes in the next decision, as the engine reads it. */
export const SETTING_EFFECT = {
  essentialMonthlySpend:
    'Fixe le tampon de sécurité : mois de tampon × dépenses. Sans elles, la décision s’abstient sur la liquidité.',
  incomeStability: 'Fixe la durée du tampon : plus les revenus sont irréguliers, plus il est long.',
  bufferMonthsOverride: 'Remplace la durée liée à la stabilité des revenus.',
  lepEligible: 'Oui ouvre le LEP en premier palier de l’épargne de précaution.',
  notUsedYet: 'Enregistré, pas encore utilisé par la décision.',
  coreTargets:
    'Répartition visée du socle. Un écart au-delà de la bande déclenche un rééquilibrage.',
  singleLine:
    'Une action isolée au-delà du plafond toléré est réduite. Les fonds indiciels larges ne sont pas concernés.',
  cryptoCap: 'Au-delà du budget, l’exposition crypto est réduite.',
  satellite: 'Aucune stratégie satellite n’a encore fait ses preuves.',
  minActionGain: 'Une action dont le gain estimé est inférieur n’est pas recommandée.',
  assetClass:
    'Range la ligne dans une poche du socle. Tant qu’une valeur notable reste non classée, aucune allocation n’est proposée.',
  isBroadIndex:
    'Un fonds indiciel large peut recevoir les versements et échappe au plafond par ligne.',
  peaEligible: 'Un achat en PEA exige une éligibilité confirmée.',
} as const

export const HOUSEHOLD_NOTE_MAX_LENGTH = 480
export const RATIONALE_MAX_LENGTH = 1000
export const CLASSIFICATION_NOTE_MAX_LENGTH = 280

// ---------------------------------------------------------------------------
// Number fields
// ---------------------------------------------------------------------------

const toInputNumber = (value: number) => String(value).replace('.', ',')

/** Ratio (0.045) → percentage field (`4,5`); unknown stays empty. */
export const ratioToPercentInput = (ratio: number | null | undefined) =>
  ratio === null || ratio === undefined ? '' : toInputNumber(Math.round(ratio * 10_000) / 100)

const amountToInput = (value: number | null | undefined) =>
  value === null || value === undefined ? '' : toInputNumber(value)

// Percentage field → ratio, rounded so `33,3` is 0.333 and not 0.33299999999999996.
const percentInputToRatio = (value: string) => {
  const percent = parseDecimalInput(value)
  return percent === undefined ? undefined : Math.round(percent * 10_000) / 1_000_000
}

const orNull = (value: number | undefined) => (value === undefined ? null : value)

export type FieldErrors<TField extends string> = Partial<Record<TField, string>>

export type BodyResult<TBody, TField extends string> =
  | { ok: true; body: TBody }
  | { ok: false; errors: FieldErrors<TField> }

type Issue = { path: PropertyKey[] }

/** First contract issue per form field, in the owner's words. */
export const collectErrors = <TField extends string>(
  issues: readonly Issue[],
  messageFor: (field: TField, issue: Issue) => string | undefined,
  fields: readonly TField[]
): FieldErrors<TField> => {
  const errors: FieldErrors<TField> = {}
  for (const issue of issues) {
    const field = issue.path[0]
    if (typeof field !== 'string' || !fields.includes(field as TField)) continue
    const message = messageFor(field as TField, issue)
    if (message && errors[field as TField] === undefined) errors[field as TField] = message
  }
  return errors
}

// ---------------------------------------------------------------------------
// Household profile
// ---------------------------------------------------------------------------

export type HouseholdField = keyof HouseholdProfileInputDto

export type HouseholdDraft = {
  essentialMonthlySpendEur: string
  monthlyNetIncomeEur: string
  incomeStability: IncomeStability | ''
  bufferMonthsOverride: string
  riskTolerance: RiskTolerance | 'unknown'
  maxDrawdownTolerancePct: string
  marginalTaxRatePct: string
  taxParts: string
  lepEligible: TriState
  note: string
}

/** A new version starts from the version in force, so only what changed needs typing. */
export const householdDraftFrom = (household: Household | null): HouseholdDraft => ({
  essentialMonthlySpendEur: amountToInput(household?.essentialMonthlySpendEur),
  monthlyNetIncomeEur: amountToInput(household?.monthlyNetIncomeEur),
  incomeStability: household?.incomeStability ?? '',
  bufferMonthsOverride: amountToInput(household?.bufferMonthsOverride),
  riskTolerance: household?.riskTolerance ?? 'unknown',
  maxDrawdownTolerancePct: ratioToPercentInput(household?.maxDrawdownTolerance),
  marginalTaxRatePct: ratioToPercentInput(household?.marginalTaxRate),
  taxParts: amountToInput(household?.taxParts),
  lepEligible: toTriState(household?.lepEligible ?? null),
  note: '',
})

const HOUSEHOLD_ERROR: Record<HouseholdField, string> = {
  essentialMonthlySpendEur: 'Indiquez vos dépenses essentielles mensuelles (montant positif).',
  monthlyNetIncomeEur: 'Le revenu net est un montant positif ou nul.',
  incomeStability: 'Choisissez la stabilité de vos revenus.',
  bufferMonthsOverride: 'Le tampon imposé est compris entre 0 et 36 mois.',
  riskTolerance: 'Tolérance au risque invalide.',
  maxDrawdownTolerance: 'La perte maximale tolérée est comprise entre 0 et 100 %.',
  marginalTaxRate: 'Le taux marginal est compris entre 0 et 100 %.',
  taxParts: 'Le nombre de parts est compris entre 1 et 20.',
  lepEligible: 'Éligibilité au LEP invalide.',
  note: `La note est limitée à ${HOUSEHOLD_NOTE_MAX_LENGTH} caractères.`,
}

const HOUSEHOLD_FIELDS = Object.keys(HOUSEHOLD_ERROR) as HouseholdField[]

export const buildHouseholdBody = (
  draft: HouseholdDraft
): BodyResult<HouseholdProfileInputDto, HouseholdField> => {
  const note = draft.note.trim()
  // Every nullable field is sent: an empty field declares the value unknown in the new version.
  const candidate = {
    essentialMonthlySpendEur: parseDecimalInput(draft.essentialMonthlySpendEur),
    monthlyNetIncomeEur: orNull(parseDecimalInput(draft.monthlyNetIncomeEur)),
    incomeStability: draft.incomeStability || undefined,
    bufferMonthsOverride: orNull(parseDecimalInput(draft.bufferMonthsOverride)),
    riskTolerance: draft.riskTolerance === 'unknown' ? null : draft.riskTolerance,
    maxDrawdownTolerance: orNull(percentInputToRatio(draft.maxDrawdownTolerancePct)),
    marginalTaxRate: orNull(percentInputToRatio(draft.marginalTaxRatePct)),
    taxParts: orNull(parseDecimalInput(draft.taxParts)),
    lepEligible: fromTriState(draft.lepEligible),
    ...(note.length > 0 ? { note } : {}),
  }
  const parsed = householdProfileInputSchema.safeParse(candidate)
  if (parsed.success) return { ok: true, body: parsed.data }
  return {
    ok: false,
    errors: collectErrors(parsed.error.issues, field => HOUSEHOLD_ERROR[field], HOUSEHOLD_FIELDS),
  }
}

// ---------------------------------------------------------------------------
// Investment policy
// ---------------------------------------------------------------------------

export type PolicyField = Exclude<keyof PolicyInputDto, 'satelliteCap'>

export type PolicyDraft = {
  /** Percent of the invested core per class; empty or 0 leaves the class out. */
  targets: Record<CoreClass, string>
  /** Tolerance band per class, in percentage points; empty keeps the engine default. */
  bands: Record<CoreClass, string>
  singleLineCapPct: string
  singleLineBandPct: string
  cryptoCapPct: string
  minActionGainEur: string
  rationale: string
}

const perClass = (read: (assetClass: CoreClass) => string) =>
  Object.fromEntries(CORE_CLASSES.map(assetClass => [assetClass, read(assetClass)])) as Record<
    CoreClass,
    string
  >

/**
 * A new policy starts from the one in force (the seed included). The rationale always starts
 * empty: the owner states why they approve this version.
 */
export const policyDraftFrom = (policy: Policy | null): PolicyDraft => ({
  targets: perClass(assetClass => ratioToPercentInput(policy?.coreTargets[assetClass])),
  bands: perClass(assetClass => ratioToPercentInput(policy?.bands[assetClass])),
  singleLineCapPct: ratioToPercentInput(policy?.singleLineCap),
  singleLineBandPct: ratioToPercentInput(policy?.singleLineBand),
  cryptoCapPct: ratioToPercentInput(policy?.cryptoCap),
  minActionGainEur: amountToInput(policy?.minActionGainEur),
  rationale: '',
})

/** Sum of the core targets as typed, in percent; null while one of them is unreadable. */
export const coreTargetTotalPercent = (draft: PolicyDraft) => {
  let total = 0
  for (const assetClass of CORE_CLASSES) {
    const value = parseDecimalInput(draft.targets[assetClass])
    if (value === undefined) continue
    if (!Number.isFinite(value)) return null
    total += value
  }
  return Math.round(total * 100) / 100
}

const POLICY_ERROR: Record<PolicyField, string> = {
  coreTargets: 'Les cibles du socle doivent totaliser 100 %.',
  bands: 'Chaque bande est comprise entre 0 et 20 points.',
  singleLineCap: 'Le plafond par ligne est compris entre 0 (exclu) et 100 %.',
  singleLineBand: 'La tolérance par ligne est comprise entre 0 et 10 points.',
  cryptoCap: 'Le budget crypto est compris entre 0 et 50 %.',
  minActionGainEur: 'Le gain minimal est compris entre 0 et 10 000 €.',
  rationale: `Expliquez pourquoi vous validez cette politique (${RATIONALE_MAX_LENGTH} caractères au plus).`,
}

const POLICY_FIELDS = Object.keys(POLICY_ERROR) as PolicyField[]

const TARGET_RANGE_ERROR = 'Chaque cible est comprise entre 0 et 100 %.'

export const buildPolicyBody = (draft: PolicyDraft): BodyResult<PolicyInputDto, PolicyField> => {
  const coreTargets: Partial<Record<CoreClass, number>> = {}
  const bands: Partial<Record<CoreClass, number>> = {}
  for (const assetClass of CORE_CLASSES) {
    const target = percentInputToRatio(draft.targets[assetClass])
    if (target === undefined || target === 0) continue
    coreTargets[assetClass] = target
    const band = percentInputToRatio(draft.bands[assetClass])
    if (band !== undefined) bands[assetClass] = band
  }
  const candidate = {
    coreTargets,
    bands,
    singleLineCap: percentInputToRatio(draft.singleLineCapPct),
    singleLineBand: percentInputToRatio(draft.singleLineBandPct),
    cryptoCap: percentInputToRatio(draft.cryptoCapPct),
    // The satellite stays at 0 until a satellite strategy has proven something.
    satelliteCap: 0,
    minActionGainEur: parseDecimalInput(draft.minActionGainEur),
    rationale: draft.rationale.trim(),
  }
  const parsed = policyInputSchema.safeParse(candidate)
  if (parsed.success) return { ok: true, body: parsed.data }
  // A target out of range is reported as such; the 100 % rule only once each target is valid.
  const rangeIssue = parsed.error.issues.some(
    issue => issue.path[0] === 'coreTargets' && issue.path.length > 1
  )
  return {
    ok: false,
    errors: collectErrors(
      parsed.error.issues,
      field => (field === 'coreTargets' && rangeIssue ? TARGET_RANGE_ERROR : POLICY_ERROR[field]),
      POLICY_FIELDS
    ),
  }
}

// ---------------------------------------------------------------------------
// Instrument classification
// ---------------------------------------------------------------------------

export type ClassificationField = keyof InstrumentClassificationInputDto

export type ClassificationDraft = {
  assetClass: InstrumentAssetClass | ''
  isBroadIndex: 'yes' | 'no'
  peaEligible: TriState
  note: string
}

export const classificationDraftFrom = (item: HeldInstrumentDto): ClassificationDraft => ({
  assetClass: item.assetClass === 'unclassified' ? '' : item.assetClass,
  isBroadIndex: item.isBroadIndex ? 'yes' : 'no',
  peaEligible: toTriState(item.peaEligible),
  note: '',
})

const CLASSIFICATION_ERROR: Record<ClassificationField, string> = {
  assetClass: 'Choisissez une classe d’actifs.',
  isBroadIndex: 'Indiquez s’il s’agit d’un fonds indiciel large.',
  peaEligible: 'Éligibilité PEA invalide.',
  note: `La note est limitée à ${CLASSIFICATION_NOTE_MAX_LENGTH} caractères.`,
}

const CLASSIFICATION_FIELDS = Object.keys(CLASSIFICATION_ERROR) as ClassificationField[]

export const buildClassificationBody = (
  draft: ClassificationDraft
): BodyResult<InstrumentClassificationInputDto, ClassificationField> => {
  const note = draft.note.trim()
  const candidate = {
    assetClass: draft.assetClass || undefined,
    isBroadIndex: draft.isBroadIndex === 'yes',
    // Unknown is declared explicitly: the owner states that eligibility is not established.
    peaEligible: fromTriState(draft.peaEligible),
    ...(note.length > 0 ? { note } : {}),
  }
  const parsed = instrumentClassificationInputSchema.safeParse(candidate)
  if (parsed.success) return { ok: true, body: parsed.data }
  return {
    ok: false,
    errors: collectErrors(
      parsed.error.issues,
      field => CLASSIFICATION_ERROR[field],
      CLASSIFICATION_FIELDS
    ),
  }
}

// ---------------------------------------------------------------------------
// Mutation failures
// ---------------------------------------------------------------------------

/** Admin mutation failures, in the owner's words; never the internal API details. */
export const settingsMutationErrorMessage = (error: unknown) => {
  if (error instanceof ApiRequestError) {
    if (error.status === 400) return 'Valeurs refusées. Vérifiez le formulaire.'
    if (error.status === 404) return 'Instrument introuvable. Actualisez la liste.'
  }
  return toErrorMessage(error)
}
