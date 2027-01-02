import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { type RefObject, useEffect } from 'react'
import type { RiftStoryStore } from './story-state'

/**
 * Without WebGL the story becomes a page to read. Its two plain canvases, the map and the game,
 * still work: they are started here when the stage falls back.
 */
export const useStaticStage = (
  marker: RefObject<HTMLElement | null>,
  story: RiftStoryDto,
  store: RiftStoryStore
) => {
  useEffect(() => {
    const stage = marker.current?.closest<HTMLElement>('[data-mode]')
    if (!stage) return
    const controller = new AbortController()
    const start = () => {
      if (stage.dataset.mode !== 'static') return
      observer.disconnect()
      import('./engine/static-canvases').then(
        ({ startStaticCanvases }) => {
          if (!controller.signal.aborted) {
            startStaticCanvases(stage, { story, store }, controller.signal)
          }
        },
        // A lost chunk leaves the pictures empty: every figure is still in the text.
        () => undefined
      )
    }
    const observer = new MutationObserver(start)
    observer.observe(stage, { attributes: true, attributeFilter: ['data-mode'] })
    start()
    return () => {
      controller.abort()
      observer.disconnect()
    }
  }, [marker, story, store])
}
