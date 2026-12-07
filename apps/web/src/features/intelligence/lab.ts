import {
  type HypothesisInputDto,
  type HypothesisResolutionInputDto,
  hypothesisInputSchema,
  hypothesisResolutionInputSchema,
  type LabViewDto,
  type ThesisInputDto,
  thesisInputSchema,
} from '@finance-os/api-contract/intelligence'
import type { StatusTone } from '@finance-os/ui/components'
import { ApiRequestError } from '@/lib/api'
import { toErrorMessage } from '@/lib/format'
import { parseDecimalInput } from './owner-response'
import { type BodyResult, collectErrors, type FieldErrors } from './settings'

/*
 * Research lab: falsifiable hypotheses scored as probabilities, versioned theses and the log of
 * discarded opportunities. Nothing here reaches a decision. Forms keep raw field strings; every
 * body is validated by the shared contract schema before it is sent.
 */

export type LabHypothesis = LabViewDto['hypotheses'][number]
export type LabThesis = LabViewDto['theses'][number]
export type LabOpportunity = LabViewDto['opportunities'][number]

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

export const HYPOTHESIS_STATUS_VIEW: Record<
  LabHypothesis['status'],
  { label: string; tone: StatusTone }
> = {
  open: { label: 'Ouverte', tone: 'neutral' },
  testing: { label: 'En test', tone: 'progress' },
  supported: { label: 'Confirmée', tone: 'neutral' },
  refuted: { label: 'Réfutée', tone: 'neutral' },
  abandoned: { label: 'Abandonnée', tone: 'neutral' },
}

export const outcomeLabel = (outcome: boolean | null) =>
  outcome === null ? 'En attente' : outcome ? 'Réalisé' : 'Non réalisé'

export const THESIS_STATUS_VIEW: Record<LabThesis['status'], { label: string; tone: StatusTone }> =
  {
    ACTIVE: { label: 'Active', tone: 'progress' },
    WEAKENED: { label: 'Affaiblie', tone: 'attention' },
    INVALIDATED: { label: 'Invalidée', tone: 'neutral' },
    EXPIRED: { label: 'Expirée', tone: 'neutral' },
    RESOLVED: { label: 'Résolue', tone: 'neutral' },
  }

export const THESIS_BOOK_LABEL: Record<LabThesis['book'], string> = {
  core: 'Cœur',
  satellite: 'Satellite',
  research: 'Recherche',
}

export const OPPORTUNITY_DISPOSITION_LABEL: Record<LabOpportunity['disposition'], string> = {
  discarded: 'Écartée',
  watch: 'À surveiller',
  shadow_position: 'Position fictive',
}

const SCANNER_LABEL: Record<string, string> = {
  core_candidates: 'Candidats du cœur',
}

/** A scanner without a human label is named generically rather than exposed raw. */
export const scannerLabel = (scanner: string) => SCANNER_LABEL[scanner] ?? 'Détecteur'

/**
 * A hypothesis is answered once its date has come (the API refuses earlier answers, which would
 * leak hindsight) and only once. `today` is the UTC calendar day, unknown during SSR.
 */
export const isResolvable = (hypothesis: LabHypothesis, today: string | null) =>
  today !== null &&
  hypothesis.outcome === null &&
  hypothesis.resolvesOn !== null &&
  (hypothesis.status === 'open' || hypothesis.status === 'testing') &&
  today >= hypothesis.resolvesOn

export const HYPOTHESIS_TEXT_MAX = { title: 160, statement: 1000, criterion: 500 } as const
export const THESIS_TEXT_MAX = { claim: 1000, subject: 200, line: 300, evidence: 500 } as const
export const EVIDENCE_MAX_LENGTH = 1000
export const THESIS_LIST_MAX = 10

// ---------------------------------------------------------------------------
// New hypothesis
// ---------------------------------------------------------------------------

export type HypothesisField = keyof HypothesisInputDto

export type HypothesisDraft = {
  title: string
  statement: string
  falsification: string
  /** Probability as the owner types it, in percent. */
  probabilityPct: string
  /** `YYYY-MM-DD` from a date field. */
  resolvesOn: string
  resolutionCriterion: string
}

export const emptyHypothesisDraft = (): HypothesisDraft => ({
  title: '',
  statement: '',
  falsification: '',
  probabilityPct: '',
  resolvesOn: '',
  resolutionCriterion: '',
})

const HYPOTHESIS_ERROR: Record<HypothesisField, string> = {
  title: 'Le titre compte de 3 à 160 caractères.',
  statement: 'L’énoncé compte de 10 à 1 000 caractères.',
  falsification: 'Indiquez ce qui la réfuterait (10 à 1 000 caractères).',
  probability: 'La probabilité est comprise entre 1 et 99 %.',
  resolvesOn: 'Choisissez une date de résolution à venir.',
  resolutionCriterion: 'Le critère de résolution compte de 10 à 500 caractères.',
}

const HYPOTHESIS_FIELDS = Object.keys(HYPOTHESIS_ERROR) as HypothesisField[]

// Percent field → probability, rounded so `33,3` is 0.333 and not 0.33299999999999996.
const percentToProbability = (value: string) => {
  const percent = parseDecimalInput(value)
  return percent === undefined ? undefined : Math.round(percent * 100) / 10_000
}

export const buildHypothesisBody = (
  draft: HypothesisDraft,
  { today }: { today: string | null }
): BodyResult<HypothesisInputDto, HypothesisField> => {
  const candidate = {
    title: draft.title.trim(),
    statement: draft.statement.trim(),
    falsification: draft.falsification.trim(),
    probability: percentToProbability(draft.probabilityPct),
    resolvesOn: draft.resolvesOn,
    resolutionCriterion: draft.resolutionCriterion.trim(),
  }
  const parsed = hypothesisInputSchema.safeParse(candidate)
  const errors: FieldErrors<HypothesisField> = parsed.success
    ? {}
    : collectErrors(parsed.error.issues, field => HYPOTHESIS_ERROR[field], HYPOTHESIS_FIELDS)
  // The API only accepts a date still to come; checked here once the client knows the day.
  if (today !== null && draft.resolvesOn && draft.resolvesOn < today) {
    errors.resolvesOn = HYPOTHESIS_ERROR.resolvesOn
  }
  if (parsed.success && Object.keys(errors).length === 0) return { ok: true, body: parsed.data }
  return { ok: false, errors }
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export type ResolutionField = keyof HypothesisResolutionInputDto

export type ResolutionDraft = { occurred: 'yes' | 'no' | ''; evidence: string }

export const emptyResolutionDraft = (): ResolutionDraft => ({ occurred: '', evidence: '' })

const RESOLUTION_ERROR: Record<ResolutionField, string> = {
  occurred: 'Indiquez si l’énoncé s’est réalisé.',
  evidence: 'Citez la preuve (3 à 1 000 caractères).',
}

export const buildResolutionBody = (
  draft: ResolutionDraft
): BodyResult<HypothesisResolutionInputDto, ResolutionField> => {
  const candidate = {
    occurred: draft.occurred === '' ? undefined : draft.occurred === 'yes',
    evidence: draft.evidence.trim(),
  }
  const parsed = hypothesisResolutionInputSchema.safeParse(candidate)
  if (parsed.success) return { ok: true, body: parsed.data }
  return {
    ok: false,
    errors: collectErrors(parsed.error.issues, field => RESOLUTION_ERROR[field], [
      'occurred',
      'evidence',
    ]),
  }
}

// ---------------------------------------------------------------------------
// New thesis
// ---------------------------------------------------------------------------

export type ThesisField = keyof ThesisInputDto

/** `key` identifies the row in the form only; it is never sent. */
export type CatalystDraft = { key: number; date: string; label: string }

export type ThesisDraft = {
  subject: string
  claim: string
  /** One item per line. */
  assumptions: string
  invalidation: string
  evidenceFor: string
  evidenceAgainst: string
  catalysts: CatalystDraft[]
  reviewBy: string
}

export const emptyThesisDraft = (): ThesisDraft => ({
  subject: '',
  claim: '',
  assumptions: '',
  invalidation: '',
  evidenceFor: '',
  evidenceAgainst: '',
  catalysts: [],
  reviewBy: '',
})

const THESIS_ERROR: Record<ThesisField, string> = {
  claim: 'La thèse compte de 10 à 1 000 caractères.',
  subject: 'Le sujet compte de 2 à 200 caractères.',
  assumptions: 'De 1 à 10 hypothèses, une par ligne (3 à 300 caractères chacune).',
  invalidation: 'De 1 à 10 conditions, une par ligne (3 à 300 caractères chacune).',
  catalysts: 'Chaque catalyseur a une date et un libellé (3 à 200 caractères), 10 au plus.',
  evidenceFor: '10 éléments au plus, un par ligne (3 à 500 caractères chacun).',
  evidenceAgainst: '10 éléments au plus, un par ligne (3 à 500 caractères chacun).',
  reviewBy: 'Choisissez une date de revue.',
}

const THESIS_FIELDS = Object.keys(THESIS_ERROR) as ThesisField[]

/** Blank lines are ignored: they separate items, they are not items. */
export const linesOf = (value: string) =>
  value
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)

export const buildThesisBody = (draft: ThesisDraft): BodyResult<ThesisInputDto, ThesisField> => {
  const candidate = {
    claim: draft.claim.trim(),
    subject: draft.subject.trim(),
    assumptions: linesOf(draft.assumptions),
    invalidation: linesOf(draft.invalidation),
    // A row left completely empty is not a catalyst.
    catalysts: draft.catalysts
      .map(catalyst => ({ date: catalyst.date, label: catalyst.label.trim() }))
      .filter(catalyst => catalyst.date !== '' || catalyst.label !== ''),
    evidenceFor: linesOf(draft.evidenceFor),
    evidenceAgainst: linesOf(draft.evidenceAgainst),
    reviewBy: draft.reviewBy,
  }
  const parsed = thesisInputSchema.safeParse(candidate)
  if (parsed.success) return { ok: true, body: parsed.data }
  return {
    ok: false,
    errors: collectErrors(parsed.error.issues, field => THESIS_ERROR[field], THESIS_FIELDS),
  }
}

// ---------------------------------------------------------------------------
// Mutation failures
// ---------------------------------------------------------------------------

/** Lab write failures, in the owner's words; never the internal API details. */
export const labMutationErrorMessage = (error: unknown) => {
  if (error instanceof ApiRequestError) {
    if (error.code === 'TOO_EARLY') {
      return 'Trop tôt : la date de résolution n’est pas encore arrivée.'
    }
    if (error.code === 'ALREADY_RESOLVED') return 'Cette hypothèse est déjà résolue.'
    if (error.code === 'DATE_NOT_IN_FUTURE') return 'La date de résolution doit être à venir.'
    if (error.status === 404) return 'Hypothèse introuvable. Actualisez la page.'
    if (error.status === 400) return 'Valeurs refusées. Vérifiez le formulaire.'
  }
  return toErrorMessage(error)
}
