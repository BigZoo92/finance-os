import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MOBILE_TABS, NAV_ENTRIES } from '@/components/shell/nav-items'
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

  it('lists every RIFT//OS and CHESS LAB section once, each a real route of its domain', () => {
    const expected = {
      rift: [
        '/rift',
        '/rift/identite',
        '/rift/champions',
        '/rift/parties',
        '/rift/progression',
        '/rift/multivers',
        '/rift/meta',
        '/rift/decouvertes',
        '/rift/lab',
        '/rift/musee',
        '/rift/infini',
        '/rift/reglages',
        '/rift/legal',
      ],
      chess: [
        '/chess',
        '/chess/identite',
        '/chess/mind-lab',
        '/chess/parcours',
        '/chess/parties',
        '/chess/ouvertures',
        '/chess/finales',
        '/chess/jumeau',
        '/chess/entrainement',
        '/chess/espace',
        '/chess/decouvertes',
        '/chess/galerie',
        '/chess/reglages',
      ],
    }
    for (const domain of ['rift', 'chess'] as const) {
      const paths = linksOf(domain).map(link => link.to)
      expect(new Set(paths).size).toBe(paths.length)
      expect([...paths].sort()).toEqual([...expected[domain]].sort())
      for (const path of paths) expect(routePaths).toContain(path)
      const nav = DOMAIN_NAV[domain]
      expect(nav.entries[0]?.kind === 'link' && nav.entries[0].link.to).toBe(
        DOMAINS[domain].basePath
      )
      expect(nav.mobileTabs.length).toBeLessThanOrEqual(4)
      expect(nav.mobileTabs[0]?.to).toBe(DOMAINS[domain].basePath)
      expect(nav.drawerSections.flatMap(section => section.items).length).toBeGreaterThan(0)
    }
  })

  it('shows CHESS LAB settings to the owner only', () => {
    const owner = linksOf('chess').filter(link => link.adminOnly)
    expect(owner.map(link => link.to)).toEqual(['/chess/reglages'])
    expect(linksOf('rift').some(link => link.adminOnly)).toBe(false)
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
