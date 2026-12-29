import { CanvasTexture } from 'three'

/** Grooves cut in the page by the pointer, on a small canvas that heals with time. */

const WIDTH = 360
const HEIGHT = 225
const HEALING = 'rgba(0, 0, 0, .032)'

export const createGrooves = (reducedMotion: boolean) => {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is not available')
  context.fillStyle = '#000'
  context.fillRect(0, 0, WIDTH, HEIGHT)
  context.strokeStyle = '#fff'
  const texture = new CanvasTexture(canvas)
  texture.generateMipmaps = false
  let scaleX = 1
  let scaleY = 1
  let height = 1
  /** Seconds since the last groove: a healed page is not uploaded again. */
  let age = 0

  const cut = (fromX: number, fromY: number, x: number, y: number, width: number) => {
    age = 0
    context.lineWidth = width
    context.beginPath()
    context.moveTo(fromX * scaleX, fromY * scaleY)
    context.lineTo(x * scaleX, y * scaleY)
    context.stroke()
  }

  return {
    texture,
    resize(viewWidth: number, viewHeight: number) {
      scaleX = WIDTH / viewWidth
      scaleY = HEIGHT / viewHeight
      height = viewHeight
    },
    /** Stroke of the pointer, with the tremble of a hand. */
    stroke(fromX: number, fromY: number, x: number, y: number, width: number) {
      cut(fromX, fromY + (Math.random() - 0.5) * 3, x, y + (Math.random() - 0.5) * 3, width)
    },
    /** Rays around a point of impact. */
    burst(x: number, y: number, rays = 16) {
      if (reducedMotion) return
      for (let ray = 0; ray < rays; ray += 1) {
        const angle = (ray / rays) * Math.PI * 2 + Math.random() * 0.3
        const near = 20 + Math.random() * 30
        const far = near + 60 + Math.random() * height * 0.28
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        cut(x + cos * near, y + sin * near, x + cos * far, y + sin * far, 1 + Math.random() * 3.4)
      }
    },
    heal(dt: number) {
      if (reducedMotion || age > 6) return
      age += dt
      context.fillStyle = HEALING
      context.fillRect(0, 0, WIDTH, HEIGHT)
      texture.needsUpdate = true
    },
    dispose() {
      texture.dispose()
    },
  }
}
export type Grooves = ReturnType<typeof createGrooves>
