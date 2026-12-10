/**
 * RIFT//OS frame, on the same pattern as the CHESS LAB frame so the domains read as one product:
 * shared gutters, an accent eyebrow, one independence notice, one underlined section
 * navigation (scrollable on phones, Réglages last), the page, and the Riot notice. The cosmic
 * identity lives in the scenes, never in the chrome.
 */
import { css, cx } from '@finance-os/styled-system/css'
import { Link, useRouterState } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useRouteLayout } from '../../shared/use-shell-state'
import { RIFT_SECTIONS } from '../view-models'
import { RiftDegradedNotice } from './rift-degraded-notice'

const NAV = [...RIFT_SECTIONS, { id: 'reglages', label: 'Réglages', to: '/rift/reglages' }] as const

/** Longest matching path wins, so a detail page keeps its section active. */
export const activeRiftSection = (pathname: string) =>
  [...NAV]
    .sort((a, b) => b.to.length - a.to.length)
    .find(section =>
      section.to === '/rift'
        ? pathname === '/rift' || pathname === '/rift/'
        : pathname === section.to || pathname.startsWith(`${section.to}/`)
    )?.id ?? null

const root = css({
  display: 'grid',
  gap: '6',
  minW: '0',
  maxW: '6xl',
  mx: 'auto',
  w: 'full',
  px: { base: '4', md: '8' },
  py: { base: '6', md: '10' },
  // Native controls (range, checkbox) follow the domain accent, as the shared controls do.
  accentColor: 'domain.accent',
  // Shared controls still painted with the Finance brand (segmented control, outline hover)
  // read as the RIFT//OS accent inside the domain, never as a second, orange accent.
  '--colors-primary': '{colors.domain.accent}',
  '--colors-primary-foreground': '{colors.domain.accentForeground}',
})
/**
 * Immersive routes (`staticData.layout: 'immersive'`): the shell drops its container and floats
 * the navbars over the canvas. The frame keeps its gutters and clears the floating bars itself:
 * the desktop navbar (1rem offset, 58px bar) and the mobile top row (safe area, one row), and
 * the mobile bottom tabs at the end.
 */
const immersiveRoot = css({
  pt: { base: 'calc(max(0.5rem, env(safe-area-inset-top)) + 4rem)', lg: '28' },
  pb: { base: '28', lg: '14' },
})
const eyebrow = css({
  textStyle: 'eyebrow',
  color: 'domain.accent',
  letterSpacing: '0.18em',
  justifySelf: 'start',
  minH: '6',
  display: 'inline-flex',
  alignItems: 'center',
  _hover: { color: 'foreground' },
  _focusVisible: { outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '2px' },
})
const notice = css({ textStyle: 'xs', color: 'muted.foreground' })
const nav = css({
  display: 'flex',
  gap: '1',
  overflowX: 'auto',
  borderBottomWidth: '1px',
  borderColor: 'border/60',
  '& a': {
    whiteSpace: 'nowrap',
    px: '3',
    minH: '11',
    display: 'inline-flex',
    alignItems: 'center',
    textStyle: 'sm',
    color: 'muted.foreground',
    borderBottomWidth: '2px',
    borderColor: 'transparent',
    transitionProperty: 'color, border-color',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    _hover: { color: 'foreground' },
    _focusVisible: { outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '-2px' },
  },
  '& a[aria-current=page]': { color: 'foreground', borderColor: 'domain.accent' },
})
const footer = css({
  borderTopWidth: '1px',
  borderColor: 'border/60',
  pt: '4',
  textStyle: 'xs',
  color: 'muted.foreground',
  display: 'grid',
  gap: '1',
})
const footerLink = css({
  color: 'foreground',
  textDecoration: 'underline',
  textUnderlineOffset: '2px',
  textDecorationColor: 'border',
  _hover: { textDecorationColor: 'domain.accent' },
  _focusVisible: { outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '2px' },
})

export function RiftShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: state => state.location.pathname })
  const active = activeRiftSection(pathname)
  const layout = useRouteLayout()

  return (
    <div
      className={cx(root, layout === 'immersive' && immersiveRoot)}
      data-domain="rift"
      data-rift-layout={layout}
    >
      <header className={css({ display: 'grid', gap: '2' })}>
        <Link to="/rift" className={eyebrow} aria-label="RIFT//OS, accueil">
          RIFT//OS
        </Link>
        <p className={notice}>
          Observatoire indépendant, sans lien avec Riot Games. Analyses après match uniquement.
        </p>
        <RiftDegradedNotice />
      </header>
      <nav aria-label="Sections RIFT//OS" className={nav}>
        {NAV.map(section => (
          <Link
            key={section.id}
            to={section.to}
            // The router marks prefix matches active (`/rift` under every page): the frame
            // decides the single current section itself.
            activeOptions={{ exact: true }}
            aria-current={active === section.id ? 'page' : undefined}
          >
            {section.label}
          </Link>
        ))}
      </nav>
      <div className={css({ minW: '0', display: 'grid', gap: '8' })}>{children}</div>
      <footer className={footer}>
        <p>
          RIFT//OS n’est pas approuvé par Riot Games et ne reflète pas les opinions de Riot Games ni
          de quiconque officiellement impliqué dans la production ou la gestion des propriétés Riot
          Games. Riot Games et toutes les propriétés associées sont des marques commerciales ou des
          marques déposées de Riot Games, Inc.
        </p>
        <p>
          Aucun MMR caché, aucune information cachée de l’adversaire, aucun conseil en direct.{' '}
          <Link to="/rift/legal" className={footerLink}>
            Mentions et confidentialité
          </Link>
        </p>
      </footer>
    </div>
  )
}
