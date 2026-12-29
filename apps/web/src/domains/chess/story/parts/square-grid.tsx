import { type CSSProperties, type KeyboardEvent, type ReactNode, useRef, useState } from 'react'
import { squareName } from '../model/board'
import { boardOrder } from './board'

/** Sixty-four buttons that take one tab stop: the arrows walk the board. */

const STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowLeft: -1,
  ArrowDown: 8,
  ArrowUp: -8,
}

export interface SquareCell {
  readonly label: string
  readonly content: ReactNode
  readonly pressed?: boolean
  readonly attributes?: Readonly<Record<`data-${string}`, string | true | undefined>>
  readonly style?: CSSProperties
}

export function SquareGrid({
  label,
  flipped = false,
  start,
  className,
  squareClassName,
  cell,
  onPick,
}: {
  readonly label: string
  readonly flipped?: boolean
  /** Square that takes the focus first. */
  readonly start: number
  readonly className: string
  readonly squareClassName: string
  readonly cell: (index: number) => SquareCell
  readonly onPick: (index: number) => void
}) {
  const gridRef = useRef<HTMLDivElement>(null)
  const [walked, setWalked] = useState<number | null>(null)
  const order = boardOrder(flipped)
  const current = walked ?? start

  const walk = (event: KeyboardEvent) => {
    const step = STEPS[event.key]
    if (step === undefined) return
    event.preventDefault()
    const place = order.indexOf(current) + step
    const next = order[place]
    if (next === undefined) return
    setWalked(next)
    gridRef.current?.querySelectorAll('button')[place]?.focus()
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys come from the focused square and bubble up here
    <div
      ref={gridRef}
      role="group"
      aria-label={label}
      className={className}
      data-arrows=""
      onKeyDown={walk}
    >
      {order.map(index => {
        const { label: name, content, pressed, attributes, style } = cell(index)
        return (
          <button
            key={squareName(index)}
            type="button"
            className={squareClassName}
            tabIndex={index === current ? 0 : -1}
            aria-label={name}
            aria-pressed={pressed}
            style={style}
            {...attributes}
            onClick={() => {
              setWalked(index)
              onPick(index)
            }}
          >
            {content}
          </button>
        )
      })}
    </div>
  )
}
