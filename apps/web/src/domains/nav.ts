/**
 * BigZoo-OS per-domain navigation (platform owned, contract v1 §6).
 *
 * The shell reads the navigation of the current route's domain: Finance keeps its canonical
 * groups from `components/shell/nav-items.ts`; Maison has its base page only; RIFT//OS and
 * CHESS LAB list their sections (the same paths as their in-page section bars). Domain owners
 * request new entries from the platform owner. Visibility here is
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

/** A domain section page: the domain icon, a short description and palette keywords. */
const sectionLink = (
  domain: DomainId,
  to: string,
  label: string,
  description: string,
  extra: Partial<Pick<NavLink, 'adminOnly' | 'keywords'>> = {}
): NavLink => ({
  to,
  label,
  icon: DOMAIN_ICONS[domain],
  description,
  keywords: `${DOMAIN_KEYWORDS[domain]} ${extra.keywords ?? ''}`.trim(),
  ...(extra.adminOnly ? { adminOnly: true } : {}),
})

/**
 * Récit first, then every page as a plain navbar link; the drawer groups them as « Archive ».
 * Mobile tabs never list owner pages: they are not filtered by auth state.
 */
const storyNav = (domain: DomainId, pages: NavLink[], mobileTabs: NavLink[]): DomainNav => {
  const overview: NavLink = { ...DOMAIN_LINKS[domain], label: 'Récit' }
  return {
    entries: [overview, ...pages].map(link => ({ kind: 'link' as const, link })),
    mobileTabs: [overview, ...mobileTabs],
    drawerSections: [{ id: `${domain}-archive`, label: 'Archive', items: pages }],
    secondary: [],
  }
}

const rift = (
  to: string,
  label: string,
  description: string,
  extra?: Parameters<typeof sectionLink>[4]
) => sectionLink('rift', to, label, description, extra)
const RIFT_PARTIES = rift('/rift/parties', 'Parties', 'Historique et timelines', {
  keywords: 'matchs',
})
const RIFT_RECORDS = rift('/rift/records', 'Records', 'Bilan de l’année et records')
const RIFT_REGLAGES = rift('/rift/reglages', 'Réglages', 'Compte suivi et publication', {
  keywords: 'parametres',
})

const RIFT_NAV = storyNav(
  'rift',
  [
    RIFT_PARTIES,
    RIFT_RECORDS,
    rift('/rift/duo', 'Duo', 'Parties avec un partenaire', { adminOnly: true }),
    RIFT_REGLAGES,
    rift('/rift/legal', 'Mentions', 'Avis Riot et confidentialité', { keywords: 'legal riot' }),
  ],
  [RIFT_PARTIES, RIFT_RECORDS, RIFT_REGLAGES]
)

const chess = (
  to: string,
  label: string,
  description: string,
  extra?: Parameters<typeof sectionLink>[4]
) => sectionLink('chess', to, label, description, extra)
const CHESS_PARTIES = chess('/chess/parties', 'Parties', 'Parties analysées', { keywords: 'games' })
const CHESS_OUVERTURES = chess('/chess/ouvertures', 'Ouvertures', 'Répertoire complet')
const CHESS_PARCOURS = chess('/chess/parcours', 'Mois par mois', 'Bilan de chaque mois')

const CHESS_NAV = storyNav(
  'chess',
  [
    CHESS_PARTIES,
    CHESS_OUVERTURES,
    CHESS_PARCOURS,
    chess('/chess/entrainement', 'Entraînement', 'Positions à rejouer', { adminOnly: true }),
    chess('/chess/reglages', 'Réglages', 'Compte et import', {
      adminOnly: true,
      keywords: 'parametres',
    }),
  ],
  [CHESS_PARTIES, CHESS_OUVERTURES, CHESS_PARCOURS]
)

export const DOMAIN_NAV: Readonly<Record<DomainId, DomainNav>> = {
  finance: {
    entries: NAV_ENTRIES,
    mobileTabs: MOBILE_TABS,
    drawerSections: MOBILE_DRAWER_SECTIONS,
    secondary: SECONDARY_LINKS,
  },
  home: baseOnlyNav('home'),
  rift: RIFT_NAV,
  chess: CHESS_NAV,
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
