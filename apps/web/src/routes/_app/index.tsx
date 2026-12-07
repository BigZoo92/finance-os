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
import { documentTitle, PRODUCT_NAME } from '@/components/brand/brand'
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
    bg: 'card',
    px: '4',
    py: '4',
    outlineStyle: 'none',
    transitionProperty: 'background-color',
    transitionDuration: 'normal',
    transitionTimingFunction: 'outQuart',
    _hover: { bg: 'color-mix(in srgb, {colors.domain.accentMuted} 45%, {colors.card})' },
    _focusVisible: { boxShadow: 'inset 0 0 0 2px {colors.ring}' },
    '&:hover [data-open-cue], &:focus-visible [data-open-cue]': {
      color: 'foreground',
      transform: 'translateX(2px)',
    },
    md: {
      minH: '64',
      gridTemplateColumns: 'minmax(0, 1fr)',
      gridTemplateRows: 'auto auto 1fr auto',
      gridTemplateAreas: '"meta" "glyph" "body" "foot"',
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
    px: '1.5',
    py: '0.5',
    whiteSpace: 'nowrap',
  },
  variants: {
    owner: {
      true: { borderColor: 'domain.accent/50', color: 'foreground' },
      false: { borderColor: 'foreground/16', color: 'muted.foreground' },
    },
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
        <styled.div display="grid" gap="2">
          <styled.p textStyle="eyebrow" color="muted.foreground">
            {PRODUCT_NAME}
          </styled.p>
          <styled.h1
            textStyle="2xl"
            fontWeight="semibold"
            letterSpacing="tight"
            md={{ textStyle: '3xl' }}
          >
            Quatre univers
          </styled.h1>
        </styled.div>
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
            p: '1.5',
            rounded: 'dropdown',
            bg: 'background',
            borderWidth: '1px',
            borderColor: 'border',
          }}
        >
          <BrandMark size="lg" />
        </styled.span>
      </styled.section>

      <styled.p textStyle="xs" color="muted.foreground">
        Démo : données fictives. Public : données publiées par le propriétaire.
      </styled.p>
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
        <span className={scopeChip({ owner: isOwner })}>{scope}</span>
      </styled.span>

      <styled.span gridArea="glyph" alignSelf="start" pt="0.5" md={{ pt: '0' }}>
        <styled.span display="inline-flex" md={{ display: 'none' }}>
          <DomainGlyph domain={domain.id} size="sm" />
        </styled.span>
        <styled.span display="none" md={{ display: 'inline-flex' }}>
          <DomainGlyph domain={domain.id} />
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
        <styled.span aria-hidden="true" w="3" h="0.5" bg="domain.accent" />
        <styled.span
          data-open-cue=""
          transitionProperty="color, transform"
          transitionDuration="fast"
          transitionTimingFunction="outQuart"
          color="muted.foreground"
        >
          Ouvrir
        </styled.span>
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

/** The visitor reaches the login from here without a wall; the owner sees the session. */
function SessionStatus({ authViewState }: { authViewState: AuthViewState }) {
  if (authViewState === 'pending') return <styled.span h="11" aria-hidden="true" />
  if (authViewState === 'admin') {
    return (
      <styled.p textStyle="microLabel" color="muted.foreground">
        Session propriétaire
      </styled.p>
    )
  }
  return (
    <styled.div display="flex" alignItems="center" gap="3">
      <styled.span textStyle="microLabel" color="muted.foreground">
        Visiteur
      </styled.span>
      <Link to="/login" search={{ reason: undefined }} className={loginLink()}>
        Se connecter
      </Link>
    </styled.div>
  )
}
