/**
 * RollingAmount: the cockpit headline amount. Digits that changed since the last visit roll in;
 * everything else is static. Motion only says "this moved since you last looked".
 *
 * - Never on the server-rendered first paint (that would flash new, old, new): the roll only
 *   happens when the cockpit mounts on the client (in-app navigation), compared with the value
 *   stored at the previous visit.
 * - Tabular figures, so a rolling digit never shifts the layout; reduced motion (CSS) shows the
 *   value at once; the full amount is announced once, the animated digits are aria-hidden.
 */
import { css, cx } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount } from '@finance-os/ui/components'
import { formatAmount } from '@finance-os/ui/lib/format'
import { financialFigures } from '@finance-os/ui/lib/typography'
import { type ComponentProps, useEffect, useState } from 'react'

const STORAGE_KEY = 'finance-os:cockpit:available-last-seen'

// False during the hydration render of the server HTML, true for any later client mount.
let clientMounted = false

/** Indexes of digits that differ between two formatted amounts of the same shape. */
export const changedDigitIndexes = (from: string | null, to: string): number[] => {
  if (from === null || from === to || from.length !== to.length) return []
  const indexes: number[] = []
  for (let index = 0; index < to.length; index += 1) {
    if (from[index] !== to[index] && /\d/.test(to[index] ?? '')) indexes.push(index)
  }
  return indexes
}

const readLastSeen = () => {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

const figures = css(financialFigures, { display: 'block', lineHeight: '1.1' })
const digitWindow = css({ display: 'inline-block', overflow: 'hidden', verticalAlign: 'bottom' })
const rollingDigit = css({
  display: 'inline-block',
  animationName: 'digitRoll',
  animationDuration: 'enter',
  animationTimingFunction: 'outExpo',
  animationFillMode: 'both',
  _motionReduce: { animation: 'none' },
})
const visuallyHidden = css({ srOnly: true })

type RollingAmountProps = { value: number | null | undefined } & Omit<
  ComponentProps<typeof styled.span>,
  'children'
>

export function RollingAmount({ value, className, ...style }: RollingAmountProps) {
  const text = formatAmount(value)
  const [from] = useState<string | null>(() => (clientMounted ? readLastSeen() : null))

  useEffect(() => {
    clientMounted = true
    if (text === null) return
    try {
      window.localStorage.setItem(STORAGE_KEY, text)
    } catch {
      // Storage may be blocked; the amount still renders, only the roll is skipped next time.
    }
  }, [text])

  if (text === null) {
    return <Amount value={value} {...(className !== undefined ? { className } : {})} {...style} />
  }
  const root = cx(figures, className)
  const changed = changedDigitIndexes(from, text)
  if (changed.length === 0) {
    return (
      <styled.span className={root} {...style}>
        {text}
      </styled.span>
    )
  }
  return (
    <styled.span className={root} {...style}>
      <span className={visuallyHidden}>{text}</span>
      <span aria-hidden="true" data-rolling="true">
        {[...text].map((char, index) =>
          changed.includes(index) ? (
            // Stable key: the position in a fixed-shape string.
            <span key={index} className={digitWindow}>
              <span
                className={rollingDigit}
                // Uneven 10 to 50 ms offsets read as a roll, not a mechanical wave.
                style={{ animationDelay: `${10 + ((index * 37) % 41)}ms` }}
              >
                {char}
              </span>
            </span>
          ) : (
            <span key={index}>{char}</span>
          )
        )}
      </span>
    </styled.span>
  )
}
