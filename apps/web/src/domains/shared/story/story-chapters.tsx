import { css } from '@finance-os/styled-system/css'
import { type KeyboardEvent, useId, useState } from 'react'
import type { StoryScene } from './engine'

/**
 * Chapter plate of a story: names the current scene and opens the list of the others. Colors
 * come from the story through `--story-plate` and `--story-plate-ink`.
 */

const root = css({
  position: 'absolute',
  zIndex: '30',
  right: { base: '4', lg: '8' },
  top: 'var(--story-top)',
  w: { base: '44', lg: '56' },
  bg: 'var(--story-plate, #0b0a0c)',
  color: 'var(--story-plate-ink, #fff)',
  '[data-mode=static] &': { display: 'none' },
})
const button = css({
  display: 'flex',
  w: 'full',
  minH: '11',
  px: '4',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '3',
  textStyle: 'sm',
  textAlign: 'left',
  cursor: 'pointer',
  '&[aria-current=true]': { textDecoration: 'underline', textUnderlineOffset: '4px' },
  _hover: { textDecoration: 'underline', textUnderlineOffset: '4px' },
  _focusVisible: { outlineWidth: '2px', outlineColor: 'currentColor', outlineOffset: '-4px' },
})

export function StoryChapters({
  scenes,
  current,
  onSelect,
}: {
  readonly scenes: readonly StoryScene[]
  readonly current: number
  readonly onSelect: (scene: number) => void
}) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') setOpen(false)
  }
  return (
    <nav aria-label="Chapitres" className={root} data-snapshot="skip">
      <button
        type="button"
        className={button}
        aria-expanded={open}
        aria-controls={listId}
        onKeyDown={closeOnEscape}
        onClick={() => setOpen(value => !value)}
      >
        <span>{scenes[current]?.title}</span>
        <span className={css({ fontVariantNumeric: 'tabular-nums' })}>
          {current + 1}/{scenes.length}
        </span>
      </button>
      <ol id={listId} hidden={!open}>
        {scenes.map((scene, index) => (
          <li key={scene.id}>
            <button
              type="button"
              className={button}
              aria-current={index === current}
              onKeyDown={closeOnEscape}
              onClick={() => {
                setOpen(false)
                onSelect(index)
              }}
            >
              {scene.title}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}
