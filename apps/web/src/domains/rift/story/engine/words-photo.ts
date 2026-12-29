import type { StoryViewport } from '@/domains/shared/story/engine'
import { snapshotElement } from '@/domains/shared/story/snapshot'
import type { PageRenderer } from './page-renderer'
import { create2d } from './poster-type'

const MAX_PIXEL_RATIO = 1.5

/** Prints the words of the leaving scene on the page, so they turn with it. */
export const createWordsPhoto = (renderer: PageRenderer) => {
  const { canvas, context } = create2d(4, 4)
  return (section: HTMLElement, { width, height }: StoryViewport) => {
    const pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)
    canvas.width = Math.round(width * pixelRatio)
    canvas.height = Math.round(height * pixelRatio)
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    snapshotElement(section, context)
    renderer.setTexture('uWords', canvas)
  }
}
