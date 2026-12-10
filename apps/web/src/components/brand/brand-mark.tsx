/**
 * BrandMark — BigZoo-OS signature mark, Command Pixel form: a framed low-radius icon tile
 * holding four pixels, one per domain (Finance, Maison, RIFT//OS, CHESS LAB), each lit by its
 * own `[data-domain]` accent. Inside a domain the current pixel stays lit and the others dim.
 * Decorative: the accessible name comes from the adjacent "BigZoo-OS" label in the shell.
 */
import { cva, cx } from '@finance-os/styled-system/css'
import { DOMAIN_IDS, type DomainId } from '@/domains/registry'

type BrandMarkProps = {
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
  /** Current domain: its pixel stays lit, the three others dim. `null` lights all four. */
  domain?: DomainId | null
  /** Legacy prop kept for API compatibility; the canonical mark has no halo. */
  halo?: boolean
}

const brandTile = cva({
  base: {
    display: 'inline-grid',
    gridTemplateColumns: 'repeat(2, auto)',
    placeContent: 'center',
    borderWidth: '1px',
    borderColor: 'foreground/16',
    bg: 'foreground/4',
  },
  variants: {
    size: {
      sm: { h: '6', w: '6', rounded: 'tile', gap: '2px' },
      md: { h: '26px', w: '26px', rounded: 'iconTile', gap: '2px' },
      lg: { h: '11', w: '11', rounded: 'dropdown', gap: '3px' },
      xl: { h: '16', w: '16', rounded: 'surface', gap: '4px' },
    },
  },
})

const brandPixel = cva({
  base: {
    bg: 'domain.accent',
    transitionProperty: 'opacity',
    transitionDuration: 'normal',
    transitionTimingFunction: 'outQuart',
  },
  variants: {
    size: {
      sm: { h: '6px', w: '6px', rounded: '1px' },
      md: { h: '7px', w: '7px', rounded: '1.5px' },
      lg: { h: '3', w: '3', rounded: '2px' },
      xl: { h: '4', w: '4', rounded: '3px' },
    },
    dimmed: {
      true: { opacity: '0.28' },
      false: { opacity: '1' },
    },
  },
})

export function BrandMark({ size = 'md', className, domain = null }: BrandMarkProps) {
  return (
    <span aria-hidden="true" className={cx(brandTile({ size }), className)}>
      {DOMAIN_IDS.map(id => (
        <span
          key={id}
          data-domain={id}
          className={brandPixel({ size, dimmed: domain !== null && domain !== id })}
        />
      ))}
    </span>
  )
}

export default BrandMark
