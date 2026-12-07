/**
 * TopNavbar — canonical contained floating desktop navbar, domain aware.
 *
 * 1240px max width, centered, detached from the viewport edges, low radius, Geist Sans
 * labels. Brand (to the hub), domain switcher, then the current domain's sub-navigation from
 * `src/domains/nav.ts`. Dropdowns are detached floating surfaces with framed icon tiles. Hover
 * and persistent active states stay distinct (active = inset domain accent underline). On an
 * immersive route the bar floats over the full-bleed canvas instead of taking layout space.
 */
import { css, cva, cx } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Popover, PopoverContent, PopoverTrigger } from '@finance-os/ui/components'
import { Link, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'
import { PRODUCT_NAME } from '@/components/brand/brand'
import { BrandMark } from '@/components/brand/brand-mark'
import { getDomainNav } from '@/domains/nav'
import { DOMAINS, type DomainId, type RouteLayout } from '@/domains/registry'
import { shellModeLabel } from '@/domains/shared/domain-scope'
import { DemoModeBadge } from '@/domains/shared/provenance'
import { isDemoBadgeDomain, useAuthViewState } from '@/domains/shared/use-shell-state'
import type { AuthViewState } from '@/features/auth-view-state'
import { CommandPaletteTrigger } from './command-palette'
import { DomainSwitcher } from './domain-switcher'
import { NavIconTile } from './nav-icon-tile'
import {
  getVisibleNavEntries,
  isGroupActive,
  isNavLinkActive,
  isRouteActive,
  type NavEntry,
  type NavLink,
} from './nav-items'
import { UserMenu } from './user-menu'

const navItem = cva({
  base: {
    position: 'relative',
    display: 'flex',
    h: 'full',
    alignItems: 'center',
    gap: '1.5',
    px: '0.5',
    textStyle: 'sm',
    transitionProperty: 'colors',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    outlineStyle: 'none',
    _focusVisible: {
      boxShadow:
        '0 0 0 2px {colors.card}, 0 0 0 4px color-mix(in srgb, {colors.ring} 70%, transparent)',
    },
  },
  variants: {
    active: {
      true: {
        fontWeight: 'medium',
        color: 'foreground',
        boxShadow: 'inset 0 -2px 0 {colors.domain.accent}',
        _focusVisible: {
          boxShadow:
            '0 0 0 2px {colors.card}, 0 0 0 4px color-mix(in srgb, {colors.ring} 70%, transparent), inset 0 -2px 0 {colors.domain.accent}',
        },
      },
      false: {
        color: 'foreground/55',
        _hover: { color: 'foreground' },
      },
    },
  },
})

const brandLink = css({
  display: 'flex',
  flexShrink: '0',
  alignItems: 'center',
  gap: '2.5',
  outlineStyle: 'none',
  _focusVisible: {
    boxShadow:
      '0 0 0 2px {colors.card}, 0 0 0 4px color-mix(in srgb, {colors.ring} 70%, transparent)',
  },
})

const navbarFrame = cva({
  base: {
    top: '4',
    zIndex: 'navbar',
    mx: 'auto',
    display: 'none',
    w: 'min(1240px, calc(100% - 2.5rem))',
    lg: { display: 'block' },
  },
  variants: {
    layout: {
      standard: { position: 'sticky', mt: '4' },
      // Full-bleed canvas: the bar floats over it and takes no layout space.
      immersive: { position: 'fixed', insetX: '0' },
    },
  },
})

export function TopNavbar({
  domain,
  layout = 'standard',
}: {
  domain: DomainId | null
  layout?: RouteLayout
}) {
  const pathname = useRouterState({ select: state => state.location.pathname })
  const authViewState = useAuthViewState()
  const entries = getVisibleNavEntries(authViewState, getDomainNav(domain).entries)

  return (
    <header className={navbarFrame({ layout })}>
      <styled.div
        display="flex"
        h="58px"
        alignItems="center"
        gap="7"
        rounded="dropdown"
        borderWidth="1px"
        borderColor="border/60"
        bg="card"
        px="5"
        shadow="floating"
      >
        <styled.div display="flex" alignItems="center" gap="3">
          <Link to="/" className={brandLink}>
            <BrandMark size="md" domain={domain} />
            <styled.span
              fontSize="15px"
              fontWeight="semibold"
              letterSpacing="tight"
              color="foreground"
            >
              {PRODUCT_NAME}
            </styled.span>
          </Link>
          <styled.span aria-hidden="true" h="5" w="1px" bg="border" />
          <DomainSwitcher domain={domain} />
        </styled.div>

        <styled.nav
          aria-label="Navigation principale"
          display="flex"
          h="full"
          alignItems="center"
          gap="6"
        >
          {entries.map(entry => {
            if (entry.kind === 'link') {
              const active = isNavLinkActive(pathname, entry.link)
              return (
                <Link
                  key={entry.link.to}
                  to={entry.link.to}
                  className={navItem({ active })}
                  data-active={active ? 'true' : undefined}
                  {...(active ? { 'aria-current': 'page' as const } : {})}
                >
                  {entry.link.label}
                </Link>
              )
            }
            return <NavDropdown key={entry.id} entry={entry} pathname={pathname} />
          })}
        </styled.nav>

        <styled.div ml="auto" display="flex" alignItems="center" gap="3.5">
          <CommandPaletteTrigger className={css({ w: '180px' })} />
          <ModeBadge authViewState={authViewState} domain={domain} />
          <UserMenu />
        </styled.div>
      </styled.div>
    </header>
  )
}

function NavDropdown({
  entry,
  pathname,
}: {
  entry: Extract<NavEntry, { kind: 'group' }>
  pathname: string
}) {
  const [open, setOpen] = useState(false)
  const active = isGroupActive(pathname, entry)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={navItem({ active })} data-active={active ? 'true' : undefined}>
        {entry.label}
        <styled.span aria-hidden="true" fontSize="10px" lineHeight="none" color="foreground/45">
          {open ? '▴' : '▾'}
        </styled.span>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={18} w="560px" p="2.5">
        <styled.div
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          borderBottomWidth="1px"
          borderBottomColor="border/60"
          px="3"
          pb="2.5"
          pt="1.5"
        >
          <styled.span
            fontFamily="mono"
            fontSize="10px"
            fontWeight="medium"
            textTransform="uppercase"
            letterSpacing="0.16em"
            color="muted.foreground"
          >
            {entry.label}
          </styled.span>
          <styled.span
            fontFamily="mono"
            fontSize="10px"
            textTransform="uppercase"
            letterSpacing="0.08em"
            color="muted.foreground/60"
          >
            {entry.items.length} modules
          </styled.span>
        </styled.div>
        <styled.div display="grid" gridTemplateColumns="repeat(2, minmax(0, 1fr))" gap="1.5" pt="2">
          {entry.items.map(item => (
            <NavDropdownItem
              key={item.to}
              item={item}
              active={isRouteActive(pathname, item.to)}
              onNavigate={() => setOpen(false)}
            />
          ))}
        </styled.div>
      </PopoverContent>
    </Popover>
  )
}

const dropdownItem = cva({
  base: {
    display: 'flex',
    alignItems: 'center',
    gap: '3',
    rounded: 'control',
    borderWidth: '1px',
    p: '3',
    transitionProperty: 'colors',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    outlineStyle: 'none',
    _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  },
  variants: {
    active: {
      true: { borderColor: 'foreground/16', bg: 'domain.accent/12' },
      false: { borderColor: 'transparent', _hover: { bg: 'accent/50' } },
    },
  },
})

function NavDropdownItem({
  item,
  active,
  onNavigate,
}: {
  item: NavLink
  active: boolean
  onNavigate: () => void
}) {
  return (
    <Link to={item.to} onClick={onNavigate} className={dropdownItem({ active })}>
      <NavIconTile icon={item.icon} />
      <styled.span minW="0">
        <styled.span display="block" truncate textStyle="sm" fontWeight="medium" color="foreground">
          {item.label}
        </styled.span>
        <styled.span mt="0.5" display="block" truncate textStyle="xs" color="muted.foreground">
          {item.description}
        </styled.span>
      </styled.span>
    </Link>
  )
}

const shimmer = css({
  bgImage:
    'linear-gradient(90deg, {colors.muted} 0%, oklch(from {colors.muted} calc(l + 0.05) c h) 50%, {colors.muted} 100%)',
  backgroundSize: '200% 100%',
  animation: 'shimmer 1.8s ease-in-out infinite',
})

const modeBadge = cva({
  base: {
    rounded: 'tile',
    borderWidth: '1px',
    px: '2',
    py: '1',
    fontFamily: 'mono',
    fontSize: '11px',
    letterSpacing: '0.08em',
  },
  variants: {
    mode: {
      admin: { borderColor: 'domain.accent/40', fontWeight: 'medium', color: 'domain.accent' },
      demo: { borderColor: 'foreground/16', color: 'foreground/55' },
    },
  },
})

/**
 * Session marker. Finance and Maison serve fixtures to visitors: the persistent `Mode démo`
 * badge (contract v1 §3). RIFT//OS and CHESS LAB serve public data to visitors: `PUBLIC`, the
 * word of the hub cards. The hub mixes both and says `VISITEUR`.
 */
function ModeBadge({
  authViewState,
  domain,
}: {
  authViewState: AuthViewState
  domain: DomainId | null
}) {
  if (authViewState === 'pending') {
    return (
      <div
        aria-hidden="true"
        className={cx(shimmer, css({ h: '26px', w: '14', rounded: 'tile' }))}
      />
    )
  }
  if (authViewState !== 'admin' && isDemoBadgeDomain(domain)) return <DemoModeBadge />
  const label = shellModeLabel(domain ? DOMAINS[domain] : null, authViewState)
  return (
    <span className={modeBadge({ mode: authViewState === 'admin' ? 'admin' : 'demo' })}>
      {label}
    </span>
  )
}
