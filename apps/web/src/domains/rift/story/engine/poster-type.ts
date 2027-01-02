import { nearestFontStretch } from '@/domains/shared/story/snapshot'

/** Poster letters on a canvas, squeezed or widened to fill a box. */
export const POSTER_FAMILY = '"Anybody Variable", Impact, sans-serif'
const SAMPLE_SIZE = 400

export const loadPosterFont = () => document.fonts.load(`900 60px ${POSTER_FAMILY}`)

export const create2d = (width: number, height: number) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is not available')
  return { canvas, context }
}

export const setPosterFont = (
  context: CanvasRenderingContext2D,
  stretch: number,
  size = SAMPLE_SIZE
) => {
  context.font = `900 ${size}px ${POSTER_FAMILY}`
  if ('fontStretch' in context) context.fontStretch = nearestFontStretch(stretch)
}

export interface TypeBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Prints one letter so that its ink touches the four sides of `box`. */
export const fillWithLetter = (
  context: CanvasRenderingContext2D,
  letter: string,
  stretch: number,
  box: TypeBox
) => {
  setPosterFont(context, stretch)
  const ink = context.measureText(letter)
  const width = ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight
  const height = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent
  context.save()
  context.translate(box.x, box.y)
  context.scale(box.width / width, box.height / height)
  context.fillText(letter, ink.actualBoundingBoxLeft, ink.actualBoundingBoxAscent)
  context.restore()
}
