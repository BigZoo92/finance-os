import { css, cx } from '@finance-os/styled-system/css'

const band = css({
  overflow: 'clip',
  py: '7px',
  bg: '#0b0a0c',
  color: '#fff',
  fontSize: '13px',
  lineHeight: '1.42',
  fontWeight: '700',
  whiteSpace: 'nowrap',
  clipPath: 'polygon(0 0, 100% 0, 100% 100%, 8px 100%, 0 calc(100% - 8px))',
})
const text = css({
  display: 'inline-block',
  '& > span': { mx: '12px' },
  '& > span:nth-child(4n + 1)': { color: '#c18cf6' },
  '& > span:nth-child(4n + 2)': { color: '#f6ebc4' },
  '& > span:nth-child(4n + 3)': { color: '#f7705c' },
})

/** Enough copies for the band to stay full while one of them scrolls away. */
const MIN_ITEMS = 16

/** The same words are in the rows of the board: the band is only decoration. */
export function Ticker({
  items,
  className,
}: {
  readonly items: readonly string[]
  readonly className?: string
}) {
  const copies = Math.max(2, Math.ceil(MIN_ITEMS / items.length))
  return (
    <div className={cx(band, className)} aria-hidden="true">
      <div className={text} data-hook="ticker" data-copies={copies}>
        {Array.from({ length: copies }, (_, copy) =>
          items.map(item => <span key={`${copy}-${item}`}>{item}</span>)
        )}
      </div>
    </div>
  )
}
