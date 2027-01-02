/**
 * Photographs a live DOM subtree on a 2D canvas, so the text of a page can break, burn or
 * turn with it inside a passage shader. It covers what the stories use (text, flat fills,
 * images, canvases, simple SVG, polygon clips) and nothing else: `foreignObject` would taint
 * the canvas and a full renderer would weigh more than the pages it draws.
 *
 * Elements marked `data-snapshot="skip"` are left out.
 */

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
type Point = readonly [x: number, y: number]

const FONT_STRETCHES = [
  ['ultra-condensed', 50],
  ['extra-condensed', 62.5],
  ['condensed', 75],
  ['semi-condensed', 87.5],
  ['normal', 100],
  ['semi-expanded', 112.5],
  ['expanded', 125],
  ['extra-expanded', 150],
  ['ultra-expanded', 200],
] as const satisfies readonly (readonly [CanvasFontStretch, number])[]

/** Canvas only knows the named widths: closest one to a computed `font-stretch` percentage. */
export const nearestFontStretch = (percentage: number): CanvasFontStretch => {
  let best: (typeof FONT_STRETCHES)[number] = FONT_STRETCHES[4]
  for (const candidate of FONT_STRETCHES) {
    if (Math.abs(candidate[1] - percentage) < Math.abs(best[1] - percentage)) best = candidate
  }
  return best[0]
}

/** Computed length (`12px`, `40%`, `calc(100% - 12px)`) resolved against a reference size. */
export const resolveLength = (value: string, reference: number) => {
  let total = 0
  for (const [, sign, amount, unit] of value
    .replace(/calc|[()]/g, '')
    .matchAll(/([+-]?)\s*([\d.]+)(%|px)/g)) {
    const magnitude = unit === '%' ? (Number(amount) / 100) * reference : Number(amount)
    total += sign === '-' ? -magnitude : magnitude
  }
  return total
}

/** Points of a computed `clip-path: polygon(...)` in viewport pixels, null for anything else. */
export const parsePolygon = (clipPath: string, box: Box): readonly Point[] | null => {
  const body = /^polygon\((.*)\)$/.exec(clipPath)?.[1]
  if (!body) return null
  return body.split(/,(?![^(]*\))/).map(pair => {
    const [x = '0px', y = '0px'] = pair.trim().match(/calc\([^)]*\)|\S+/g) ?? []
    return [box.left + resolveLength(x, box.width), box.top + resolveLength(y, box.height)] as const
  })
}

const isPainted = (color: string) =>
  color !== '' && color !== 'none' && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)'

const svgPath = (element: SVGElement): Path2D | null => {
  if (element instanceof SVGPathElement) return new Path2D(element.getAttribute('d') ?? '')
  if (element instanceof SVGCircleElement) {
    const path = new Path2D()
    path.arc(
      element.cx.baseVal.value,
      element.cy.baseVal.value,
      element.r.baseVal.value,
      0,
      Math.PI * 2
    )
    return path
  }
  if (element instanceof SVGLineElement) {
    const path = new Path2D()
    path.moveTo(element.x1.baseVal.value, element.y1.baseVal.value)
    path.lineTo(element.x2.baseVal.value, element.y2.baseVal.value)
    return path
  }
  if (element instanceof SVGRectElement) {
    const path = new Path2D()
    path.rect(
      element.x.baseVal.value,
      element.y.baseVal.value,
      element.width.baseVal.value,
      element.height.baseVal.value
    )
    return path
  }
  if (element instanceof SVGPolylineElement) {
    const path = new Path2D()
    for (const [index, point] of Array.from(element.points).entries()) {
      if (index === 0) path.moveTo(point.x, point.y)
      else path.lineTo(point.x, point.y)
    }
    return path
  }
  return null
}

const drawSvgShape = (
  context: CanvasRenderingContext2D,
  element: SVGGraphicsElement,
  style: CSSStyleDeclaration
) => {
  const matrix = element.getScreenCTM()
  if (!matrix) return
  context.save()
  context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f)
  if (element instanceof SVGTextElement) {
    context.fillStyle = style.fill
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    context.textAlign =
      style.textAnchor === 'end' ? 'right' : style.textAnchor === 'middle' ? 'center' : 'left'
    context.fillText(
      element.textContent ?? '',
      Number(element.getAttribute('x') ?? 0),
      Number(element.getAttribute('y') ?? 0)
    )
  } else {
    const path = svgPath(element)
    if (path) {
      if (isPainted(style.fill) && !(element instanceof SVGPolylineElement)) {
        context.fillStyle = style.fill
        context.fill(path)
      }
      if (isPainted(style.stroke)) {
        context.strokeStyle = style.stroke
        context.lineWidth = Number.parseFloat(style.strokeWidth) || 1
        context.lineJoin = 'round'
        context.lineCap = 'round'
        context.stroke(path)
      }
    }
  }
  context.restore()
}

const drawImage = (
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  box: Box,
  fit: string
) => {
  if (!image.complete || image.naturalWidth === 0) return
  if (fit !== 'cover') {
    context.drawImage(image, box.left, box.top, box.width, box.height)
    return
  }
  const scale = Math.max(box.width / image.naturalWidth, box.height / image.naturalHeight)
  const width = box.width / scale
  const height = box.height / scale
  context.drawImage(
    image,
    (image.naturalWidth - width) / 2,
    (image.naturalHeight - height) / 2,
    width,
    height,
    box.left,
    box.top,
    box.width,
    box.height
  )
}

/** Word by word, stretched to the exact box the browser laid out (variable widths included). */
const drawText = (context: CanvasRenderingContext2D, node: Text, style: CSSStyleDeclaration) => {
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  if ('fontStretch' in context) {
    context.fontStretch = nearestFontStretch(Number.parseFloat(style.fontStretch) || 100)
  }
  if ('letterSpacing' in context) {
    context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
  }
  context.fillStyle = style.color
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
  const metrics = context.measureText('H')
  const ascent = metrics.fontBoundingBoxAscent
  const lineBox = ascent + metrics.fontBoundingBoxDescent
  const range = document.createRange()
  for (const match of node.data.matchAll(/\S+/g)) {
    range.setStart(node, match.index)
    range.setEnd(node, match.index + match[0].length)
    const box = range.getClientRects()[0]
    if (!box) continue
    const word = style.textTransform === 'uppercase' ? match[0].toUpperCase() : match[0]
    const measured = context.measureText(word).width || 1
    context.save()
    context.translate(box.left, box.top + ascent * (box.height / lineBox))
    context.scale(box.width / measured, box.height / lineBox)
    context.fillText(word, 0, 0)
    context.restore()
  }
}

/**
 * Draws `root` at its current place in the viewport. The caller sets the canvas size and the
 * pixel-ratio transform. The opacity of `root` itself is ignored: sections fade in and out.
 */
export const snapshotElement = (root: Element, context: CanvasRenderingContext2D) => {
  const visit = (element: Element, inheritedOpacity: number) => {
    if (element.getAttribute('data-snapshot') === 'skip') return
    const style = getComputedStyle(element)
    if (style.display === 'none') return
    const opacity = element === root ? 1 : inheritedOpacity * Number(style.opacity)
    if (opacity < 0.03) return
    const box = element.getBoundingClientRect()
    const isEmpty = box.width === 0 && box.height === 0
    if (isEmpty || box.bottom < 0 || box.top > window.innerHeight) return
    context.globalAlpha = opacity

    if (element instanceof SVGElement) {
      if (element instanceof SVGSVGElement || element instanceof SVGGElement) {
        for (const child of element.children) visit(child, opacity)
      } else if (element instanceof SVGGraphicsElement && !(element instanceof SVGDefsElement)) {
        drawSvgShape(context, element, style)
      }
      return
    }

    const polygon = parsePolygon(style.clipPath, box)
    const isClipped = polygon !== null || style.overflowX === 'clip'
    if (isClipped) {
      context.save()
      context.beginPath()
      if (polygon) {
        for (const [x, y] of polygon) context.lineTo(x, y)
        context.closePath()
      } else {
        context.rect(box.left, box.top, box.width, box.height)
      }
      context.clip()
    }
    if (isPainted(style.backgroundColor)) {
      context.fillStyle = style.backgroundColor
      context.fillRect(box.left, box.top, box.width, box.height)
    }
    if (element instanceof HTMLImageElement) {
      drawImage(context, element, box, style.objectFit)
    } else if (element instanceof HTMLCanvasElement) {
      context.drawImage(element, box.left, box.top, box.width, box.height)
    } else {
      for (const child of element.childNodes) {
        if (child instanceof Element) visit(child, opacity)
        else if (child instanceof Text && child.data.trim() !== '') {
          context.globalAlpha = opacity
          drawText(context, child, style)
        }
      }
    }
    if (isClipped) context.restore()
  }
  visit(root, 1)
  context.globalAlpha = 1
}
