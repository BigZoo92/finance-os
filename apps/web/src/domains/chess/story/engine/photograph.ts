import { CanvasTexture, LinearFilter } from 'three'
import { snapshotElement } from '@/domains/shared/story/snapshot'

/** Text of the leaving scene, photographed so it breaks with its page. */
export const createPhotograph = () => {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is not available')
  const texture = new CanvasTexture(canvas)
  texture.premultiplyAlpha = true
  texture.generateMipmaps = false
  texture.minFilter = LinearFilter
  let ratio = 1
  return {
    texture,
    resize(width: number, height: number, pixelRatio: number) {
      ratio = Math.min(pixelRatio, 1.5)
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      texture.dispose()
    },
    take(section: HTMLElement) {
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      snapshotElement(section, context)
      texture.needsUpdate = true
    },
    dispose() {
      texture.dispose()
    },
  }
}
