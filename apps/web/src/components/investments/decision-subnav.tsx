/**
 * DecisionSubnav — contextual navigation between the decision surfaces of the Investments area.
 * Not a primary destination: it sits under each page header, and the current page is passed in
 * so the server and the hydrated render mark the same entry.
 */
import { css } from '@finance-os/styled-system/css'
import { Link } from '@tanstack/react-router'

export type DecisionPage =
  | 'decision'
  | 'report'
  | 'performance'
  | 'flash'
  | 'simulation'
  | 'graph'
  | 'settings'

const PAGES: ReadonlyArray<{
  page: DecisionPage
  to:
    | '/investissements'
    | '/investissements/rapport'
    | '/investissements/performance'
    | '/investissements/flash'
    | '/investissements/simulation'
    | '/investissements/graphe'
    | '/investissements/reglages'
  label: string
}> = [
  { page: 'decision', to: '/investissements', label: 'Décision' },
  { page: 'report', to: '/investissements/rapport', label: 'Rapport' },
  { page: 'performance', to: '/investissements/performance', label: 'Performance' },
  { page: 'flash', to: '/investissements/flash', label: 'Flash' },
  { page: 'simulation', to: '/investissements/simulation', label: 'Simulation' },
  { page: 'graph', to: '/investissements/graphe', label: 'Graphe' },
  { page: 'settings', to: '/investissements/reglages', label: 'Réglages' },
]

const list = css({
  display: 'flex',
  gap: '1',
  overflowX: 'auto',
  borderBottomWidth: '1px',
  borderColor: 'border',
  scrollbarWidth: 'none',
  // Phone: the tab row scrolls; a soft right edge says so, and tabs snap into place.
  scrollSnapType: 'x proximity',
  scrollPaddingInline: '4',
  mdDown: { maskImage: 'linear-gradient(90deg, #000 calc(100% - 24px), transparent)' },
})

const link = css({
  display: 'inline-flex',
  minH: '11',
  flexShrink: '0',
  scrollSnapAlign: 'start',
  alignItems: 'center',
  px: '3',
  mb: '-1px',
  borderBottomWidth: '2px',
  borderColor: 'transparent',
  textStyle: 'sm',
  color: 'muted.foreground',
  whiteSpace: 'nowrap',
  outlineStyle: 'none',
  transitionProperty: 'colors',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  _hover: { color: 'foreground' },
  _focusVisible: {
    boxShadow: 'inset 0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)',
  },
  '&[aria-current=page]': { color: 'foreground', fontWeight: 'medium', borderColor: 'primary' },
  _motionReduce: { transitionProperty: 'none' },
  sm: { minH: '10' },
})

// Keeps the current tab visible on a narrow screen: scrolls the tab row only, horizontally and
// without animation. scrollIntoView would also scroll the page when the row is off screen.
const revealCurrent = (element: HTMLAnchorElement | null) => {
  const row = element?.closest('ul')
  if (!element || !row) return
  const tab = element.getBoundingClientRect()
  const visible = row.getBoundingClientRect()
  if (tab.left < visible.left) row.scrollLeft += tab.left - visible.left
  else if (tab.right > visible.right) row.scrollLeft += tab.right - visible.right
}

export function DecisionSubnav({ current }: { current: DecisionPage }) {
  return (
    <nav aria-label="Décisions d’investissement">
      <ul className={list}>
        {PAGES.map(item => (
          <li key={item.page}>
            <Link
              to={item.to}
              className={link}
              // Exact matching: /investissements is a prefix of every sub-page, so a prefix match
              // marked Décision as current on all of them (two active tabs).
              activeOptions={{ exact: true }}
              {...(item.page === current
                ? { 'aria-current': 'page' as const, ref: revealCurrent }
                : {})}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
