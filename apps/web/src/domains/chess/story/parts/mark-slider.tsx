import { css, cx } from '@finance-os/styled-system/css'
import { useId } from 'react'
import { stagedOnly } from '../styles'

/**
 * Keyboard way to the marks of a canvas scene: hidden until it takes the focus, then a plate
 * that names the mark under the slider. The pointer reads the same marks on the marble.
 */
const plate = css({
  position: 'absolute',
  left: '50%',
  bottom: 'var(--foot)',
  zIndex: '3',
  w: 'min(26rem, 86vw)',
  px: '4',
  py: '3',
  bg: '#fff',
  color: '#160a07',
  fontSize: '14px',
  lineHeight: '1.4',
  transform: 'translateX(-50%)',
  opacity: '0',
  pointerEvents: 'none',
  _focusWithin: { opacity: '1', pointerEvents: 'auto' },
  '& label': { display: 'block', fontWeight: '700' },
  '& input': { display: 'block', w: 'full', minH: '6', my: '1', accentColor: '#5465f0' },
})

export function MarkSlider({
  label,
  count,
  value,
  text,
  onPick,
  onOpen,
}: {
  readonly label: string
  readonly count: number
  readonly value: number
  /** What the current mark says. */
  readonly text: string
  readonly onPick: (index: number) => void
  readonly onOpen?: () => void
}) {
  const id = useId()
  return (
    <div className={cx(plate, stagedOnly)} data-controls="" data-snapshot="skip">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={0}
        max={Math.max(0, count - 1)}
        value={value}
        aria-valuetext={text}
        onChange={event => onPick(event.target.valueAsNumber)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || !onOpen) return
          // Else the same key press activates the button that takes the focus in the drawer.
          event.preventDefault()
          onOpen()
        }}
      />
      <span aria-hidden="true">
        {text}
        {onOpen ? ' Entrée pour ouvrir la partie.' : ''}
      </span>
    </div>
  )
}
