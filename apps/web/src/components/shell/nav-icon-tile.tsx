/**
 * NavIconTile — canonical framed icon tile used across navigation surfaces
 * (dropdown items, universe switcher, command palette, mobile tabs, drawer rows). Low radius,
 * thin warm frame, canvas background.
 *
 * Sizes keep the 24 px pixel grid readable: `md` draws the glyph at its native 24 px in a
 * 40 px tile (menus, drawer, palette), `sm` draws it at 20 px in a 32 px tile (mobile tabs,
 * where the label sits under the tile).
 */
import { css, cva, cx } from '@finance-os/styled-system/css'
import type { IconComponent } from '@finance-os/ui/icons/types'

type NavIconTileProps = {
  icon: IconComponent
  size?: 'sm' | 'md'
  /** Active tiles take the domain accent frame and tint. */
  active?: boolean
  className?: string
}

const GLYPH_SIZE = { sm: 20, md: 24 } as const

const navIconTile = cva({
  base: {
    display: 'grid',
    flexShrink: '0',
    placeItems: 'center',
    borderWidth: '1px',
    transitionProperty: 'color, background-color, border-color',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
  },
  variants: {
    size: {
      sm: { h: '8', w: '8', rounded: 'tile' },
      md: { h: '10', w: '10', rounded: 'control' },
    },
    active: {
      true: { borderColor: 'domain.accent', bg: 'domain.accent/12', color: 'domain.accent' },
      false: { borderColor: 'foreground/16', bg: 'background', color: 'foreground/70' },
    },
  },
})

export function NavIconTile({ icon: Icon, size = 'md', active, className }: NavIconTileProps) {
  return (
    <span
      aria-hidden="true"
      className={cx(navIconTile({ size, active: Boolean(active) }), className)}
    >
      <Icon size={GLYPH_SIZE[size]} />
    </span>
  )
}

/**
 * Disclosure caret of the navbar triggers (groups, universe switcher): a drawn icon, never a
 * text glyph, that turns over while its popover is open.
 */
export const navCaret = css({
  flexShrink: '0',
  color: 'foreground/45',
  transitionProperty: 'rotate',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  '[data-state=open] > &': { rotate: '180deg' },
})

export default NavIconTile
