import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RedFormat,
  type Scene,
  ShaderMaterial,
  Texture,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import { hexToRgb } from '@/domains/shared/story/easing'

/**
 * Monumental type between the printed page and the marble. The browser lays out a hidden
 * placeholder (its place, its size), the glyphs are drawn here from one atlas so the letters
 * share the canvas with the stone: one WebGL context, and pages that turn with their type.
 */

const FAMILY = '"Imbue Variable"'
const WEIGHT = 560
const LETTER_SPACING = -0.035
export const LINE_HEIGHT = 0.74
const GLYPHS = '0123456789hROMATENU'
const MAX_GLYPHS = 48
/** Cell of the atlas, in ems: the thin serifs overflow the advance on both sides. */
const PAD = 0.12
const CELL_ASCENT = 0.86
const CELL_HEIGHT = 1.02
const MIN_ATLAS_SIZE = 256
const MAX_ATLAS_SIZE = 900

const VERTEX = /* glsl */ `
uniform vec2 uViewport;
uniform vec4 uBox;
uniform float uSkew, uStretch, uShift;
varying vec2 vGlyph;
varying float vLine;
void main() {
  vGlyph = uv;
  vLine = (position.y - uBox.y) / uBox.w;
  vec2 centre = uBox.xy + uBox.zw * .5, p = position.xy - centre;
  p.y *= uStretch;
  p.x += uSkew * p.y;
  p += centre + vec2(uShift, 0.);
  gl_Position = vec4(p.x / uViewport.x * 2. - 1., 1. - p.y / uViewport.y * 2., 0., 1.);
}`

const FRAGMENT = /* glsl */ `
uniform sampler2D uGlyphs;
uniform vec3 uColor;
uniform float uReveal, uMagnification;
varying vec2 vGlyph;
varying float vLine;
void main() {
  if (vLine < mix(1., -.2, uReveal) || vLine > 1.2) discard;
  float coverage = texture(uGlyphs, vGlyph, -.6).r;
  /* an enlarged glyph keeps a one-pixel edge */
  float alpha = clamp((coverage - .5) * max(1., uMagnification) + .5, 0., 1.);
  gl_FragColor = vec4(uColor * alpha, alpha);
}`

export const premultiplied = {
  transparent: true,
  depthTest: false,
  depthWrite: false,
  toneMapped: false,
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneMinusSrcAlphaFactor,
} as const

interface GlyphCell {
  readonly u: number
  readonly v: number
  readonly du: number
  readonly dv: number
  /** Width of the cell in ems. */
  readonly width: number
}

const context2d = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is not available')
  return context
}

const createAtlas = (size: number) => {
  const canvas = document.createElement('canvas')
  const context = context2d(canvas)
  const font = `${WEIGHT} ${size}px ${FAMILY}`
  context.font = font
  const widths = Array.from(GLYPHS).map(glyph => context.measureText(glyph).width / size + PAD * 2)
  const cellWidth = Math.ceil(Math.max(...widths) * size)
  const cellHeight = Math.ceil(CELL_HEIGHT * size)
  const columns = Math.max(1, Math.floor(4096 / cellWidth))
  canvas.width = columns * cellWidth
  canvas.height = Math.ceil(GLYPHS.length / columns) * cellHeight
  context.fillStyle = '#000'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#fff'
  context.font = font
  const cells = new Map<string, GlyphCell>()
  Array.from(GLYPHS).forEach((glyph, index) => {
    const x = (index % columns) * cellWidth
    const y = Math.floor(index / columns) * cellHeight
    const width = widths[index] ?? 0
    context.fillText(glyph, x + PAD * size, y + CELL_ASCENT * size)
    cells.set(glyph, {
      u: x / canvas.width,
      v: y / canvas.height,
      du: (width * size) / canvas.width,
      dv: cellHeight / canvas.height,
      width,
    })
  })
  const texture = new Texture(canvas)
  texture.format = RedFormat
  texture.flipY = false
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true
  return { size, cells, texture }
}

/** Pen positions in ems, kerning included, and the total width. */
const createRuler = () => {
  const context = context2d(document.createElement('canvas'))
  const size = 200
  context.font = `${WEIGHT} ${size}px ${FAMILY}`
  const box = context.measureText('H')
  const ascent = box.fontBoundingBoxAscent / size
  const descent = box.fontBoundingBoxDescent / size
  const width = (text: string) => context.measureText(text).width / size
  return {
    /** Baseline from the top of the line box. */
    baseline: LINE_HEIGHT / 2 + (ascent - descent) / 2,
    pens: (text: string) =>
      Array.from(text).map(
        (glyph, index) => width(text.slice(0, index + 1)) - width(glyph) + index * LETTER_SPACING
      ),
    width: (text: string) => width(text) + text.length * LETTER_SPACING,
  }
}

export interface BigTextOptions {
  /** Hidden element laid out by the browser where the text belongs. */
  readonly placeholder: HTMLElement
  readonly color: string
  /** `center`: the placeholder's corner is the middle of the text. */
  readonly align?: 'left' | 'center'
  readonly text: string
}

export const createBigType = (scene: Scene) => {
  const ruler = createRuler()
  const viewport = { value: new Vector2(1, 1) }
  const glyphs: { value: Texture | null } = { value: null }
  let atlas: ReturnType<typeof createAtlas> | null = null

  const createText = ({ placeholder, color, align = 'left', text: initial }: BigTextOptions) => {
    const geometry = new BufferGeometry()
    const positions = new BufferAttribute(new Float32Array(MAX_GLYPHS * 12), 3)
    const uvs = new BufferAttribute(new Float32Array(MAX_GLYPHS * 8), 2)
    const indices = Array.from({ length: MAX_GLYPHS }, (_, i) =>
      [0, 2, 1, 1, 2, 3].map(corner => i * 4 + corner)
    )
    geometry.setAttribute('position', positions)
    geometry.setAttribute('uv', uvs)
    geometry.setIndex(indices.flat())
    const box = new Vector4(0, 0, 1, 1)
    const uniforms = {
      uViewport: viewport,
      uGlyphs: glyphs,
      uBox: { value: box },
      uColor: { value: new Vector3(...hexToRgb(color)) },
      uSkew: { value: 0 },
      uStretch: { value: 1 },
      uShift: { value: 0 },
      uReveal: { value: 0 },
      uMagnification: { value: 1 },
    }
    const material = new ShaderMaterial({
      ...premultiplied,
      uniforms,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    })
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.visible = false
    scene.add(mesh)

    let text = initial
    let left = 0
    let top = 0
    let fontSize = 1

    const compose = () => {
      if (!atlas) return
      const width = ruler.width(text) * fontSize
      const height = LINE_HEIGHT * fontSize
      const x0 = align === 'center' ? left - width / 2 : left
      box.set(x0, top, width, height)
      const y0 = top + (ruler.baseline - CELL_ASCENT) * fontSize
      const pens = ruler.pens(text)
      let count = 0
      Array.from(text).forEach((glyph, index) => {
        const cell = atlas?.cells.get(glyph)
        if (!cell || count >= MAX_GLYPHS) return
        const x = x0 + ((pens[index] ?? 0) - PAD) * fontSize
        for (let corner = 0; corner < 4; corner += 1) {
          const right = corner & 1
          const low = corner >> 1
          const at = count * 4 + corner
          positions.setXYZ(
            at,
            x + right * cell.width * fontSize,
            y0 + low * CELL_HEIGHT * fontSize,
            0
          )
          uvs.setXY(at, cell.u + right * cell.du, cell.v + low * cell.dv)
        }
        count += 1
      })
      geometry.setDrawRange(0, count * 6)
      positions.needsUpdate = true
      uvs.needsUpdate = true
    }

    return {
      mesh,
      uniforms,
      box,
      get fontSize() {
        return fontSize
      },
      setText(next: string) {
        if (next === text) return
        text = next
        compose()
      },
      /** Reads the placeholder: only on resize, never inside a frame. */
      measure() {
        left = placeholder.offsetLeft
        top = placeholder.offsetTop
        fontSize = Number.parseFloat(getComputedStyle(placeholder).fontSize) || 1
        if (align === 'center') top -= LINE_HEIGHT * fontSize * 0.47
      },
      compose(pixelRatio: number) {
        if (atlas) uniforms.uMagnification.value = (fontSize * pixelRatio) / atlas.size
        compose()
      },
      dispose() {
        geometry.dispose()
        material.dispose()
      },
    }
  }
  type BigText = ReturnType<typeof createText>
  const texts: BigText[] = []

  return {
    viewport,
    add(options: BigTextOptions) {
      const text = createText(options)
      texts.push(text)
      return text
    },
    resize(width: number, height: number, pixelRatio: number) {
      viewport.value.set(width, height)
      let largest = MIN_ATLAS_SIZE
      for (const text of texts) {
        text.measure()
        largest = Math.max(largest, text.fontSize * pixelRatio)
      }
      const size = Math.min(MAX_ATLAS_SIZE, Math.ceil(largest))
      if (!atlas || atlas.size !== size) {
        atlas?.texture.dispose()
        atlas = createAtlas(size)
        glyphs.value = atlas.texture
      }
      for (const text of texts) text.compose(pixelRatio)
    },
    dispose() {
      atlas?.texture.dispose()
      for (const text of texts) text.dispose()
    },
  }
}
export type BigType = ReturnType<typeof createBigType>
export type BigText = ReturnType<BigType['add']>
