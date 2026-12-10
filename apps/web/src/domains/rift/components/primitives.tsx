import type { CoachQuestionId } from '@finance-os/rift/analytics'
import { css, cx } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button } from '@finance-os/ui/components'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { ProvenanceBadge } from '@/domains/shared/provenance'
import { CLAIM_KIND_FR, fmtDay, fmtInt, fmtInterval, fmtPct, toBadgeProvenance } from '../format'

export type SourceDescriptor = {
  kind: 'synthetic' | 'riot'
  label: string
  from: string | null
  to: string | null
  games: number
  populationGames: number
  populationLabel: string
}

export const eyebrow = css({ textStyle: 'eyebrow', color: 'muted.foreground' })
export const srOnly = css({ srOnly: true })
/** Page title, the same scale as the other BigZoo-OS domain frames (CHESS LAB). */
export const pageTitle = css({
  fontSize: { base: '3xl', md: '5xl' },
  fontWeight: 'medium',
  letterSpacing: '-0.02em',
  lineHeight: '1',
  textWrap: 'balance',
})
export const mono = css({ fontFamily: 'mono', fontVariantNumeric: 'tabular-nums' })

/**
 * Provenance badge, sample size and period: once per page, under the title. The source label
 * and the reference population stay one hover away (title), the badge carries the provenance.
 */
export function SourceLine({
  provenance,
  source,
}: {
  provenance: 'published' | 'showcase' | 'private'
  source: SourceDescriptor
}) {
  return (
    <styled.div
      display="flex"
      flexWrap="wrap"
      alignItems="center"
      gap="3"
      data-slot="rift-source"
      title={`${source.label}. Référence : ${source.populationLabel} (${fmtInt(source.populationGames)} lignes)`}
    >
      <ProvenanceBadge provenance={toBadgeProvenance(provenance)} />
      <styled.span textStyle="xs" color="muted.foreground" className={mono}>
        {fmtInt(source.games)} parties, {fmtDay(source.from)} au {fmtDay(source.to)}
      </styled.span>
    </styled.div>
  )
}

export function Section({
  id,
  title,
  actions,
  children,
}: {
  id?: string
  title: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  const headingId = id ? `${id}-title` : undefined
  return (
    <styled.section
      id={id}
      aria-labelledby={headingId}
      borderTopWidth="1px"
      borderColor="border"
      pt="5"
      display="grid"
      gap="4"
      alignContent="start"
    >
      <styled.header
        display="flex"
        flexWrap="wrap"
        alignItems="baseline"
        justifyContent="space-between"
        gap="3"
      >
        <styled.h2 id={headingId} textStyle="lg" fontWeight="semibold" letterSpacing="tight">
          {title}
        </styled.h2>
        {actions}
      </styled.header>
      {children}
    </styled.section>
  )
}

export function Stat({
  label,
  value,
  detail,
}: {
  label: ReactNode
  value: ReactNode
  detail?: ReactNode
}) {
  return (
    <styled.div display="grid" gap="1" minW="0">
      <span className={eyebrow}>{label}</span>
      <styled.span textStyle="2xl" fontWeight="semibold" className={mono} lineHeight="tight">
        {value}
      </styled.span>
      {detail ? (
        <styled.span textStyle="xs" color="muted.foreground">
          {detail}
        </styled.span>
      ) : null}
    </styled.div>
  )
}

export function StatRow({ children }: { children: ReactNode }) {
  return (
    <styled.div
      display="grid"
      gap="5"
      gridTemplateColumns={{ base: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' }}
    >
      {children}
    </styled.div>
  )
}

/** n and sample status in small type. Never hides a small sample, never shouts it either. */
export function SampleNote({ n, status }: { n: number; status?: 'ok' | 'insufficient-sample' }) {
  return (
    <styled.span
      display="inline-flex"
      alignItems="center"
      gap="2"
      textStyle="xs"
      color="muted.foreground"
      data-sample={status ?? 'ok'}
    >
      <span className={mono}>n = {fmtInt(n)}</span>
      {status === 'insufficient-sample' ? <span>échantillon insuffisant</span> : null}
    </styled.span>
  )
}

/**
 * A rate or a delta read off fewer games than this is noise: the view shows
 * « échantillon insuffisant » in small type instead of a big number (owner rule, 100 real games).
 */
export const MIN_SAMPLE = 10
export const enoughSample = (n: number | null | undefined) =>
  typeof n === 'number' && n >= MIN_SAMPLE

/** The value when its sample holds, otherwise « échantillon insuffisant » in small muted type. */
export function Guarded({ n, children }: { n: number | null | undefined; children: ReactNode }) {
  if (enoughSample(n)) return <>{children}</>
  return (
    <styled.span textStyle="xs" color="muted.foreground" data-sample="insufficient-sample">
      échantillon insuffisant
    </styled.span>
  )
}

/**
 * Interval bar on a 0..1 scale: the range is the 95 % interval, the dot the estimate,
 * the tick the reference (50 % by default). Text alternative carries the same values.
 */
export function IntervalBar({
  value,
  low,
  high,
  reference = 0.5,
  label,
}: {
  value: number | null
  low: number
  high: number
  reference?: number | null
  label: string
}) {
  const clamp = (input: number) => Math.min(100, Math.max(0, input * 100))
  const text = `${label} : ${fmtPct(value)}, intervalle ${fmtInterval({ low, high })}`
  return (
    <styled.div position="relative" h="4" minW="24" role="img" aria-label={text} title={text}>
      <styled.div position="absolute" insetX="0" top="50%" h="1px" bg="border" />
      {reference !== null ? (
        <styled.div
          position="absolute"
          top="0.5"
          bottom="0.5"
          w="1px"
          bg="muted.foreground/50"
          style={{ left: `${clamp(reference)}%` }}
        />
      ) : null}
      <styled.div
        position="absolute"
        top="calc(50% - 2px)"
        h="1"
        rounded="full"
        bg="domain.accent/45"
        style={{ left: `${clamp(low)}%`, width: `${Math.max(0.5, clamp(high) - clamp(low))}%` }}
      />
      {value !== null ? (
        <styled.div
          position="absolute"
          top="calc(50% - 4px)"
          boxSize="2"
          rounded="full"
          bg="domain.accent"
          borderWidth="1px"
          borderColor="surface.1"
          style={{ left: `calc(${clamp(value)}% - 4px)` }}
        />
      ) : null}
    </styled.div>
  )
}

export type ClaimView = {
  text: string
  kind: keyof typeof CLAIM_KIND_FR
  n: number
  interval?: { low: number; high: number }
  evidenceIds: string[]
}

const claimKind = css({
  fontFamily: 'mono',
  textStyle: 'xs',
  textTransform: 'uppercase',
  letterSpacing: 'wide',
  color: 'muted.foreground',
  borderWidth: '1px',
  borderColor: 'border',
  rounded: 'control',
  px: '1.5',
  alignSelf: 'start',
  whiteSpace: 'nowrap',
})

/** Claims with their kind, n, interval and evidence: observed, computed, estimate and hypothesis stay distinct. */
export function ClaimList({ claims }: { claims: readonly ClaimView[] }) {
  return (
    <styled.ul display="grid" gap="3">
      {claims.map(claim => (
        <styled.li
          key={claim.text}
          display="grid"
          gridTemplateColumns="auto 1fr"
          gap="3"
          alignItems="start"
        >
          <span className={claimKind} data-kind={claim.kind}>
            {CLAIM_KIND_FR[claim.kind]}
          </span>
          <styled.div display="grid" gap="1">
            <styled.p textStyle="sm" fontStyle={claim.kind === 'hypothesis' ? 'italic' : 'normal'}>
              {claim.text}
            </styled.p>
            <styled.div display="flex" flexWrap="wrap" gap="3" alignItems="center">
              <SampleNote n={claim.n} />
              {claim.interval ? (
                <styled.span textStyle="xs" color="muted.foreground" className={mono}>
                  IC 95 % {fmtInterval(claim.interval)}
                </styled.span>
              ) : null}
              {claim.evidenceIds[0] && /^[A-Z0-9]+_\d+$/.test(claim.evidenceIds[0]) ? (
                <Link
                  to="/rift/parties/$matchId"
                  params={{
                    matchId:
                      claim.evidenceIds[claim.evidenceIds.length - 1] ?? claim.evidenceIds[0],
                  }}
                  className={linkStyle}
                >
                  Preuve : {claim.evidenceIds.length} partie
                  {claim.evidenceIds.length > 1 ? 's' : ''}
                </Link>
              ) : null}
            </styled.div>
          </styled.div>
        </styled.li>
      ))}
    </styled.ul>
  )
}

export const linkStyle = css({
  textStyle: 'xs',
  color: 'domain.accent',
  textDecoration: 'underline',
  textUnderlineOffset: '2px',
  textDecorationColor: 'domain.accent/40',
  minH: '6',
  display: 'inline-flex',
  alignItems: 'center',
  _hover: { textDecorationColor: 'domain.accent' },
  _focusVisible: { outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '2px' },
})
/** The same link with a 44px touch target (rows, lists). */
export const targetLink = css({
  textStyle: 'xs',
  color: 'domain.accent',
  textDecoration: 'underline',
  textUnderlineOffset: '2px',
  textDecorationColor: 'domain.accent/40',
  minH: '11',
  display: 'inline-flex',
  alignItems: 'center',
  _hover: { textDecorationColor: 'domain.accent' },
  _focusVisible: { outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '2px' },
})

/** The continuity loop: matches, replay, comparison, coach, quest. */
export function ContinuityLinks({
  matches,
  replay,
  comparison,
  coach,
  quest,
}: {
  matches: readonly string[]
  replay: string | null
  comparison: string | null
  coach: CoachQuestionId
  quest: string | null
}) {
  return (
    <styled.nav aria-label="Explorer cette découverte" display="flex" flexWrap="wrap" gap="3">
      {matches.length > 0 ? (
        <Link to="/rift/parties" className={linkStyle}>
          Parties ({matches.length})
        </Link>
      ) : null}
      {replay ? (
        <Link to="/rift/parties/$matchId" params={{ matchId: replay }} className={linkStyle}>
          Replay
        </Link>
      ) : null}
      {comparison ? (
        <Link to="/rift/multivers" search={{ match: comparison, minute: 10 }} className={linkStyle}>
          Comparer aux jumeaux
        </Link>
      ) : null}
      <Link to="/rift/decouvertes" search={{ question: coach }} className={linkStyle}>
        Demander au coach
      </Link>
      <Link to="/rift/progression" search={quest ? { metric: quest } : {}} className={linkStyle}>
        {quest ? 'Quête liée' : 'Quêtes'}
      </Link>
    </styled.nav>
  )
}

/** Pending, error with retry, then content. Each panel fails on its own. */
export function QueryView<T>({
  query,
  label,
  children,
}: {
  query: UseQueryResult<T>
  label: string
  children: (data: T) => ReactNode
}) {
  if (query.data !== undefined) return <>{children(query.data)}</>
  if (query.isError)
    return <UnavailableState label={`${label} indisponible`} onRetry={() => void query.refetch()} />
  return (
    <styled.div role="status" aria-live="polite" display="grid" gap="2">
      <span className={eyebrow}>Chargement</span>
      <styled.div
        h="24"
        rounded="surface"
        bg="surface.1"
        borderWidth="1px"
        borderColor="border/60"
      />
    </styled.div>
  )
}

export const table = css({
  w: 'full',
  borderCollapse: 'collapse',
  textStyle: 'sm',
  '& th': {
    textAlign: 'left',
    fontWeight: 'normal',
    color: 'muted.foreground',
    textStyle: 'microLabel',
    py: '2',
    px: '2',
    borderBottomWidth: '1px',
    borderColor: 'border',
    whiteSpace: 'nowrap',
  },
  '& td': {
    py: '2',
    px: '2',
    borderBottomWidth: '1px',
    borderColor: 'border/50',
    verticalAlign: 'middle',
  },
  '& td[data-num]': {
    fontFamily: 'mono',
    fontVariantNumeric: 'tabular-nums',
    textAlign: 'right',
    whiteSpace: 'nowrap',
  },
  '& th[data-num]': { textAlign: 'right' },
})

export const tableWrap = css({ overflowX: 'auto', maxW: 'full' })

export function ResultMark({ win }: { win: boolean }) {
  return (
    <styled.span
      display="inline-flex"
      alignItems="center"
      gap="1.5"
      textStyle="xs"
      fontWeight="medium"
      color={win ? 'positive' : 'negative'}
    >
      <styled.span
        aria-hidden="true"
        boxSize="2.5"
        rounded="full"
        bg={win ? 'positive' : 'negative'}
      />
      {win ? 'Victoire' : 'Défaite'}
    </styled.span>
  )
}

export function Disclaimer({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <styled.p textStyle="xs" color="muted.foreground" maxW="prose" className={cx(className)}>
      {children}
    </styled.p>
  )
}

/** Method, formula and limits: one click away (drill-down), never a paragraph on the page. */
export function Method({ children, label = 'Méthode' }: { children: ReactNode; label?: string }) {
  return (
    <styled.details textStyle="xs" color="muted.foreground" maxW="prose">
      <styled.summary
        cursor="pointer"
        minH="11"
        display="inline-flex"
        alignItems="center"
        _hover={{ color: 'foreground' }}
        _focusVisible={{ outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '2px' }}
      >
        {label}
      </styled.summary>
      <styled.div display="grid" gap="1" pb="2">
        {children}
      </styled.div>
    </styled.details>
  )
}

export function ToggleButton({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={pressed ? 'accent' : 'outline'}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
