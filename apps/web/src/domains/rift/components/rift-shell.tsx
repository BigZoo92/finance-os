/**
 * RIFT//OS frame: wordmark, one section navigation (horizontal, scrollable on
 * phones), the page, and the unaffiliated Riot notice on every screen.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Link, useRouterState } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { RIFT_SECTIONS } from '../view-models'

const navLink = css({
  display: 'inline-flex',
  alignItems: 'center',
  minH: '11',
  px: '3',
  textStyle: 'sm',
  color: 'muted.foreground',
  whiteSpace: 'nowrap',
  borderBottomWidth: '2px',
  borderColor: 'transparent',
  transitionProperty: 'color, border-color',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  _hover: { color: 'foreground' },
  _focusVisible: { outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '-2px' },
  '&[aria-current=page]': {
    color: 'foreground',
    borderColor: 'domain.accent',
    fontWeight: 'medium',
  },
})

const wordmark = css({
  fontFamily: 'pixel',
  textStyle: 'lg',
  letterSpacing: 'wide',
  color: 'foreground',
  '& span': { color: 'domain.accent' },
})

export function RiftShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: state => state.location.pathname })
  const active =
    [...RIFT_SECTIONS]
      .sort((a, b) => b.to.length - a.to.length)
      .find(section =>
        section.to === '/rift'
          ? pathname === '/rift' || pathname === '/rift/'
          : pathname.startsWith(section.to)
      )?.id ?? null

  return (
    <styled.div data-domain="rift" display="grid" gap="6" minW="0">
      <styled.header display="grid" gap="3">
        <styled.div
          display="flex"
          alignItems="baseline"
          justifyContent="space-between"
          gap="4"
          flexWrap="wrap"
        >
          <Link to="/rift" className={wordmark} aria-label="RIFT//OS, accueil">
            RIFT<span>{'//'}</span>OS
          </Link>
          <styled.div display="flex" gap="4">
            <Link to="/rift/reglages" className={navLink} activeProps={{ 'aria-current': 'page' }}>
              Réglages
            </Link>
            <Link to="/rift/legal" className={navLink} activeProps={{ 'aria-current': 'page' }}>
              Mentions
            </Link>
          </styled.div>
        </styled.div>
        <styled.nav
          aria-label="Sections RIFT//OS"
          overflowX="auto"
          borderBottomWidth="1px"
          borderColor="border"
        >
          <styled.ul display="flex" gap="1" minW="max-content">
            {RIFT_SECTIONS.map(section => (
              <li key={section.id}>
                <Link
                  to={section.to}
                  className={navLink}
                  aria-current={active === section.id ? 'page' : undefined}
                  activeOptions={{ exact: true }}
                >
                  {section.label}
                </Link>
              </li>
            ))}
          </styled.ul>
        </styled.nav>
      </styled.header>
      <styled.div minW="0" display="grid" gap="8">
        {children}
      </styled.div>
      <styled.footer
        borderTopWidth="1px"
        borderColor="border"
        pt="4"
        textStyle="xs"
        color="muted.foreground"
        display="grid"
        gap="1"
      >
        <p>
          RIFT//OS n’est pas approuvé par Riot Games et ne reflète pas les opinions de Riot Games ni
          de quiconque officiellement impliqué dans la production ou la gestion des propriétés Riot
          Games. Riot Games et toutes les propriétés associées sont des marques commerciales ou des
          marques déposées de Riot Games, Inc.
        </p>
        <p>
          Analyses après match uniquement. Aucun MMR caché, aucune information cachée de
          l’adversaire, aucun conseil en direct.
        </p>
      </styled.footer>
    </styled.div>
  )
}
