/**
 * BigZoo-OS per-domain navigation (platform owned, contract v1 §6).
 *
 * The shell reads the navigation of the current route's domain: Finance keeps its canonical
 * groups from `components/shell/nav-items.ts`; Maison, RIFT//OS and CHESS LAB start with their
 * base link. Domain owners request new entries from the platform owner. Visibility here is
 * never a security boundary: the API derives the access scope from the session.
 */
import { GridPixelIcon, StarPixelIcon, WalletPixelIcon } from '@finance-os/ui/icons/pixel'
import type { IconComponent } from '@finance-os/ui/icons/types'
import { HorseIcon } from '@phosphor-icons/react/dist/csr/Horse'
import { HouseLineIcon } from '@phosphor-icons/react/dist/csr/HouseLine'
import {
  MOBILE_DRAWER_SECTIONS,
  MOBILE_TABS,
  type MobileDrawerSection,
  NAV_ENTRIES,
  type NavEntry,
  type NavLink,
  SECONDARY_LINKS,
} from '@/components/shell/nav-items'
import { DOMAIN_LIST, type DomainId } from './registry'

export type DomainNav = {
  /** Desktop navbar entries, after the domain switcher. */
  entries: NavEntry[]
  /** Mobile bottom tabs (at most four; Plus is always the fifth). */
  mobileTabs: NavLink[]
  /** Mobile Plus drawer sections, after the Univers section. */
  drawerSections: MobileDrawerSection[]
  /** Destinations reached from the command palette only. */
  secondary: NavLink[]
}

/** Pixel Icon first, Phosphor where the pixel set has no metaphor (finance-os-icon-system). */
export const DOMAIN_ICONS: Readonly<Record<DomainId, IconComponent>> = {
  finance: WalletPixelIcon,
  home: HouseLineIcon,
  rift: StarPixelIcon,
  chess: HorseIcon,
}

const DOMAIN_KEYWORDS: Readonly<Record<DomainId, string>> = {
  finance: 'finance argent banque comptes budget cockpit',
  home: 'maison energie electricite enedis consommation linky',
  rift: 'rift league of legends lol match observatoire',
  chess: 'chess echecs parties ouvertures entrainement',
}

/** The hub at `/`. */
export const HUB_LINK: NavLink = {
  to: '/',
  label: 'Accueil',
  icon: GridPixelIcon,
  description: 'Les quatre univers',
  keywords: 'hub accueil bigzoo univers domaines atlas',
}

/** Entry link of each domain (switcher, palette, hub). */
export const DOMAIN_LINKS: Readonly<Record<DomainId, NavLink>> = Object.fromEntries(
  DOMAIN_LIST.map(domain => [
    domain.id,
    {
      to: domain.basePath,
      label: domain.label,
      icon: DOMAIN_ICONS[domain.id],
      description: domain.description,
      keywords: DOMAIN_KEYWORDS[domain.id],
    },
  ])
) as Record<DomainId, NavLink>

/** Sub-navigation of a domain that only has its base page so far. */
const baseOnlyNav = (domain: DomainId): DomainNav => {
  const overview: NavLink = { ...DOMAIN_LINKS[domain], label: 'Vue d’ensemble' }
  return {
    entries: [{ kind: 'link', link: overview }],
    mobileTabs: [overview],
    drawerSections: [],
    secondary: [],
  }
}

export const DOMAIN_NAV: Readonly<Record<DomainId, DomainNav>> = {
  finance: {
    entries: NAV_ENTRIES,
    mobileTabs: MOBILE_TABS,
    drawerSections: MOBILE_DRAWER_SECTIONS,
    secondary: SECONDARY_LINKS,
  },
  home: baseOnlyNav('home'),
  rift: baseOnlyNav('rift'),
  chess: baseOnlyNav('chess'),
}

/** The hub has no sub-navigation of its own: its tabs are the four domains. */
export const HUB_NAV: DomainNav = {
  entries: [],
  mobileTabs: DOMAIN_LIST.map(domain => DOMAIN_LINKS[domain.id]),
  drawerSections: [],
  secondary: [],
}

export const getDomainNav = (domain: DomainId | null): DomainNav =>
  domain ? DOMAIN_NAV[domain] : HUB_NAV

/** Hub plus the four domains, in canonical order (switcher, Univers drawer section). */
export const UNIVERSE_LINKS: readonly NavLink[] = [
  HUB_LINK,
  ...DOMAIN_LIST.map(domain => DOMAIN_LINKS[domain.id]),
]
