import {
  type OwnerResponseInputDto,
  ownerResponseInputSchema,
} from '@finance-os/api-contract/intelligence'

/*
 * The owner's answer to one recommendation: what was done, differently or not at all. The form
 * keeps raw field strings; the body is validated by the shared contract schema before it is sent.
 */

export type OwnerResponseKind = OwnerResponseInputDto['response']
export type NotFollowedReason = NonNullable<OwnerResponseInputDto['reasonCode']>

export type OwnerResponseDraft = {
  response: OwnerResponseKind
  /** `YYYY-MM-DD` from a date field, empty when not given. */
  executedOn: string
  quantity: string
  unitPriceEur: string
  amountEur: string
  reasonCode: NotFollowedReason | ''
  note: string
}

export const OWNER_RESPONSE_LABEL: Record<OwnerResponseKind, string> = {
  executed: 'Fait',
  modified: 'Modifié',
  not_followed: 'Pas suivi',
  acknowledged: 'Vu',
}

export const NOT_FOLLOWED_REASON_LABEL: Record<NotFollowedReason, string> = {
  disagree: 'Désaccord',
  liquidity: 'Liquidités',
  forgot: 'Oubli',
  other: 'Autre',
}

export const NOTE_MAX_LENGTH = 480

export const emptyOwnerResponseDraft = (response: OwnerResponseKind): OwnerResponseDraft => ({
  response,
  executedOn: '',
  quantity: '',
  unitPriceEur: '',
  amountEur: '',
  reasonCode: '',
  note: '',
})

export const isExecutionResponse = (response: OwnerResponseKind) =>
  response === 'executed' || response === 'modified'

/**
 * `1 234,5` and `1234.5` are the same number; an empty field is `undefined` and an unreadable
 * entry stays NaN, so it fails the contract validation.
 */
export const parseDecimalInput = (value: string) => {
  const normalized = value.replace(/[\s  ]/g, '').replace(',', '.')
  return normalized.length === 0 ? undefined : Number(normalized)
}

const FIELD_ERROR: Record<string, string> = {
  executedAt: 'La date d’exécution est invalide.',
  quantity: 'La quantité doit être un nombre positif.',
  unitPriceEur: 'Le prix unitaire doit être un nombre positif.',
  amountEur: 'Le montant doit être un nombre positif.',
  note: `La note est limitée à ${NOTE_MAX_LENGTH} caractères.`,
}

export type OwnerResponseBodyResult =
  | { ok: true; body: OwnerResponseInputDto }
  | { ok: false; message: string }

/**
 * Builds the request body. Execution details only accompany `executed`/`modified`, and the
 * quantity, unit price and amount only an action that moves money. Empty fields are omitted.
 */
export const buildOwnerResponseBody = (
  draft: OwnerResponseDraft,
  { tradeFields }: { tradeFields: boolean }
): OwnerResponseBodyResult => {
  const candidate: Record<string, unknown> = { response: draft.response }

  if (isExecutionResponse(draft.response)) {
    // A calendar date: noon UTC keeps the same day in every European time zone.
    if (draft.executedOn) candidate.executedAt = `${draft.executedOn}T12:00:00.000Z`
    if (tradeFields) {
      for (const field of ['quantity', 'unitPriceEur', 'amountEur'] as const) {
        const value = parseDecimalInput(draft[field])
        if (value !== undefined) candidate[field] = value
      }
    }
  }
  if (draft.response === 'not_followed' && draft.reasonCode) {
    candidate.reasonCode = draft.reasonCode
  }
  const note = draft.note.trim()
  if (note.length > 0) candidate.note = note

  const parsed = ownerResponseInputSchema.safeParse(candidate)
  if (parsed.success) return { ok: true, body: parsed.data }

  const field = parsed.error.issues[0]?.path[0]
  return {
    ok: false,
    message: (typeof field === 'string' ? FIELD_ERROR[field] : undefined) ?? 'Réponse invalide.',
  }
}
