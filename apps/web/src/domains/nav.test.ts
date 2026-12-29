import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  getVisibleNavEntries,
  MOBILE_TABS,
  NAV_ENTRIES,
  navEntryKey,
} from '@/components/shell/nav-items'
import { DOMAIN_LINKS, DOMAIN_NAV, getDomainNav, HUB_NAV, UNIVERSE_LINKS } from './nav'
import { DOMAIN_IDS, DOMAINS, resolveRouteDomain, resolveRouteLayout } from './registry'
import { domainScopeLabel, shellModeLabel } from './shared/domain-scope'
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

  it('keeps Maison on its base page only', () => {
    const nav = DOMAIN_NAV.home
    expect(nav.entries).toHaveLength(1)
    expect(nav.entries[0]?.kind === 'link' && nav.entries[0].link.to).toBe('/maison')
    expect(nav.mobileTabs.map(tab => tab.to)).toEqual(['/maison'])
    expect(nav.drawerSections).toEqual([])
  })

  const routePaths = (() => {
    const tree = readFileSync(new URL('../routeTree.gen.ts', import.meta.url), 'utf8')
    const block = tree.slice(tree.indexOf('interface FileRoutesByTo'))
    return new Set([...block.slice(0, block.indexOf('}')).matchAll(/'([^']+)':/g)].map(m => m[1]))
  })()
  const linksOf = (domain: 'rift' | 'chess') => {
    const nav = DOMAIN_NAV[domain]
    return [
      ...nav.entries.flatMap(entry => (entry.kind === 'link' ? [entry.link] : entry.items)),
      ...nav.secondary,
    ]
  }

  it('lists the story then each page as a plain link, each a real route of its domain', () => {
    const expected = {
      rift: [
        ['Récit', '/rift'],
        ['Parties', '/rift/parties'],
        ['Records', '/rift/records'],
        ['Duo', '/rift/duo'],
        ['Réglages', '/rift/reglages'],
        ['Mentions', '/rift/legal'],
      ],
      chess: [
        ['Récit', '/chess'],
        ['Parties', '/chess/parties'],
        ['Ouvertures', '/chess/ouvertures'],
        ['Mois par mois', '/chess/parcours'],
        ['Entraînement', '/chess/entrainement'],
        ['Réglages', '/chess/reglages'],
      ],
    }
    for (const domain of ['rift', 'chess'] as const) {
      const nav = DOMAIN_NAV[domain]
      expect(nav.entries.every(entry => entry.kind === 'link')).toBe(true)
      expect(linksOf(domain).map(link => [link.label, link.to])).toEqual(expected[domain])
      for (const [, path] of expected[domain]) expect(routePaths).toContain(path)
      expect(nav.mobileTabs.length).toBeLessThanOrEqual(4)
      expect(nav.mobileTabs[0]?.to).toBe(DOMAINS[domain].basePath)
      expect(nav.mobileTabs.some(tab => tab.adminOnly)).toBe(false)
      expect(nav.drawerSections.map(section => section.label)).toEqual(['Archive'])
      expect(nav.drawerSections[0]?.items.map(item => item.to)).toEqual(
        expected[domain].slice(1).map(([, path]) => path)
      )
    }
  })

  it('shows the owner pages of both domains to the owner only', () => {
    const ownerPaths = (domain: 'rift' | 'chess') =>
      linksOf(domain)
        .filter(link => link.adminOnly)
        .map(link => link.to)
    expect(ownerPaths('rift')).toEqual(['/rift/duo'])
    expect(ownerPaths('chess')).toEqual(['/chess/entrainement', '/chess/reglages'])
    const visitorPaths = getVisibleNavEntries('demo', DOMAIN_NAV.chess.entries).map(navEntryKey)
    expect(visitorPaths).toEqual([
      '/chess',
      '/chess/parties',
      '/chess/ouvertures',
      '/chess/parcours',
    ])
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

  it('uses the hub card vocabulary in the navbar marker', () => {
    expect(shellModeLabel(DOMAINS.rift, 'demo')).toBe('PUBLIC')
    expect(shellModeLabel(DOMAINS.chess, 'demo')).toBe('PUBLIC')
    expect(shellModeLabel(DOMAINS.home, 'demo')).toBe('DÉMO')
    expect(shellModeLabel(null, 'demo')).toBe('VISITEUR')
    expect(shellModeLabel(DOMAINS.rift, 'admin')).toBe('ADMIN')
    expect(shellModeLabel(null, 'admin')).toBe('ADMIN')
  })

  it('shows the persistent demo badge on Finance and Maison only', () => {
    expect(isDemoBadgeDomain('finance')).toBe(true)
    expect(isDemoBadgeDomain('home')).toBe(true)
    expect(isDemoBadgeDomain('rift')).toBe(false)
    expect(isDemoBadgeDomain('chess')).toBe(false)
    expect(isDemoBadgeDomain(null)).toBe(false)
  })
})
