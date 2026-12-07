import { describe, expect, it } from 'vitest'
import { MOBILE_TABS, NAV_ENTRIES } from '@/components/shell/nav-items'
import { DOMAIN_LINKS, DOMAIN_NAV, getDomainNav, HUB_NAV, UNIVERSE_LINKS } from './nav'
import { DOMAIN_IDS, DOMAINS, resolveRouteDomain, resolveRouteLayout } from './registry'
import { domainScopeLabel } from './shared/domain-scope'
import { isDemoBadgeDomain } from './shared/use-shell-state'

describe('route chrome resolution', () => {
  it('takes the deepest declared domain and defaults to none (hub, login)', () => {
    expect(resolveRouteDomain([{}, { staticData: {} }])).toBeNull()
    expect(resolveRouteDomain([{}, { staticData: { domain: 'finance' } }])).toBe('finance')
    expect(
      resolveRouteDomain([
        { staticData: { domain: 'finance' } },
        { staticData: { domain: 'rift' } },
      ])
    ).toBe('rift')
  })

  it('defaults to the standard layout', () => {
    expect(resolveRouteLayout([{}, { staticData: { domain: 'chess' } }])).toBe('standard')
    expect(resolveRouteLayout([{ staticData: { domain: 'rift', layout: 'immersive' } }])).toBe(
      'immersive'
    )
  })
})

describe('domain navigation', () => {
  it('keeps the Finance groups and moves the cockpit to /finance', () => {
    expect(DOMAIN_NAV.finance.entries).toBe(NAV_ENTRIES)
    expect(DOMAIN_NAV.finance.mobileTabs).toBe(MOBILE_TABS)
    expect(MOBILE_TABS[0]?.to).toBe('/finance')
  })

  it('starts Maison, RIFT//OS and CHESS LAB with their base link only', () => {
    for (const domain of ['home', 'rift', 'chess'] as const) {
      const nav = DOMAIN_NAV[domain]
      expect(nav.entries).toHaveLength(1)
      expect(nav.entries[0]?.kind === 'link' && nav.entries[0].link.to).toBe(
        DOMAINS[domain].basePath
      )
      expect(nav.mobileTabs.map(tab => tab.to)).toEqual([DOMAINS[domain].basePath])
      expect(nav.drawerSections).toEqual([])
    }
  })

  it('gives the hub the four domains as tabs and no sub-navigation', () => {
    expect(getDomainNav(null)).toBe(HUB_NAV)
    expect(HUB_NAV.entries).toEqual([])
    expect(HUB_NAV.mobileTabs.map(tab => tab.to)).toEqual([
      '/finance',
      '/maison',
      '/rift',
      '/chess',
    ])
  })

  it('lists the hub then every domain in the universe switcher', () => {
    expect(UNIVERSE_LINKS.map(link => link.to)).toEqual([
      '/',
      ...DOMAIN_IDS.map(id => DOMAIN_LINKS[id].to),
    ])
  })
})

describe('domain scope and demo badge', () => {
  it('labels the visitor scope per domain and the owner scope as private', () => {
    expect(domainScopeLabel(DOMAINS.finance, 'demo')).toBe('Démo')
    expect(domainScopeLabel(DOMAINS.home, 'demo')).toBe('Démo')
    expect(domainScopeLabel(DOMAINS.rift, 'demo')).toBe('Public')
    expect(domainScopeLabel(DOMAINS.chess, 'demo')).toBe('Public')
    expect(domainScopeLabel(DOMAINS.rift, 'admin')).toBe('Privé')
  })

  it('shows the persistent demo badge on Finance and Maison only', () => {
    expect(isDemoBadgeDomain('finance')).toBe(true)
    expect(isDemoBadgeDomain('home')).toBe(true)
    expect(isDemoBadgeDomain('rift')).toBe(false)
    expect(isDemoBadgeDomain('chess')).toBe(false)
    expect(isDemoBadgeDomain(null)).toBe(false)
  })
})
