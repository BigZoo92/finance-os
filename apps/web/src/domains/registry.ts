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
