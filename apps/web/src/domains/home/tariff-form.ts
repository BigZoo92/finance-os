import { parseEurosToMicro } from '@finance-os/home'
import { type TariffInput, type TaxLine, tariffInputSchema } from '@finance-os/home/contracts'

/**
 * Owner tariff form state and its exact conversion to the API contract:
 * euros typed as decimal strings become integer micro-euros by string
 * parsing, never through floating point.
 */

export type TaxDraft = { label: string; kind: TaxLine['kind']; value: string }

export type TariffDraft = {
  label: string
  effectiveFrom: string
  option: 'base' | 'hphc'
  subscribedPowerKva: string
  subscriptionEurPerMonth: string
  basePriceEurPerKwh: string
  peakPriceEurPerKwh: string
  offPeakPriceEurPerKwh: string
  offPeakStart: string
  offPeakEnd: string
  fallbackOffPeakSharePct: string
  taxes: TaxDraft[]
}

export const emptyTariffDraft = (today: string): TariffDraft => ({
  label: '',
  effectiveFrom: today,
  option: 'base',
  subscribedPowerKva: '6',
  subscriptionEurPerMonth: '',
  basePriceEurPerKwh: '',
  peakPriceEurPerKwh: '',
  offPeakPriceEurPerKwh: '',
  offPeakStart: '22:00',
  offPeakEnd: '06:00',
  fallbackOffPeakSharePct: '35',
  taxes: [],
})

export type DraftResult =
  | { ok: true; value: TariffInput }
  | { ok: false; errors: Record<string, string> }

const INTEGER = /^\d{1,5}$/
const PERCENT = /^(\d{1,3})(?:[.,](\d{1,2}))?$/

/** "20" or "5,5" % → basis points, exact. */
const percentToBp = (value: string): number | null => {
  const match = PERCENT.exec(value.trim())
  if (!match) return null
  const bp = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return bp <= 10_000 ? bp : null
}

export const buildTariffInput = (draft: TariffDraft): DraftResult => {
  const errors: Record<string, string> = {}
  const price = (field: keyof TariffDraft, value: string, required: boolean) => {
    if (!required) return null
    const micro = parseEurosToMicro(value)
    if (micro === null) errors[field] = 'Montant invalide'
    return micro
  }

  const kva = INTEGER.test(draft.subscribedPowerKva.trim())
    ? Number(draft.subscribedPowerKva.trim())
    : null
  if (kva === null) errors.subscribedPowerKva = 'Puissance invalide'
  const subscription = price('subscriptionEurPerMonth', draft.subscriptionEurPerMonth, true)
  const base = price('basePriceEurPerKwh', draft.basePriceEurPerKwh, draft.option === 'base')
  const peak = price('peakPriceEurPerKwh', draft.peakPriceEurPerKwh, draft.option === 'hphc')
  const offPeak = price(
    'offPeakPriceEurPerKwh',
    draft.offPeakPriceEurPerKwh,
    draft.option === 'hphc'
  )
  const shareBp = draft.option === 'hphc' ? percentToBp(draft.fallbackOffPeakSharePct) : 0
  if (shareBp === null) errors.fallbackOffPeakSharePct = 'Pourcentage invalide'

  const taxes: TaxLine[] = []
  draft.taxes.forEach((tax, index) => {
    const value = tax.kind === 'percent' ? percentToBp(tax.value) : parseEurosToMicro(tax.value)
    if (value === null || tax.label.trim().length === 0) {
      errors[`taxes.${index}`] = 'Ligne invalide'
      return
    }
    taxes.push({ label: tax.label.trim(), kind: tax.kind, value })
  })

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const candidate = {
    label: draft.label.trim(),
    effectiveFrom: draft.effectiveFrom,
    option: draft.option,
    subscribedPowerKva: kva,
    subscriptionMicroEurPerMonth: subscription,
    basePriceMicroEurPerKwh: base,
    peakPriceMicroEurPerKwh: peak,
    offPeakPriceMicroEurPerKwh: offPeak,
    offPeakWindows:
      draft.option === 'hphc' ? [{ start: draft.offPeakStart, end: draft.offPeakEnd }] : [],
    fallbackOffPeakShareBp: shareBp ?? 0,
    taxes,
  }
  const parsed = tariffInputSchema.safeParse(candidate)
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      errors[issue.path.join('.') || 'form'] = 'Valeur invalide'
    return { ok: false, errors }
  }
  return { ok: true, value: parsed.data }
}
