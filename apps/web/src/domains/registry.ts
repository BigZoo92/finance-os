/**
 * BigZoo-OS domain registry (contract v1, docs/bigzoo-os/contract.md).
 *
 * The single source for domain identity on the web side: id, name, base path,
 * visitor scope. Domain accents are CSS tokens resolved from `[data-domain]`
 * (packages/styled-system), not values stored here. Visibility in navigation is
 * never a security boundary: the API derives the access scope from the session.
 */

export const DOMAIN_IDS = ['finance', 'home', 'rift', 'chess'] as const

export type DomainId = (typeof DOMAIN_IDS)[number]

/** What a visitor without an owner session sees in this domain. */
export type VisitorScope = 'demo' | 'public'

export type DomainDefinition = {
  id: DomainId
  /** UI name. */
  label: string
  /** Very short functional description (hub, palette). */
  description: string
  basePath: string
  visitorScope: VisitorScope
}

export const DOMAINS: Readonly<Record<DomainId, DomainDefinition>> = {
  finance: {
    id: 'finance',
    label: 'Finance',
    description: 'Comptes, dépenses, patrimoine et décisions',
    basePath: '/finance',
    visitorScope: 'demo',
  },
  home: {
    id: 'home',
    label: 'Maison',
    description: 'Électricité et fiabilité des intégrations',
    basePath: '/maison',
    visitorScope: 'demo',
  },
  rift: {
    id: 'rift',
    label: 'RIFT//OS',
    description: 'Observatoire League of Legends',
    basePath: '/rift',
    visitorScope: 'public',
  },
  chess: {
    id: 'chess',
    label: 'CHESS LAB',
    description: 'Laboratoire d’échecs personnel',
    basePath: '/chess',
    visitorScope: 'public',
  },
}

export const isDomainId = (value: unknown): value is DomainId =>
  typeof value === 'string' && (DOMAIN_IDS as readonly string[]).includes(value)

export type RouteLayout = 'standard' | 'immersive'

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /** Domain that owns the route; drives `[data-domain]` theming in the shell. */
    domain?: DomainId
    /** `immersive` asks the shell for a full-bleed canvas. */
    layout?: RouteLayout
  }
}

/** Domains in canonical order (hub, switcher, palette). */
export const DOMAIN_LIST: readonly DomainDefinition[] = DOMAIN_IDS.map(id => DOMAINS[id])

type RouteChromeMatch = { staticData?: { domain?: DomainId; layout?: RouteLayout } }

/** Domain of the deepest matched route that declares one (the hub and login have none). */
export const resolveRouteDomain = (matches: readonly RouteChromeMatch[]): DomainId | null => {
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const domain = matches[index]?.staticData?.domain
    if (domain) return domain
  }
  return null
}

/** Layout of the deepest matched route that declares one, `standard` otherwise. */
export const resolveRouteLayout = (matches: readonly RouteChromeMatch[]): RouteLayout => {
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const layout = matches[index]?.staticData?.layout
    if (layout) return layout
  }
  return 'standard'
}
