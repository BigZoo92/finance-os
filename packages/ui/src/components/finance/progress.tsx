import { css, cva, cx } from '@finance-os/styled-system/css'
import type { Assign, JsxStyleProps } from '@finance-os/styled-system/types'
import { UNAVAILABLE_LABEL } from '@finance-os/ui/lib/format'
import { withStyleProps } from '@finance-os/ui/lib/style-props'
import type * as React from 'react'

/**
 * Progress — canonical accessible progress bar (goal progress, valuation
 * coverage). 4px track per the canonical frames, semantic fill, and a
 * mandatory textual equivalent: color never carries the meaning alone.
 *
 * `value: null` renders an explicit unavailable state, never an empty bar
 * pretending to be 0 %.
 *
 * Accepts Panda style props on the root, merged into its own styles.
 */

type ProgressTone = 'brand' | 'positive' | 'warning' | 'negative' | 'neutral'

const progressRoot = css.raw({ display: 'flex', alignItems: 'center', gap: '3' })

const progressTrack = css({
  h: '1',
  flex: '1',
  overflow: 'hidden',
  rounded: '2px',
  bg: 'foreground/9',
})

const progressFill = cva({
  base: {
    h: 'full',
    w: 'full',
    rounded: '2px',
    // A composited scale instead of animating width: no layout work on every frame.
    transformOrigin: 'left',
    transitionProperty: 'transform',
    transitionDuration: 'normal',
    transitionTimingFunction: 'outQuart',
    _motionReduce: { transition: 'none' },
  },
  variants: {
    tone: {
      brand: { bg: 'primary' },
      positive: { bg: 'positive' },
      warning: { bg: 'warning' },
      negative: { bg: 'negative' },
      neutral: { bg: 'foreground/45' },
    },
  },
})

const progressValue = cva({
  base: {
    flexShrink: '0',
    fontFamily: 'mono',
    fontSize: '11px',
    fontVariantNumeric: 'tabular-nums',
  },
  variants: {
    known: {
      true: { color: 'foreground' },
      false: { color: 'muted.foreground' },
    },
  },
})

type DivProps = Assign<Omit<React.ComponentProps<'div'>, 'children'>, JsxStyleProps>

type ProgressProps = {
  /** Current value, in [0, max]. `null`/`undefined` = unknown. */
  value: number | null | undefined
  max?: number
  tone?: ProgressTone
  /** Accessible name for the progressbar (e.g. the goal name). */
  label?: string
  /** Render the percentage as visible Geist Mono text. */
  showValue?: boolean
  className?: string
} & DivProps

function Progress({
  value,
  max = 100,
  tone = 'brand',
  label,
  showValue = false,
  className,
  ...props
}: ProgressProps) {
  const known = typeof value === 'number' && Number.isFinite(value) && max > 0
  const clamped = known ? Math.min(Math.max(value, 0), max) : null
  const percent = clamped === null ? null : (clamped / max) * 100
  const percentText =
    percent === null
      ? UNAVAILABLE_LABEL
      : `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(percent)} %`
  const { className: styles, rest } = withStyleProps(props, progressRoot)

  return (
    <div data-slot="progress" className={cx(styles, className)} {...rest}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        {...(clamped === null
          ? { 'aria-valuetext': UNAVAILABLE_LABEL }
          : { 'aria-valuenow': clamped })}
        {...(label ? { 'aria-label': label } : {})}
        className={progressTrack}
      >
        {percent !== null && (
          <div
            className={progressFill({ tone })}
            style={{ transform: `scaleX(${percent / 100})` }}
          />
        )}
      </div>
      {showValue && (
        <span className={progressValue({ known: percent !== null })}>{percentText}</span>
      )}
    </div>
  )
}

export { Progress, type ProgressTone }
