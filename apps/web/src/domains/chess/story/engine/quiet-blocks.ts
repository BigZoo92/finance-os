import type { PageUniform } from './page-printer'

/**
 * Finds the text laid over a printed page, so its halftone can fade there. Reads the layout:
 * only on resize, never inside a frame.
 */
export const measureQuietBlocks = (
  stage: HTMLElement,
  section: HTMLElement | null | undefined,
  { quiet }: PageUniform
) => {
  const blocks = section?.querySelectorAll<HTMLElement>('[data-quiet]')
  const { left, top, width, height } = stage.getBoundingClientRect()
  quiet.forEach((block, index) => {
    const box = blocks?.[index]?.getBoundingClientRect()
    if (!box || box.width === 0 || width === 0) {
      block.set(0, 0, 0, 0)
      return
    }
    block.set(
      (box.left + box.width / 2 - left) / width,
      1 - (box.top + box.height / 2 - top) / height,
      box.width / 2 / width,
      box.height / 2 / height
    )
  })
}
