/**
 * BigZoo-OS hub (`/`): the daily entry to the four universes, laid out as an atlas. Each
 * territory carries its own `data-domain`, so its glyph and wash take that domain's accent.
 * No loader: the session comes from the root loader. The owner sees cheap existing signals
 * only (Finance: the Powens status read); visitors see each domain's scope.
 */
import { cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { documentTitle } from '@/components/brand/brand'
import { BrandMark } from '@/components/brand/brand-mark'
import { DOMAIN_LIST, type DomainDefinition } from '@/domains/registry'
import { DomainGlyph } from '@/domains/shared/domain-glyph'
import { domainScopeLabel } from '@/domains/shared/domain-scope'
import { buildFinanceHubSignal, type HubSignal } from '@/domains/shared/hub-signals'
import { useAuthViewState } from '@/domains/shared/use-shell-state'
import type { AuthViewState } from '@/features/auth-view-state'
import { powensStatusQueryOptionsWithMode } from '@/features/powens/query-options'

export const Route = createFileRoute('/_app/')({
  head: () => ({ meta: [{ title: documentTitle() }] }),
  component: HubPage,
})

const territory = cva({
  base: {
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    gridTemplateAreas: '"glyph head" "glyph body"',
    columnGap: '4',
    rowGap: '1',
    alignContent: 'start',
    isolation: 'isolate',
    bg: 'card',
    px: '4',
    py: '4',
    outlineStyle: 'none',
    // Territory wash: the domain's muted accent rises from the far corner, stronger on hover.
    _before: {
      content: '""',
      position: 'absolute',
      inset: '0',
      zIndex: '-1',
      bgImage:
        'radial-gradient(110% 95% at 100% 0%, color-mix(in srgb, {colors.domain.accentMuted} 85%, transparent), transparent 62%)',
      opacity: '0.55',
      pointerEvents: 'none',
      transitionProperty: 'opacity',
      transitionDuration: 'normal',
      transitionTimingFunction: 'outQuart',
    },
    _hover: { _before: { opacity: '1' } },
    _focusVisible: { boxShadow: 'inset 0 0 0 2px {colors.ring}', _before: { opacity: '1' } },
    '&:hover [data-open-cue], &:focus-visible [data-open-cue]': { scale: '1 1' },
    md: {
      minH: '56',
      gridTemplateColumns: 'minmax(0, 1fr) auto',
      gridTemplateRows: 'auto 1fr auto',
      gridTemplateAreas: '"meta meta" "body glyph" "foot glyph"',
      columnGap: '6',
      rowGap: '5',
      p: '6',
    },
  },
})

const scopeChip = cva({
  base: {
    textStyle: 'microLabel',
    rounded: 'tile',
    borderWidth: '1px',
    borderColor: 'foreground/16',
    color: 'muted.foreground',
    px: '1.5',
    py: '0.5',
    whiteSpace: 'nowrap',
  },
})

const signalText = cva({
  base: { textStyle: 'xs', fontFamily: 'mono' },
  variants: {
    tone: {
      neutral: { color: 'muted.foreground' },
      warning: { color: 'warning' },
    },
  },
})

function HubPage() {
  const authViewState = useAuthViewState()
  const isOwner = authViewState === 'admin'
  // Owner only, and the same read (and cache entry) as the Finance integrations surfaces.
  const powensStatus = useQuery({
    ...powensStatusQueryOptionsWithMode({ mode: 'admin' }),
    enabled: isOwner,
  })
  const signals: Partial<Record<DomainDefinition['id'], HubSignal | null>> = isOwner
    ? { finance: buildFinanceHubSignal(powensStatus.data) }
    : {}

  return (
    <styled.div display="grid" gap="6" lg={{ gap: '8' }}>
      <styled.header
        display="flex"
        flexWrap="wrap"
        alignItems="flex-end"
        justifyContent="space-between"
        gap="4"
      >
        <styled.h1
          textStyle="2xl"
          fontWeight="semibold"
          letterSpacing="-0.025em"
          textWrap="balance"
          md={{ textStyle: '3xl', letterSpacing: '-0.03em' }}
        >
          Quatre univers
        </styled.h1>
        <SessionStatus authViewState={authViewState} />
      </styled.header>

      <styled.section aria-label="Univers" position="relative">
        <styled.ul
          display="grid"
          gap="1px"
          overflow="hidden"
          rounded="frame"
          borderWidth="1px"
          borderColor="border"
          bg="border"
          shadow="surface"
          md={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
        >
          {DOMAIN_LIST.map((domain, index) => (
            <styled.li key={domain.id} data-domain={domain.id} display="grid">
              <Territory
                domain={domain}
                index={index}
                scope={domainScopeLabel(domain, authViewState)}
                isOwner={isOwner}
                signal={signals[domain.id] ?? null}
              />
            </styled.li>
          ))}
        </styled.ul>
        {/* Atlas center: the four territories meet at the mark. */}
        <styled.span
          aria-hidden="true"
          display="none"
          md={{
            display: 'grid',
            position: 'absolute',
            left: '50%',
            top: '50%',
            translate: '-50% -50%',
            placeItems: 'center',
            rounded: 'dropdown',
            bg: 'background',
            shadow: 'raised',
          }}
        >
          <BrandMark size="lg" />
        </styled.span>
      </styled.section>

      {/* The scope legend helps a visitor only: the owner sees every domain private. */}
      {isOwner ? null : (
        <styled.p textStyle="xs" color="muted.foreground">
          Démo : données fictives. Public : données publiées par le propriétaire.
        </styled.p>
      )}
    </styled.div>
  )
}

function Territory({
  domain,
  index,
  scope,
  isOwner,
  signal,
}: {
  domain: DomainDefinition
  index: number
  scope: string
  isOwner: boolean
  signal: HubSignal | null
}) {
  return (
    <Link
      to={domain.basePath}
      className={territory()}
      aria-label={[domain.label, domain.description, scope, signal?.label]
        .filter(Boolean)
        .join('. ')}
    >
      <styled.span
        gridArea="head"
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        gap="3"
        md={{ gridArea: 'meta' }}
      >
        <styled.span textStyle="microLabel" color="muted.foreground">
          {String(index + 1).padStart(2, '0')}
          <styled.span display="none" md={{ display: 'inline' }}>
            {' '}
            {domain.basePath}
          </styled.span>
        </styled.span>
        {/* Privé on all four territories would say nothing: the owner sees no chip. */}
        {isOwner ? null : <span className={scopeChip()}>{scope}</span>}
      </styled.span>

      <styled.span gridArea="glyph" alignSelf="start" pt="0.5" md={{ pt: '0', alignSelf: 'end' }}>
        <styled.span display="inline-flex" md={{ display: 'none' }}>
          <DomainGlyph domain={domain.id} size="md" />
        </styled.span>
        <styled.span display="none" md={{ display: 'inline-flex' }}>
          <DomainGlyph domain={domain.id} size="lg" />
        </styled.span>
      </styled.span>

      <styled.span gridArea="body" display="grid" gap="1" alignContent="start">
        <styled.span
          fontFamily="pixel"
          fontSize="22px"
          lineHeight="1.1"
          letterSpacing="0.01em"
          color="foreground"
          md={{ fontSize: '30px' }}
        >
          {domain.label}
        </styled.span>
        <styled.span textStyle="sm" color="muted.foreground">
          {domain.description}
        </styled.span>
        {signal ? <span className={signalText({ tone: signal.tone })}>{signal.label}</span> : null}
      </styled.span>

      <styled.span
        display="none"
        md={{ display: 'flex', gridArea: 'foot', alignItems: 'center', gap: '2' }}
        textStyle="sm"
        fontWeight="medium"
        color="muted.foreground"
      >
        {/* The accent rule is the way in: it lengthens toward the glyph on hover and focus. */}
        <styled.span
          aria-hidden="true"
          data-open-cue=""
          w="6"
          h="0.5"
          bg="domain.accent"
          transformOrigin="left"
          scale="0.5 1"
          transitionProperty="scale"
          transitionDuration="normal"
          transitionTimingFunction="outQuart"
        />
      </styled.span>
    </Link>
  )
}

const loginLink = cva({
  base: {
    display: 'inline-flex',
    minH: '11',
    alignItems: 'center',
    rounded: 'control',
    borderWidth: '1px',
    borderColor: 'border',
    bg: 'card',
    px: '4',
    textStyle: 'sm',
    fontWeight: 'medium',
    color: 'foreground',
    transitionProperty: 'colors',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    outlineStyle: 'none',
    _hover: { borderColor: 'domain.accent/50' },
    _focusVisible: { boxShadow: '0 0 0 2px {colors.ring}' },
  },
})

/**
 * The visitor reaches the login from here without a wall. The session itself is already
 * stated by the navbar badge (Visiteur or ADMIN), so the owner gets nothing here.
 */
function SessionStatus({ authViewState }: { authViewState: AuthViewState }) {
  if (authViewState !== 'demo') return null
  return (
    <Link to="/login" search={{ reason: undefined }} className={loginLink()}>
      Se connecter
    </Link>
  )
}
