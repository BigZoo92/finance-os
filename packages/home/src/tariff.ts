import type { OffPeakWindow, TariffInput, TariffVersion } from './contracts'
import { daysInMonth, type IsoDay, monthOf } from './time'

/**
 * Cost estimation, separate from measurement. Integer arithmetic only:
 * intermediate amounts are nano-euros (Wh × µ€/kWh), rounded once to
 * micro-euros at the end of an aggregation. A result is always an estimate.
 */

export type Nano = number

const assertSafe = (value: number) => {
  if (!Number.isSafeInteger(value)) throw new RangeError('amount exceeds the safe integer range')
  return value
}

/** Half-up division for non-negative integers. */
const divRound = (numerator: number, denominator: number) =>
  numerator >= 0
    ? Math.floor((numerator + Math.floor(denominator / 2)) / denominator)
    : -Math.floor((-numerator + Math.floor(denominator / 2)) / denominator)

export const nanoToMicro = (nano: Nano) => divRound(nano, 1000)

/** Active version for a day: the latest `effectiveFrom` not after the day. */
export const tariffForDay = <T extends Pick<TariffVersion, 'effectiveFrom'>>(
  versions: readonly T[],
  day: IsoDay
): T | null => {
  let best: T | null = null
  for (const version of versions) {
    if (
      version.effectiveFrom <= day &&
      (best === null || version.effectiveFrom > best.effectiveFrom)
    ) {
      best = version
    }
  }
  return best
}

/** Adds `effectiveTo` from the next version's start (versions sorted by start). */
export const withEffectiveTo = <T extends Pick<TariffVersion, 'effectiveFrom'>>(
  versions: readonly T[]
) => {
  const sorted = [...versions].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1))
  return sorted.map((version, index) => ({
    ...version,
    effectiveTo: sorted[index + 1]?.effectiveFrom ?? null,
  }))
}

const toMinute = (clock: string) => {
  const [h, m] = clock.split(':').map(Number) as [number, number]
  return h * 60 + m
}

/** True when a local minute-of-day falls inside an off-peak window (windows may wrap midnight). */
export const isOffPeakMinute = (minute: number, windows: readonly OffPeakWindow[]) =>
  windows.some(window => {
    const start = toMinute(window.start)
    const end = toMinute(window.end)
    if (start === end) return true
    return start < end ? minute >= start && minute < end : minute >= start || minute < end
  })

export type DayCostInput = {
  readonly day: IsoDay
  readonly energyWh: number
  /** Off-peak share measured from a complete load curve, as a fraction num/den; null when unknown. */
  readonly offPeakShare: { readonly num: number; readonly den: number } | null
}

export type DayCost = {
  readonly totalNano: Nano
  readonly energyNano: Nano
  readonly subscriptionNano: Nano
  readonly taxesNano: Nano
  readonly splitAssumed: boolean
}

type PricedTariff = Pick<
  TariffInput,
  | 'option'
  | 'subscriptionMicroEurPerMonth'
  | 'basePriceMicroEurPerKwh'
  | 'peakPriceMicroEurPerKwh'
  | 'offPeakPriceMicroEurPerKwh'
  | 'fallbackOffPeakShareBp'
  | 'taxes'
>

/** Estimated cost of one day under one tariff version. */
export const estimateDayCost = (input: DayCostInput, tariff: PricedTariff): DayCost => {
  const monthDays = daysInMonth(monthOf(input.day))
  let energyNano = 0
  let splitAssumed = false

  if (tariff.option === 'base') {
    energyNano = assertSafe(input.energyWh * (tariff.basePriceMicroEurPerKwh ?? 0))
  } else {
    let offPeakWh: number
    if (input.offPeakShare && input.offPeakShare.den > 0) {
      offPeakWh = divRound(input.energyWh * input.offPeakShare.num, input.offPeakShare.den)
    } else {
      splitAssumed = true
      offPeakWh = divRound(input.energyWh * tariff.fallbackOffPeakShareBp, 10_000)
    }
    const peakWh = input.energyWh - offPeakWh
    energyNano = assertSafe(
      peakWh * (tariff.peakPriceMicroEurPerKwh ?? 0) +
        offPeakWh * (tariff.offPeakPriceMicroEurPerKwh ?? 0)
    )
  }

  const subscriptionNano = divRound(tariff.subscriptionMicroEurPerMonth * 1000, monthDays)
  let fixedTaxesNano = 0
  let percentBp = 0
  for (const tax of tariff.taxes) {
    if (tax.kind === 'per_kwh') fixedTaxesNano += input.energyWh * tax.value
    else if (tax.kind === 'per_month') fixedTaxesNano += divRound(tax.value * 1000, monthDays)
    else percentBp += tax.value
  }
  const subtotal = energyNano + subscriptionNano + fixedTaxesNano
  const percentNano = divRound(assertSafe(subtotal * percentBp), 10_000)
  const taxesNano = fixedTaxesNano + percentNano
  return {
    totalNano: assertSafe(subtotal + percentNano),
    energyNano,
    subscriptionNano,
    taxesNano,
    splitAssumed,
  }
}

const DECIMAL = /^(\d{1,9})(?:[.,](\d{1,6}))?$/

/** "0,2016" € → 201600 µ€, exact, no floating point. Null for anything else. */
export const parseEurosToMicro = (value: string): number | null => {
  const match = DECIMAL.exec(value.trim())
  if (!match) return null
  return Number(match[1]) * 1_000_000 + Number((match[2] ?? '').padEnd(6, '0'))
}

/** 201600 µ€ → "0,2016" (trailing zeros trimmed to at least `minDecimals`). */
export const formatMicroEuros = (micro: number, minDecimals = 2) => {
  const sign = micro < 0 ? '-' : ''
  const abs = Math.abs(micro)
  const units = Math.floor(abs / 1_000_000)
  let fraction = String(abs % 1_000_000).padStart(6, '0')
  while (fraction.length > minDecimals && fraction.endsWith('0')) fraction = fraction.slice(0, -1)
  return `${sign}${units}${fraction.length > 0 ? `,${fraction}` : ''}`
}
