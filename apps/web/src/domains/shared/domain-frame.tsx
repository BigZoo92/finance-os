/**
 * Shared domain frame and section navigation (BigZoo-OS). RIFT//OS and CHESS LAB each grew the
 * same frame (gutters, accent eyebrow, independence notice, underlined section row); this is
 * the shared version so a domain only passes its content. Nothing migrates here automatically:
 * each domain owner adopts it in their own change.
 *
 * ```tsx
 * <DomainFrame
 *   domain="chess"
 *   eyebrow={{ label: 'CHESS LAB', to: '/chess' }}
 *   heading="Ouvertures"                          // optional h1
 *   badge={<ProvenanceBadge provenance="public" />} // optional, next to the heading
 *   notice="Laboratoire indépendant, sans lien avec Chess.com."
 *   sections={{ label: 'Sections CHESS LAB', items: CHESS_SECTIONS, base: '/chess' }}
 *   immersive={layout === 'immersive'}             // clears the floating navbars
 *   footer={<RiotNotice />}                       // optional
 * >
 *   {page}
 * </DomainFrame>
 * ```
 *
 * `SectionNav` is usable alone. It marks exactly one current section (longest matching path,
 * the base path only on itself), and keeps the current tab in view on a narrow screen by
 * scrolling the row only, never the page.
 */
import { css, cx } from '@finance-os/styled-system/css'
import { Link, useRouterState } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import type { DomainId } from '../registry'

export type DomainSection = { readonly to: string; readonly label: string }

/**
 * The current section: the longest path that matches, so a detail page (`/rift/parties/42`)
 * keeps its section. `base` (the domain overview) matches only itself, never its children.
 */
export const activeSectionTo = (
  pathname: string,
  sections: readonly DomainSection[],
  base: string
): string | null => {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  let best: string | null = null
  for (const { to } of sections) {
    const match = to === base ? path === to : path === to || path.startsWith(`${to}/`)
    if (match && (best === null || to.length > best.length)) best = to
  }
  return best
}

/**
 * Keeps the current tab visible in a horizontally scrolling row: scrolls the row only and
 * without animation (`scrollIntoView` would also scroll the page when the row is off screen).
 */
export const revealInRow = (element: HTMLElement | null) => {
  const row = element?.parentElement
  if (!element || !row || row.scrollWidth <= row.clientWidth) return
  const tab = element.getBoundingClientRect()
  const visible = row.getBoundingClientRect()
  // A small inset shows that the row continues past the revealed tab.
  const inset = 24
  if (tab.left < visible.left) row.scrollLeft += tab.left - visible.left - inset
  else if (tab.right > visible.right) row.scrollLeft += tab.right - visible.right + inset
}

const sectionRow = css({
  display: 'flex',
  gap: '1',
  overflowX: 'auto',
  overscrollBehaviorX: 'contain',
  scrollbarWidth: 'none',
  '&::-webkit-scrollbar': { display: 'none' },
  borderBottomWidth: '1px',
  borderColor: 'border/60',
  // The row bleeds to the screen edge on a phone so a cut tab reads as "more to the right".
  mx: { base: '-4', md: '0' },
  px: { base: '3', md: '0' },
})

const sectionLink = css({
  flexShrink: '0',
  display: 'inline-flex',
  alignItems: 'center',
  minH: '11',
  px: '3',
  whiteSpace: 'nowrap',
  textStyle: 'sm',
  color: 'muted.foreground',
  borderBottomWidth: '2px',
  borderColor: 'transparent',
  mb: '-1px',
  touchAction: 'manipulation',
  WebkitTapHighlightColor: 'transparent',
  transitionProperty: 'color, border-color',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  outlineStyle: 'none',
  _hover: { color: 'foreground' },
  _active: { color: 'foreground' },
  _focusVisible: {
    boxShadow: 'inset 0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)',
  },
  '&[aria-current=page]': {
    color: 'foreground',
    fontWeight: 'medium',
    borderColor: 'domain.accent',
  },
})

export function SectionNav({
  label,
  items,
  base,
}: {
  /** Accessible name of the navigation landmark, e.g. `Sections RIFT//OS`. */
  label: string
  items: readonly DomainSection[]
  /** The domain overview path, current only on itself. */
  base: string
}) {
  const pathname = useRouterState({ select: state => state.location.pathname })
  const current = activeSectionTo(pathname, items, base)
  return (
    <nav aria-label={label} className={sectionRow}>
      {items.map(item => (
        <Link
          key={item.to}
          to={item.to}
          className={sectionLink}
          // The frame decides the single current section; the router's own prefix matching
          // would also mark the overview on every page.
          activeOptions={{ exact: true }}
          {...(item.to === current ? { 'aria-current': 'page' as const, ref: revealInRow } : {})}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  )
}

const frameRoot = css({
  display: 'grid',
  gap: '6',
  minW: '0',
  maxW: '6xl',
  mx: 'auto',
  w: 'full',
  px: { base: '4', md: '8' },
  py: { base: '6', md: '10' },
  // Native controls (range, checkbox) follow the domain accent like the shared controls.
  accentColor: 'domain.accent',
})

/** Clears the floating navbars of an immersive route (desktop bar, mobile top row and tabs). */
const immersiveRoot = css({
  pt: { base: 'calc(max(0.5rem, env(safe-area-inset-top)) + 4rem)', lg: '28' },
  pb: { base: '28', lg: '14' },
})

const eyebrowLink = css({
  justifySelf: 'start',
  display: 'inline-flex',
  alignItems: 'center',
  minH: '6',
  textStyle: 'eyebrow',
  letterSpacing: '0.18em',
  color: 'domain.accent',
  _hover: { color: 'foreground' },
  _focusVisible: { outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '2px' },
})

const headingRow = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-end',
  justifyContent: 'space-between',
  gap: '3',
})

const headingText = css({
  fontSize: { base: '3xl', md: '5xl' },
  fontWeight: 'medium',
  letterSpacing: '-0.02em',
  lineHeight: '1',
  textWrap: 'balance',
})

export function DomainFrame({
  domain,
  eyebrow,
  heading,
  badge,
  notice,
  sections,
  immersive = false,
  footer,
  children,
}: {
  domain: DomainId
  /** The domain name, linking to its overview. */
  eyebrow: { label: string; to: string }
  heading?: ReactNode
  badge?: ReactNode
  /** One short line, e.g. the independence notice. */
  notice?: ReactNode
  sections?: { label: string; items: readonly DomainSection[]; base: string }
  immersive?: boolean
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <div className={cx(frameRoot, immersive && immersiveRoot)} data-domain={domain}>
      <header className={css({ display: 'grid', gap: '2' })}>
        <Link to={eyebrow.to} className={eyebrowLink}>
          {eyebrow.label}
        </Link>
        {heading || badge ? (
          <div className={headingRow}>
            {heading ? <h1 className={headingText}>{heading}</h1> : null}
            {badge}
          </div>
        ) : null}
        {notice ? (
          <p className={css({ textStyle: 'xs', color: 'muted.foreground' })}>{notice}</p>
        ) : null}
      </header>
      {sections ? (
        <SectionNav label={sections.label} items={sections.items} base={sections.base} />
      ) : null}
      <div className={css({ minW: '0', display: 'grid', gap: '8' })}>{children}</div>
      {footer ? (
        <footer
          className={css({
            borderTopWidth: '1px',
            borderColor: 'border/60',
            pt: '4',
            textStyle: 'xs',
            color: 'muted.foreground',
          })}
        >
          {footer}
        </footer>
      ) : null}
    </div>
  )
}
