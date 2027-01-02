/**
 * Mobile shell navigation — canonical Command Pixel treatment, domain aware.
 *
 * Top row: framed brand tile, product name, current domain, demo badge on Finance and Maison
 * visitor routes, user menu. Bottom nav: the current domain's tabs (Finance: Cockpit, Dépenses,
 * Patrimoine, Advisor; the hub: the four domains) plus Plus, which opens the More drawer whose
 * first section switches universe.
 */
import { css, cva, cx } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@finance-os/ui/components'
import { EllipsesHorizontalPixelIcon } from '@finance-os/ui/icons/pixel'
import { Link, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'
import { PRODUCT_NAME } from '@/components/brand/brand'
import { BrandMark } from '@/components/brand/brand-mark'
import { getDomainNav, UNIVERSE_LINKS } from '@/domains/nav'
import { DOMAINS, type DomainId, isDomainId, type RouteLayout } from '@/domains/registry'
import { DemoModeBadge } from '@/domains/shared/provenance'
import { isDemoBadgeDomain, useAuthViewState } from '@/domains/shared/use-shell-state'
import { openCommandPalette } from './command-palette'
import { NavIconTile } from './nav-icon-tile'
import {
  EXACT_LINK,
  getVisibleDrawerSections,
  isRouteActive,
  type MobileDrawerSection,
  type NavLink,
  pickActive,
} from './nav-items'
import { UserMenu } from './user-menu'

/** Candidate key of the Plus tab (no route of its own). */
const MORE = '#plus'

const topBar = cva({
  base: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: '2.5',
    rowGap: '2',
    px: '5',
    pb: '1',
    // The former unlayered `.safe-area-top` rule owned the top padding
    // (it beat the `pt-5` utility), so the safe-area expression is the value.
    pt: 'max(0.5rem, env(safe-area-inset-top))',
    lg: { display: 'none' },
  },
  variants: {
    layout: {
      standard: {},
      // Floats over the full-bleed canvas of an immersive route.
      immersive: { position: 'absolute', insetX: '0', top: '0', zIndex: 'navbar' },
    },
  },
})

export function MobileTopBar({
  domain,
  layout = 'standard',
}: {
  domain: DomainId | null
  layout?: RouteLayout
}) {
  const authViewState = useAuthViewState()
  return (
    <div className={topBar({ layout })}>
      <Link to="/" className={css({ display: 'flex', alignItems: 'center', gap: '2.5' })}>
        <BrandMark size="sm" domain={domain} />
        <styled.span fontSize="15px" fontWeight="semibold" letterSpacing="tight" color="foreground">
          {PRODUCT_NAME}
        </styled.span>
      </Link>
      {domain ? (
        <styled.span
          display="flex"
          alignItems="center"
          gap="2.5"
          textStyle="sm"
          color="muted.foreground"
        >
          <styled.span aria-hidden="true" color="foreground/30">
            /
          </styled.span>
          {DOMAINS[domain].label}
        </styled.span>
      ) : null}
      <styled.div ml="auto">
        <UserMenu />
      </styled.div>
      {authViewState === 'demo' && isDemoBadgeDomain(domain) ? (
        <styled.div flexBasis="full">
          <DemoModeBadge />
        </styled.div>
      ) : null}
    </div>
  )
}

const mobileTab = css({
  display: 'flex',
  minW: '0',
  minH: '12',
  flex: '1',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '1',
  rounded: 'control',
  py: '1',
  outlineStyle: 'none',
  touchAction: 'manipulation',
  userSelect: 'none',
  WebkitTapHighlightColor: 'transparent',
  transitionProperty: 'scale',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  // Press feedback on touch-down: the tap highlight is off, the tab answers itself.
  _active: { scale: '0.96' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
})

const tabLabel = cva({
  base: {
    maxW: 'full',
    truncate: true,
    fontFamily: 'mono',
    fontSize: '10px',
    lineHeight: '1.2',
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
  },
  variants: {
    active: {
      true: { color: 'domain.accent', fontWeight: 'medium' },
      false: { color: 'foreground/60' },
    },
  },
})

export function MobileNav({ domain }: { domain: DomainId | null }) {
  const pathname = useRouterState({ select: state => state.location.pathname })
  const [moreOpen, setMoreOpen] = useState(false)
  const authViewState = useAuthViewState()
  const nav = getDomainNav(domain)
  const drawerSections = getVisibleDrawerSections(authViewState, nav.drawerSections)

  // One current tab at most, by longest match: a domain overview tab (`/rift`) stays quiet on
  // `/rift/parties`, and Plus is current when the page lives in the drawer. On the hub the tabs
  // are the domains themselves and nothing lives behind Plus.
  const current = pickActive<string>(pathname, [
    ...nav.mobileTabs.map(tab => ({ key: tab.to, links: [tab] })),
    { key: MORE, links: drawerSections.flatMap(section => section.items) },
  ])
  const moreActive = domain !== null && current === MORE

  return (
    <>
      <styled.nav
        aria-label="Navigation principale"
        position="fixed"
        insetX="0"
        bottom="0"
        zIndex="mobileNav"
        borderTopWidth="1px"
        borderTopColor="border/60"
        bg="card"
        px="1.5"
        pt="1.5"
        pb="max(0.375rem, env(safe-area-inset-bottom, 0px))"
        lg={{ display: 'none' }}
      >
        <styled.div display="flex" alignItems="stretch">
          {nav.mobileTabs.map(tab => (
            <MobileTab key={tab.to} tab={tab} active={current === tab.to} />
          ))}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            className={mobileTab}
          >
            <NavIconTile icon={EllipsesHorizontalPixelIcon} size="sm" active={moreActive} />
            <span className={tabLabel({ active: moreActive })}>Plus</span>
          </button>
        </styled.div>
      </styled.nav>

      <MobileMoreDrawer
        open={moreOpen}
        onOpenChange={setMoreOpen}
        pathname={pathname}
        sections={drawerSections}
      />
    </>
  )
}

/** A hub tab is a domain entry: it carries that domain's accent. */
const tabDomain = (to: string): DomainId | undefined => {
  const id = Object.values(DOMAINS).find(domain => domain.basePath === to)?.id
  return isDomainId(id) ? id : undefined
}

function MobileTab({ tab, active }: { tab: NavLink; active: boolean }) {
  const domain = tabDomain(tab.to)
  return (
    <Link
      to={tab.to}
      activeOptions={EXACT_LINK}
      {...(domain ? { 'data-domain': domain } : {})}
      className={mobileTab}
      {...(active ? { 'aria-current': 'page' as const } : {})}
    >
      <NavIconTile icon={tab.icon} size="sm" active={active} />
      <span className={tabLabel({ active })}>{tab.label}</span>
    </Link>
  )
}

const drawerSearchButton = css({
  display: 'flex',
  minH: '11',
  alignItems: 'center',
  gap: '2',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border/60',
  px: '3',
  fontFamily: 'mono',
  textStyle: 'xs',
  color: 'muted.foreground',
  outlineStyle: 'none',
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
})

const pressable = css({
  touchAction: 'manipulation',
  userSelect: 'none',
  WebkitTapHighlightColor: 'transparent',
  transitionProperty: 'background-color, scale',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  outlineStyle: 'none',
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
})

const drawerRow = cva({
  base: {
    display: 'flex',
    minH: '12',
    alignItems: 'center',
    gap: '3',
    rounded: 'control',
    px: '2',
    py: '1',
  },
  variants: {
    active: {
      true: { bg: 'domain.accent/12' },
      false: { _active: { bg: 'accent/60' } },
    },
  },
})

const drawerRowLabel = cva({
  base: { minW: '0', truncate: true, textStyle: 'sm', fontWeight: 'medium' },
  variants: {
    active: {
      true: { color: 'domain.accent' },
      false: { color: 'foreground' },
    },
  },
})

const universeGrid = css({ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' })

const universeTile = cva({
  base: {
    display: 'flex',
    minH: '16',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '1.5',
    rounded: 'control',
    py: '1.5',
    _active: { scale: '0.96' },
  },
  variants: {
    active: { true: { bg: 'domain.accent/12' }, false: {} },
  },
})

const universeLabel = cva({
  base: { maxW: 'full', truncate: true, fontSize: '11px', lineHeight: '1.2', px: '0.5' },
  variants: {
    active: {
      true: { color: 'foreground', fontWeight: 'medium' },
      false: { color: 'muted.foreground' },
    },
  },
})

function MobileMoreDrawer({
  open,
  onOpenChange,
  pathname,
  sections: domainSections,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  pathname: string
  sections: MobileDrawerSection[]
}) {
  // The universe switcher comes first on every route, then the domain's own sections.
  const sections: MobileDrawerSection[] = [
    { id: 'univers', label: 'Univers', items: [...UNIVERSE_LINKS] },
    ...domainSections,
  ]

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent side="bottom" lg={{ display: 'none' }}>
        <styled.div
          mx="auto"
          mt="2.5"
          h="1"
          w="10"
          rounded="full"
          bg="muted.foreground/30"
          aria-hidden="true"
        />
        <styled.div
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          px="5"
          pb="2"
          pt="3"
        >
          <DrawerTitle fontSize="15px" lineHeight="inherit">
            Plus
          </DrawerTitle>
          <DrawerDescription srOnly>Destinations secondaires</DrawerDescription>
          <button
            type="button"
            onClick={() => {
              onOpenChange(false)
              openCommandPalette()
            }}
            className={drawerSearchButton}
          >
            Rechercher
          </button>
        </styled.div>

        <styled.nav aria-label="Navigation secondaire" px="3" pb="3">
          {sections.map(section => {
            const universe = section.id === 'univers'
            return (
              <styled.div key={section.id} mb="2">
                <styled.p textStyle="eyebrow" color="muted.foreground" px="2" pb="1.5" pt="2">
                  {section.label}
                </styled.p>
                {/* Univers is a one-glance row of five tiles; the domain sections are lists. */}
                <ul className={universe ? universeGrid : undefined}>
                  {section.items.map(item => {
                    const active = isRouteActive(pathname, item.to)
                    const itemDomain = universe ? tabDomain(item.to) : undefined
                    return (
                      <li key={item.to}>
                        <Link
                          to={item.to}
                          activeOptions={EXACT_LINK}
                          onClick={() => onOpenChange(false)}
                          {...(active ? { 'aria-current': 'page' as const } : {})}
                          {...(itemDomain ? { 'data-domain': itemDomain } : {})}
                          className={cx(
                            pressable,
                            universe ? universeTile({ active }) : drawerRow({ active })
                          )}
                        >
                          <NavIconTile
                            icon={item.icon}
                            active={active || itemDomain !== undefined}
                          />
                          <span
                            className={
                              universe ? universeLabel({ active }) : drawerRowLabel({ active })
                            }
                          >
                            {item.label}
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </styled.div>
            )
          })}
        </styled.nav>
      </DrawerContent>
    </Drawer>
  )
}
