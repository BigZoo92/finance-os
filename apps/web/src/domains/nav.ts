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
  type NavGroupId,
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

type SectionGroup = { id: NavGroupId; label: string; items: NavLink[] }

/** Overview link, grouped sections in the navbar and the drawer, four mobile tabs. */
const sectionedNav = (
  domain: DomainId,
  groups: SectionGroup[],
  mobileTabs: NavLink[],
  secondary: NavLink[]
): DomainNav => {
  const overview: NavLink = { ...DOMAIN_LINKS[domain], label: 'Vue d’ensemble' }
  return {
    entries: [
      { kind: 'link', link: overview },
      ...groups.map(group => ({ kind: 'group' as const, ...group })),
    ],
    mobileTabs: [overview, ...mobileTabs],
    drawerSections: groups.map(({ id, label, items }) => ({ id, label, items })),
    secondary,
  }
}

const rift = (to: string, label: string, description: string, keywords?: string) =>
  sectionLink('rift', to, label, description, keywords ? { keywords } : {})
const RIFT_PARTIES = rift('/rift/parties', 'Parties', 'Historique et timelines', 'matchs')
const RIFT_CHAMPIONS = rift('/rift/champions', 'Champions', 'Pool et maîtrise', 'pool')
const RIFT_IDENTITE = rift('/rift/identite', 'Identité', 'Profil de jeu', 'profil adn')

const RIFT_NAV = sectionedNav(
  'rift',
  [
    {
      id: 'rift-joueur',
      label: 'Joueur',
      items: [
        RIFT_IDENTITE,
        RIFT_CHAMPIONS,
        RIFT_PARTIES,
        rift('/rift/progression', 'Progression', 'Quêtes et paliers', 'quetes rang'),
      ],
    },
    {
      id: 'rift-analyse',
      label: 'Analyse',
      items: [
        rift('/rift/multivers', 'Twin et multivers', 'Scénarios alternatifs', 'twin'),
        rift('/rift/meta', 'Méta', 'Patchs et tendances', 'patch'),
        rift('/rift/decouvertes', 'Découvertes', 'Signaux notables'),
        rift('/rift/lab', 'Lab', 'Expériences'),
      ],
    },
    {
      id: 'rift-galerie',
      label: 'Galerie',
      items: [
        rift('/rift/musee', 'Musée', 'Records et souvenirs', 'records'),
        rift('/rift/infini', 'Infinite Rift', 'Vue immersive', 'immersif 3d'),
      ],
    },
  ],
  [RIFT_PARTIES, RIFT_CHAMPIONS, RIFT_IDENTITE],
  [
    rift('/rift/reglages', 'Réglages', 'Compte suivi et publication', 'parametres'),
    rift('/rift/legal', 'Mentions', 'Avis Riot et confidentialité', 'legal riot'),
  ]
)

const chess = (to: string, label: string, description: string, keywords?: string) =>
  sectionLink('chess', to, label, description, keywords ? { keywords } : {})
const CHESS_PARTIES = chess('/chess/parties', 'Parties', 'Parties analysées', 'games')
const CHESS_OUVERTURES = chess('/chess/ouvertures', 'Ouvertures', 'Répertoire et espérance')
const CHESS_ENTRAINEMENT = chess('/chess/entrainement', 'Entraînement', 'Positions à rejouer')

const CHESS_NAV = sectionedNav(
  'chess',
  [
    {
      id: 'chess-joueur',
      label: 'Joueur',
      items: [
        chess('/chess/identite', 'Identité', 'Dimensions du style', 'style adn'),
        chess('/chess/mind-lab', 'Mind Lab', 'Temps et endurance', 'pendule'),
        chess('/chess/parcours', 'Parcours', 'Jalons'),
      ],
    },
    {
      id: 'chess-jeu',
      label: 'Jeu',
      items: [
        CHESS_PARTIES,
        CHESS_OUVERTURES,
        chess('/chess/finales', 'Finales', 'Familles de finales'),
        chess('/chess/jumeau', 'Jumeau', 'Positions semblables', 'similaires twin'),
        CHESS_ENTRAINEMENT,
      ],
    },
    {
      id: 'chess-explorer',
      label: 'Explorer',
      items: [
        chess('/chess/espace', 'Espace', 'Ghost Board'),
        chess('/chess/decouvertes', 'Découvertes', 'Laboratoire de recherche'),
        chess('/chess/galerie', 'Galerie', 'Hall of Glory'),
      ],
    },
  ],
  [CHESS_PARTIES, CHESS_OUVERTURES, CHESS_ENTRAINEMENT],
  [
    sectionLink('chess', '/chess/reglages', 'Réglages', 'Compte et import', {
      adminOnly: true,
      keywords: 'parametres',
    }),
  ]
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
