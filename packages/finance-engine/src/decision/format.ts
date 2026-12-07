/** Deterministic French formatting for decision texts (no locale-dependent Intl output). */

export const round2 = (value: number) => Math.round(value * 100) / 100

const groupThousands = (integerText: string) => integerText.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

/** `1200.5` → `1 201 €` (whole euros, regular spaces). */
export const formatEur = (value: number) => {
  const rounded = Math.round(value)
  const sign = rounded < 0 ? '-' : ''
  return `${sign}${groupThousands(String(Math.abs(rounded)))} €`
}

/** `0.094` → `9,4 %`. */
export const formatPct = (ratio: number, digits = 1) =>
  `${(ratio * 100).toFixed(digits).replace('.', ',')} %`

export const addDays = (isoDate: string, days: number) => {
  const date = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export const monthsUntil = (fromIsoDate: string, toIsoDate: string) => {
  const from = new Date(`${fromIsoDate.slice(0, 10)}T00:00:00Z`)
  const to = new Date(`${toIsoDate.slice(0, 10)}T00:00:00Z`)
  return (to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24 * 30.4375)
}

export const daysBetween = (fromIsoDate: string, toIsoDate: string) => {
  const from = new Date(`${fromIsoDate.slice(0, 10)}T00:00:00Z`)
  const to = new Date(`${toIsoDate.slice(0, 10)}T00:00:00Z`)
  return Math.round((to.getTime() - from.getTime()) / 86_400_000)
}

export const WRAPPER_LABELS: Record<string, string> = {
  PEA: 'PEA',
  PEA_PME: 'PEA-PME',
  CTO: 'CTO',
  CRYPTO: 'Crypto',
  LIVRET_A: 'Livret A',
  LDDS: 'LDDS',
  LEP: 'LEP',
  ASSURANCE_VIE: 'Assurance-vie',
  PER: 'PER',
  CURRENT: 'Compte courant',
  SAVINGS_OTHER: 'Épargne',
  OTHER: 'Autre',
}

export const ASSET_CLASS_LABELS: Record<string, string> = {
  equity: 'actions',
  bond: 'obligations',
  money_market: 'monétaire',
  euro_fund: 'fonds euros',
  cash: 'liquidités',
  crypto: 'crypto',
  stablecoin: 'stablecoins',
  real_estate: 'immobilier',
  other: 'autres',
  unclassified: 'non classé',
}
