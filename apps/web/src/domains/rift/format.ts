/** French formatting and labels for RIFT//OS. No middle dot, em dash or semicolon. */
import type { Role } from '@finance-os/rift/static'
import type { Provenance } from '@/domains/shared/provenance'

const percent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 0 })
const integer = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const decimal = new Intl.NumberFormat('fr-FR', {
  maximumFractionDigits: 1,
  minimumFractionDigits: 1,
})
const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const dayTime = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
})

/** `null`, `undefined` and non-finite values render as unavailable, never as 0. */
export const UNAVAILABLE = 'n/d'

const ok = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value)

export const fmtPct = (value: number | null | undefined) =>
  ok(value) ? percent.format(value) : UNAVAILABLE
export const fmtInt = (value: number | null | undefined) =>
  ok(value) ? integer.format(value) : UNAVAILABLE
export const fmtDec = (value: number | null | undefined) =>
  ok(value) ? decimal.format(value) : UNAVAILABLE
export const fmtSigned = (value: number | null | undefined) =>
  ok(value)
    ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${integer.format(Math.abs(value))}`
    : UNAVAILABLE
export const fmtPoints = (value: number | null | undefined) =>
  ok(value)
    ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${integer.format(Math.abs(value * 100))} pts`
    : UNAVAILABLE
export const fmtDay = (iso: string | null | undefined) =>
  iso ? day.format(new Date(iso)) : UNAVAILABLE
export const fmtDayTime = (iso: string | null | undefined) =>
  iso ? `${dayTime.format(new Date(iso))} UTC` : UNAVAILABLE
export const fmtMinutes = (minutes: number | null | undefined) => {
  if (!ok(minutes)) return UNAVAILABLE
  const whole = Math.floor(minutes)
  return `${whole} min ${String(Math.round((minutes - whole) * 60)).padStart(2, '0')}`
}
export const fmtInterval = (interval: { low: number; high: number } | null | undefined) =>
  interval && ok(interval.low) && ok(interval.high)
    ? `${fmtPct(interval.low)} à ${fmtPct(interval.high)}`
    : UNAVAILABLE

export const ROLE_FR: Record<Role, string> = {
  TOP: 'Top',
  JUNGLE: 'Jungle',
  MIDDLE: 'Mid',
  BOTTOM: 'ADC',
  UTILITY: 'Support',
}
export const roleLabel = (role: string | null | undefined) =>
  role && role in ROLE_FR ? ROLE_FR[role as Role] : 'Rôle inconnu'

export const CONFIDENCE_FR = {
  low: 'confiance faible',
  medium: 'confiance moyenne',
  high: 'confiance forte',
} as const

export const CLAIM_KIND_FR = {
  observed: 'Observé',
  computed: 'Calculé',
  estimate: 'Estimation',
  hypothesis: 'Hypothèse',
} as const

/** API provenance to the shared provenance badge vocabulary (contract §3). */
export const toBadgeProvenance = (provenance: 'published' | 'showcase' | 'private'): Provenance =>
  provenance === 'published' ? 'public' : provenance

export const TIER_FR: Record<string, string> = {
  IRON: 'Fer',
  BRONZE: 'Bronze',
  SILVER: 'Argent',
  GOLD: 'Or',
  PLATINUM: 'Platine',
  EMERALD: 'Émeraude',
  DIAMOND: 'Diamant',
  MASTER: 'Maître',
  GRANDMASTER: 'Grand maître',
  CHALLENGER: 'Challenger',
}
export const tierLabel = (tier: string | null | undefined) =>
  tier ? (TIER_FR[tier] ?? tier) : UNAVAILABLE
