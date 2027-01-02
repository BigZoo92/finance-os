import {
  BankPixelIcon,
  ChartLinePixelIcon,
  ChartNetworkPixelIcon,
  CoinsPixelIcon,
  CommentPixelIcon,
  FlagPixelIcon,
  HashtagPixelIcon,
  HomePixelIcon,
  LinkPixelIcon,
  NotebookPixelIcon,
  ReceiptPixelIcon,
  RefreshPixelIcon,
  RobotPixelIcon,
  TrendingPixelIcon,
} from '@finance-os/ui/icons/pixel'
import type { IconComponent } from '@finance-os/ui/icons/types'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { FlaskIcon } from '@phosphor-icons/react/dist/csr/Flask'
import { HeartbeatIcon } from '@phosphor-icons/react/dist/csr/Heartbeat'
import type { AuthViewState } from '@/features/auth-view-state'

/**
 * Finance domain navigation registry (Command Pixel). The shell picks the navigation of the
 * current domain from `src/domains/nav.ts`; the Finance cockpit lives at `/finance` and `/`
 * is the BigZoo-OS hub.
 *
 * Desktop: Cockpit, Argent (dropdown), IA (dropdown), Radar, Ops (dropdown,
 * Admin only), per `.design/command-pixel-v1/ROUTE_MAP.md`. Social
 * Intelligence is a separate canonical screen in the Radar product area:
 * reached from Radar, the command palette and the mobile Plus drawer.
 * Mobile: Cockpit, Dépenses, Patrimoine, Advisor, Plus.
 *
 * Nav visibility is NOT a security boundary: pages keep their own
 * demo/admin handling.
 */

export type NavLink = {
  to: string
  label: string
  /**
   * Pixel Icon by default; Phosphor only where the pixel set has no clear
   * metaphor. See the `finance-os-icon-system` skill before changing one.
   */
  icon: IconComponent
  /** Very short functional description (dropdowns, drawer, palette). */
  description: string
  /** Admin-only links are hidden in demo/pending nav. */
  adminOnly?: boolean
  /** Palette search keywords. */
  keywords?: string
  /** Extra route prefixes that keep this top-level link active. */
  activeFor?: string[]
}

export type NavGroupId = 'argent' | 'ia' | 'ops'

export type NavEntry =
  | {
      kind: 'link'
      link: NavLink
      /** Canonical screens of the same product area, outside the navbar. */
      related?: NavLink[]
    }
  | {
      kind: 'group'
      id: NavGroupId
      label: string
      adminOnly?: boolean
      items: NavLink[]
    }

const COCKPIT: NavLink = {
  to: '/finance',
  label: 'Cockpit',
  icon: HomePixelIcon,
  description: 'Vue quotidienne',
  keywords: 'accueil home dashboard vue ensemble quotidien cockpit',
}

const DEPENSES: NavLink = {
  to: '/depenses',
  label: 'Dépenses',
  icon: ReceiptPixelIcon,
  description: "Comprendre où part l'argent",
  keywords: 'transactions budgets cashflow revenus depenses',
}

const PATRIMOINE: NavLink = {
  to: '/patrimoine',
  label: 'Patrimoine',
  icon: BankPixelIcon,
  description: 'Vue globale des actifs',
  keywords: 'actifs soldes assets wealth comptes patrimoine',
}

const INVESTISSEMENTS: NavLink = {
  to: '/investissements',
  label: 'Investissements',
  icon: TrendingPixelIcon,
  description: 'Positions et performance',
  keywords: 'positions portfolio bourse invest ibkr binance decision recommandations',
}

const OBJECTIFS: NavLink = {
  to: '/objectifs',
  label: 'Objectifs',
  icon: FlagPixelIcon,
  description: 'Suivre les objectifs financiers',
  keywords: 'goals épargne cibles progression objectifs',
}

const ADVISOR: NavLink = {
  to: '/ia',
  label: 'Advisor',
  icon: RobotPixelIcon,
  description: 'Décision en cours et historique',
  keywords: 'advisor ia brief recommandations conseils plan investissement historique',
}

const CHAT: NavLink = {
  to: '/ia/chat',
  label: 'Chat',
  icon: CommentPixelIcon,
  description: 'Questions et réponses',
  keywords: 'chat conversation question reponse dialogue',
}

const MEMOIRE: NavLink = {
  to: '/ia/memoire',
  label: 'Mémoire',
  icon: NotebookPixelIcon,
  description: 'Concepts et relations',
  keywords: 'memoire connaissances contexte graphe',
}

const SOCIAL_INTELLIGENCE: NavLink = {
  to: '/social-intelligence',
  label: 'Social Intelligence',
  icon: HashtagPixelIcon,
  description: 'Sources et comptes suivis',
  keywords: 'social intelligence sources x twitter bluesky comptes',
}

const RADAR: NavLink = {
  to: '/radar',
  label: 'Radar',
  icon: ChartLinePixelIcon,
  description: 'Marchés, signaux et événements',
  keywords: 'radar signaux marches macro watchlist evenements actualites',
  activeFor: [SOCIAL_INTELLIGENCE.to],
}

const ORCHESTRATION: NavLink = {
  to: '/orchestration',
  label: 'Orchestration',
  icon: RefreshPixelIcon,
  description: 'Jobs et relances',
  adminOnly: true,
  keywords: 'refresh daily intelligence cron jobs ops orchestration sync admin',
}

const COUTS: NavLink = {
  to: '/couts',
  label: 'Coûts',
  icon: CoinsPixelIcon,
  description: "Coûts d'exploitation",
  adminOnly: true,
  keywords: 'tokens couts budget modeles llm usage abonnements admin',
}

const INTEGRATIONS: NavLink = {
  to: '/integrations',
  label: 'Intégrations',
  icon: LinkPixelIcon,
  description: 'Connexions et synchronisation',
  adminOnly: true,
  keywords: 'powens sync banque connexion provider ibkr binance admin',
}

const SANTE: NavLink = {
  to: '/sante',
  label: 'Santé',
  icon: HeartbeatIcon,
  description: 'État du système',
  adminOnly: true,
  keywords: 'health diagnostics systeme fraicheur valorisation admin',
}

/** Primary desktop navigation, in canonical order. */
export const NAV_ENTRIES: NavEntry[] = [
  { kind: 'link', link: COCKPIT },
  {
    kind: 'group',
    id: 'argent',
    label: 'Argent',
    items: [DEPENSES, PATRIMOINE, INVESTISSEMENTS, OBJECTIFS],
  },
  {
    kind: 'group',
    id: 'ia',
    label: 'IA',
    items: [ADVISOR, CHAT, MEMOIRE],
  },
  { kind: 'link', link: RADAR, related: [SOCIAL_INTELLIGENCE] },
  {
    kind: 'group',
    id: 'ops',
    label: 'Ops',
    adminOnly: true,
    items: [ORCHESTRATION, COUTS, INTEGRATIONS, SANTE],
  },
]

/**
 * Live routes outside the canonical primary navigation. Reachable through
 * the command palette until their page phases decide their final home.
 */
export const SECONDARY_LINKS: NavLink[] = [
  {
    // Read-only household graph, also reached from the Investments decision sub-navigation.
    to: '/investissements/graphe',
    label: 'Graphe du foyer',
    icon: ChartNetworkPixelIcon,
    description: 'Exposition et historique',
    keywords: 'graphe foyer temporel exposition plateformes risque historique connu entites',
  },
  {
    // Research isolated from decisions; readable in demo, writes are Admin-only on the page.
    to: '/ia/laboratoire',
    label: 'Laboratoire',
    icon: FlaskIcon,
    description: 'Hypothèses et thèses',
    keywords: 'laboratoire recherche hypotheses theses calibration brier opportunites',
  },
  {
    // Creative Lab: isolated experiments, demo fixtures in demo, read-only data in admin.
    to: '/lab',
    label: 'Creative Lab',
    icon: ArrowsClockwiseIcon,
    description: 'Rythme des flux',
    keywords: 'lab creative experimentation spirale recurrence rythme flux cycle mois semaine',
  },
  {
    to: '/ia/trading-lab',
    label: 'Trading Lab',
    icon: FlaskIcon,
    description: 'Recherche papier',
    adminOnly: true,
    keywords: 'trading lab papier paper backtest recherche strategies admin',
  },
]

/** Mobile bottom tabs, canonical order. The fifth tab is Plus (drawer). */
export const MOBILE_TABS: NavLink[] = [COCKPIT, DEPENSES, PATRIMOINE, ADVISOR]

export type MobileDrawerSection = {
  id: string
  label: string
  items: NavLink[]
}

/** Mobile Plus drawer sections, per the canonical route map handoff. */
export const MOBILE_DRAWER_SECTIONS: MobileDrawerSection[] = [
  { id: 'argent', label: 'Argent', items: [INVESTISSEMENTS, OBJECTIFS] },
  { id: 'ia', label: 'IA', items: [CHAT, MEMOIRE] },
  { id: 'radar', label: 'Radar', items: [RADAR, SOCIAL_INTELLIGENCE] },
  { id: 'ops', label: 'Ops', items: [ORCHESTRATION, COUTS, INTEGRATIONS, SANTE] },
]

export const isNavLinkVisible = (link: NavLink, authViewState: AuthViewState): boolean =>
  !link.adminOnly || authViewState === 'admin'

export const isNavEntryVisible = (entry: NavEntry, authViewState: AuthViewState): boolean => {
  if (entry.kind === 'link') return isNavLinkVisible(entry.link, authViewState)
  if (entry.adminOnly && authViewState !== 'admin') return false
  return entry.items.some(item => isNavLinkVisible(item, authViewState))
}

/** Visible primary entries, with group items filtered per auth state. */
export const getVisibleNavEntries = (
  authViewState: AuthViewState,
  entries: readonly NavEntry[] = NAV_ENTRIES
): NavEntry[] =>
  entries
    .filter(entry => isNavEntryVisible(entry, authViewState))
    .map(entry =>
      entry.kind === 'group'
        ? { ...entry, items: entry.items.filter(item => isNavLinkVisible(item, authViewState)) }
        : entry
    )

/** Visible mobile drawer sections for the Plus drawer. */
export const getVisibleDrawerSections = (
  authViewState: AuthViewState,
  sections: readonly MobileDrawerSection[] = MOBILE_DRAWER_SECTIONS
): MobileDrawerSection[] =>
  sections
    .map(section => ({
      ...section,
      items: section.items.filter(item => isNavLinkVisible(item, authViewState)),
    }))
    .filter(section => section.items.length > 0)

/** Every visible destination (primary, related and secondary) for the palette. */
export const getPaletteLinks = (authViewState: AuthViewState): NavLink[] => {
  const primary = NAV_ENTRIES.flatMap(entry =>
    entry.kind === 'link' ? [entry.link, ...(entry.related ?? [])] : entry.items
  )
  return [...primary, ...SECONDARY_LINKS].filter(link => isNavLinkVisible(link, authViewState))
}

/**
 * Canonical active-route matcher.
 *
 * `/` and `/ia` are exact (Advisor must not activate for `/ia/chat` or
 * `/ia/couts`); every other destination matches itself and its children.
 */
export const isRouteActive = (pathname: string, to: string): boolean => {
  if (to === '/' || to === '/ia') return pathname === to
  return pathname === to || pathname.startsWith(`${to}/`)
}

/** A top-level link is active for its own route and its related screens. */
export const isNavLinkActive = (pathname: string, link: NavLink): boolean =>
  isRouteActive(pathname, link.to) ||
  (link.activeFor ?? []).some(prefix => isRouteActive(pathname, prefix))

/** Length of the longest destination of `link` that matches `pathname`, 0 when none does. */
const matchLength = (pathname: string, link: NavLink): number =>
  [link.to, ...(link.activeFor ?? [])].reduce(
    (best, to) => (isRouteActive(pathname, to) && to.length > best ? to.length : best),
    0
  )

/**
 * The single current candidate: the longest matching destination wins. A domain overview
 * (`/rift`) prefixes every section of its domain, so a plain prefix match marked it current
 * next to the real section (two underlines). `null` when nothing matches.
 */
export const pickActive = <K>(
  pathname: string,
  candidates: ReadonlyArray<{ key: K; links: readonly NavLink[] }>
): K | null => {
  let winner: K | null = null
  let best = 0
  for (const candidate of candidates) {
    for (const link of candidate.links) {
      const length = matchLength(pathname, link)
      if (length > best) {
        best = length
        winner = candidate.key
      }
    }
  }
  return winner
}

/**
 * The shell sets `aria-current` itself. By default the router also marks every parent of the
 * route, so `/rift/parties` would announce two current pages.
 */
export const EXACT_LINK = { exact: true } as const

/** Navbar entry key: the link destination or the group id. */
export const navEntryKey = (entry: NavEntry): string =>
  entry.kind === 'link' ? entry.link.to : entry.id

/** The current navbar entry (one at most), by longest match over links and group items. */
export const activeNavEntryKey = (pathname: string, entries: readonly NavEntry[]) =>
  pickActive(
    pathname,
    entries.map(entry => ({
      key: navEntryKey(entry),
      links: entry.kind === 'link' ? [entry.link] : entry.items,
    }))
  )

/** A group is active when one of its (visible or not) items is active. */
export const isGroupActive = (
  pathname: string,
  entry: Extract<NavEntry, { kind: 'group' }>
): boolean => entry.items.some(item => isRouteActive(pathname, item.to))
