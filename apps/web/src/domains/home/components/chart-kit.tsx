import { css } from '@finance-os/styled-system/css'
import { type KeyboardEvent, useState } from 'react'

/**
 * Shared pieces of the Maison charts: recessive axes and grid, a readout line that reserves
 * its height (no layout shift on hover), and a keyboard cursor so every chart reads the same
 * with arrows as with a pointer. Each chart also keeps a table view.
 */

export const axisText = css({ fill: 'muted.foreground', fontFamily: 'mono', fontSize: '10px' })
export const valueText = css({
  fill: 'foreground',
  fontFamily: 'mono',
  fontSize: '11px',
  fontWeight: 'medium',
})
export const gridLine = css({ stroke: 'border/60', strokeWidth: '1' })
export const baseLine = css({ stroke: 'border', strokeWidth: '1' })
export const chartSvg = css({
  display: 'block',
  overflow: 'visible',
  outlineStyle: 'none',
  rounded: 'tile',
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
})
export const readout = css({
  minH: '5',
  mt: '2',
  textStyle: 'xs',
  color: 'muted.foreground',
  fontVariantNumeric: 'tabular-nums',
  '& b': { color: 'foreground', fontWeight: 'medium' },
})

/**
 * Hover and keyboard cursor over `count` marks. Left and Right move by `x`, Up and Down by
 * `y` (a calendar: a week across, a day down), Home and End jump to the ends, Escape rests.
 * `null` means the resting readout.
 */
export const useChartCursor = (count: number, x = 1, y = 0) => {
  const [index, setIndex] = useState<number | null>(null)
  const onKeyDown = (event: KeyboardEvent) => {
    const moves: Record<string, number> = {
      ArrowLeft: -x,
      ArrowRight: x,
      ...(y ? { ArrowUp: -y, ArrowDown: y } : {}),
    }
    const from = index ?? count - 1
    let next: number | null = null
    if (event.key in moves) next = from + (moves[event.key] ?? 0)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    else if (event.key === 'Escape') return setIndex(null)
    if (next === null) return
    event.preventDefault()
    setIndex(Math.min(count - 1, Math.max(0, next)))
  }
  return {
    index,
    setIndex,
    svgProps: {
      tabIndex: 0,
      onKeyDown,
      onBlur: () => setIndex(null),
      onPointerLeave: () => setIndex(null),
    },
  }
}
