import { cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import type { DomainId } from '../registry'

/**
 * Pixel glyph of a domain (7 by 7), the rare Command Pixel accent of the hub. Lit pixels take
 * the `domain.accent` of the nearest `[data-domain]`; unlit ones are a faint grid. Decorative.
 */
const GLYPHS: Readonly<Record<DomainId, readonly string[]>> = {
  // Rising bars: the balance over time.
  finance: ['.......', '.....#.', '.....#.', '...#.#.', '...#.#.', '.#.#.#.', '.#.#.#.'],
  // A house with its meter.
  home: ['...#...', '..###..', '.#####.', '.#...#.', '.#.#.#.', '.#.#.#.', '.#####.'],
  // A star with its field: the observatory.
  rift: ['#.....#', '...#...', '..###..', '.#####.', '..###..', '...#...', '#.....#'],
  // A pawn on its base.
  chess: ['...#...', '..###..', '...#...', '..###..', '..###..', '.#####.', '.#####.'],
}

const grid = cva({
  base: { display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', flexShrink: '0' },
  variants: {
    size: {
      sm: { gap: '1px', w: '27px', h: '27px' },
      md: { gap: '2px', w: '54px', h: '54px' },
      lg: { gap: '3px', w: '102px', h: '102px' },
    },
  },
})

const pixel = cva({
  base: {
    rounded: '1px',
    transitionProperty: 'background-color, opacity',
    transitionDuration: 'normal',
    transitionTimingFunction: 'outQuart',
  },
  variants: {
    lit: {
      true: { bg: 'domain.accent' },
      false: { bg: 'foreground/7' },
    },
  },
})

export function DomainGlyph({
  domain,
  size = 'md',
}: {
  domain: DomainId
  size?: 'sm' | 'md' | 'lg'
}) {
  const rows = GLYPHS[domain]
  return (
    <styled.span aria-hidden="true" className={grid({ size })} data-glyph={domain}>
      {rows.flatMap((row, y) =>
        row
          .split('')
          .map((cell, x) => <span key={`${y}-${x}`} className={pixel({ lit: cell === '#' })} />)
      )}
    </styled.span>
  )
}
