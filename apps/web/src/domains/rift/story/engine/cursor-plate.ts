import type { StoryViewport } from '@/domains/shared/story/engine'

/** Small plate that follows the pointer and names what it touches. */

/** Past this share of the width, the plate sits on the left of the pointer. */
const FLIP_AT = 0.72
const OFFSET = 22

export const createCursorPlate = (plate: HTMLElement) => {
  let shown = ''
  return {
    update(text: string, x: number, y: number, viewport: StoryViewport) {
      const isVisible = text !== ''
      if (isVisible && text !== shown) plate.textContent = text
      if (isVisible !== (shown !== '')) plate.toggleAttribute('data-visible', isVisible)
      shown = text
      if (!isVisible) return
      const isFlipped = x > viewport.width * FLIP_AT
      const left = isFlipped ? x - OFFSET : x + OFFSET
      const side = isFlipped ? ' translateX(-100%)' : ''
      plate.style.transform = `translate(${left.toFixed(1)}px, ${(y - 20).toFixed(1)}px)${side}`
    },
  }
}
