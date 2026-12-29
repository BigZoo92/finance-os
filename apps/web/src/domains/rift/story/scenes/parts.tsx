import { css, cva, cx } from '@finance-os/styled-system/css'
import type { CSSProperties, ReactNode } from 'react'
import type { Figure } from '../content/board'
import { arriving, focusRing, live } from './styles'

/** Small printed parts the scenes are composed with. */

const hidden = css({ srOnly: true })

/** Read aloud, never drawn nor photographed. */
export function ReadAloud({ children }: { readonly children: ReactNode }) {
  return (
    <span className={hidden} data-snapshot="skip">
      {children}
    </span>
  )
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']

const reelRow = css({ display: 'inline-flex' })
const reelSlot = css({ display: 'inline-block', h: '0.82em', overflow: 'clip' })
const reel = css({
  display: 'block',
  transitionProperty: 'transform',
  transitionDuration: 'signature',
  transitionTimingFunction: 'outExpo',
  '& > span': { display: 'block', h: '1.2em', lineHeight: '0.82' },
})

/** Digits turn like a counter. Characters are keyed from the right, where units stay units. */
export function RollingNumber({ children }: { readonly children: string }) {
  const characters = children.split('')
  return (
    <span>
      <ReadAloud>{children}</ReadAloud>
      <span aria-hidden="true" className={reelRow}>
        {characters.map((character, index) => {
          const key = characters.length - index
          if (!/\d/.test(character)) return <span key={key}>{character}</span>
          return (
            <span key={key} className={reelSlot}>
              <span
                className={reel}
                style={{ transform: `translateY(${Number(character) * -10}%)` }}
              >
                {DIGITS.map(digit => (
                  <span key={digit}>{digit}</span>
                ))}
              </span>
            </span>
          )
        })}
      </span>
    </span>
  )
}

const ruledTitle = css({
  display: 'flex',
  justifyContent: 'space-between',
  gap: '3',
  pb: '7px',
  mb: '9px',
  fontSize: '13px',
  lineHeight: '1.42',
  fontWeight: '700',
  backgroundImage: 'radial-gradient(circle at 1.5px 50%, currentColor 1px, transparent 1.4px)',
  backgroundSize: '5px 3px',
  backgroundRepeat: 'repeat-x',
  backgroundPosition: '0 100%',
})
const ruledNote = css({ fontWeight: '500', textAlign: 'right' })

export function RuledTitle({
  note,
  children,
}: {
  readonly note?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <h3 className={ruledTitle}>
      <span>{children}</span>
      {note === undefined ? null : <span className={ruledNote}>{note}</span>}
    </h3>
  )
}

const panel = cva({
  base: {
    px: '17px',
    pt: '15px',
    pb: '14px',
    clipPath:
      'polygon(0 0, calc(100% - 22px) 0, 100% 22px, 100% 100%, 14px 100%, 0 calc(100% - 14px))',
    '@media (max-aspect-ratio: 4/5)': { px: '14px', py: '12px' },
  },
  variants: {
    paper: {
      ink: { bg: '#0b0a0c', color: '#fff' },
      white: { bg: '#fff', color: '#0b0a0c' },
    },
  },
})

export const orderStyle = (order: number) => ({ '--order': order }) as CSSProperties

export function Panel({
  paper,
  order,
  className,
  children,
}: {
  readonly paper: 'ink' | 'white'
  readonly order: number
  readonly className?: string
  readonly children: ReactNode
}) {
  return (
    <div className={cx(panel({ paper }), arriving, className)} style={orderStyle(order)}>
      {children}
    </div>
  )
}

const tiles = css({ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' })
const tile = cva({
  base: {
    display: 'flex',
    flexDirection: 'column-reverse',
    justifyContent: 'flex-end',
    px: '12px',
    pt: '10px',
    pb: '9px',
    clipPath: 'polygon(0 0, 100% 0, 100% 72%, calc(100% - 13px) 100%, 0 100%)',
    transitionProperty: 'translate',
    transitionDuration: 'normal',
    transitionTimingFunction: 'outQuart',
    _hover: { translate: '0 -4px' },
    '& dt': { fontSize: '13px', fontWeight: '700', lineHeight: '1.2', mt: '3px' },
    '& dd': {
      fontFamily: '"Anybody Variable", Impact, sans-serif',
      fontWeight: '900',
      fontSize: '30px',
      lineHeight: '0.95',
      fontStretch: '70%',
      letterSpacing: '-0.01em',
      fontVariantNumeric: 'tabular-nums',
    },
  },
  variants: {
    color: {
      cream: { bg: '#f6ebc4', color: '#2f3fe0' },
      lilac: { bg: '#c18cf6', color: '#1b0933' },
      mint: { bg: '#c5e6d2', color: '#06382c' },
      mauve: { bg: '#e0ccf7', color: '#a83200' },
    },
  },
})
const TILE_COLORS = ['cream', 'lilac', 'mint', 'mauve'] as const

export function Tiles({
  figures,
  className,
}: {
  readonly figures: readonly Figure[]
  readonly className?: string
}) {
  return (
    <dl className={cx(tiles, className)}>
      {figures.map(({ value, label }, index) => (
        <div key={label} className={cx(tile({ color: TILE_COLORS[index % 4] ?? 'cream' }), live)}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const pips = css({ flexShrink: '0', w: '104px', h: 'auto', overflow: 'visible' })
const PIPS = [0, 1, 2, 3, 4, 5]

/** Six slanted marks, drawn as paths so the page turn can photograph them. */
export function Pips({ filled }: { readonly filled: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 128 26" className={pips}>
      {PIPS.map(pip => (
        <path
          key={pip}
          d={`M${pip * 20 + 8} 1h15l-6 24h-15z`}
          stroke="currentColor"
          strokeWidth="2"
          fill={pip < filled ? 'currentColor' : 'none'}
        />
      ))}
    </svg>
  )
}

const chip = css({
  minH: '36px',
  px: '12px',
  py: '8px',
  fontSize: '14px',
  lineHeight: '1.42',
  fontWeight: '700',
  color: '#fff',
  bg: '#38344f',
  cursor: 'pointer',
  clipPath: 'polygon(0 0, 100% 0, 100% 60%, calc(100% - 8px) 100%, 0 100%)',
  '&[aria-pressed=true]': { bg: 'var(--chip, #fff)', color: '#0b0a0c' },
  '@media (pointer: coarse)': { minH: '44px' },
})

export function Chip({
  isPressed,
  color,
  onClick,
  children,
}: {
  readonly isPressed: boolean
  readonly color?: string
  readonly onClick: () => void
  readonly children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={isPressed}
      onClick={onClick}
      className={cx(chip, live, focusRing)}
      style={color ? ({ '--chip': color } as CSSProperties) : undefined}
    >
      {children}
    </button>
  )
}
