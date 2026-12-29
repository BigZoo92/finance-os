import type { ChessStoryStore } from '../story-state'
import type { PointerState } from './pointer'

/** The invitation that travels with the pointer and the record of the mark under it. */

const CARD_WIDTH = 240
const CARD_MARGIN = 96

export const createOverlays = (stage: HTMLElement, store: ChessStoryStore) => {
  const plate = stage.querySelector<HTMLElement>('[data-invitation]')
  const card = stage.querySelector<HTMLElement>('[data-tip]')
  let cursor = ''
  return {
    frame(
      pointer: PointerState,
      width: number,
      height: number,
      invitation: string | null,
      nextCursor: string
    ) {
      store.set({ invitation })
      if (plate && invitation) {
        const x = (pointer.slowX * 0.5 + 0.5) * width
        const y = (0.5 - pointer.slowY * 0.5) * height
        plate.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`
      }
      if (card && store.get().tip) {
        const isLeft = pointer.px + CARD_WIDTH + 40 > width
        const y = Math.min(height - CARD_MARGIN, Math.max(CARD_MARGIN, pointer.py))
        const x = Math.min(width - 10, Math.max(10, pointer.px + (isLeft ? -26 : 26)))
        card.style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) translate(${isLeft ? '-100%' : '0'}, -50%)`
      }
      if (cursor !== nextCursor) {
        cursor = nextCursor
        stage.style.cursor = nextCursor
      }
    },
    dispose() {
      stage.style.cursor = ''
    },
  }
}
