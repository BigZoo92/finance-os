import {
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  type Scene,
  ShaderMaterial,
  Texture,
  type Vector2,
} from 'three'
import { premultiplied } from './big-type'

/** Advice engraved on the wall: outlined rows that slide against each other. */

const ROWS = 5
const FONT = (size: number) => `italic 400 ${size}px "Imbue Variable"`
/** Font size and line height, in screen heights. */
const FONT_SIZE = 0.25
const ROW_HEIGHT = 0.23
const FIRST_ROW = -0.12
const OPACITY = 0.5

const VERTEX = /* glsl */ `
uniform vec4 uRow;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec2 p = vec2(uv.x * uRow.x, uRow.y + (1. - uv.y) * uRow.z);
  gl_Position = vec4(uv.x * 2. - 1., 1. - p.y * 2., 0., 1.);
}`
const FRAGMENT = /* glsl */ `
uniform sampler2D uText;
uniform vec4 uRow;
uniform float uShift, uSkew, uOpacity;
varying vec2 vUv;
void main() {
  /* skewed around the middle of the row */
  float x = vUv.x * uRow.x + uSkew * (vUv.y - .5) * uRow.z + uShift;
  float alpha = texture(uText, vec2(x / uRow.w, vUv.y), -.5).r * uOpacity;
  gl_FragColor = vec4(vec3(alpha), alpha);
}`

const paintRow = (canvas: HTMLCanvasElement, text: string, height: number, pixelRatio: number) => {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is not available')
  const size = height * FONT_SIZE * pixelRatio
  const spacing = `${size * -0.02}px`
  context.font = FONT(size)
  context.letterSpacing = spacing
  const period = Math.ceil(context.measureText(text).width)
  canvas.width = Math.min(8192, period)
  canvas.height = Math.ceil(height * ROW_HEIGHT * pixelRatio)
  context.scale(canvas.width / period, 1)
  context.fillStyle = '#000'
  context.fillRect(0, 0, period, canvas.height)
  context.font = FONT(size)
  context.letterSpacing = spacing
  context.lineWidth = 1.3 * pixelRatio
  context.lineJoin = 'round'
  context.strokeStyle = '#fff'
  // The slant crosses the seam: the neighbours are drawn too.
  for (const shift of [-period, 0, period]) {
    context.strokeText(text, shift, canvas.height * 0.86)
  }
  return period / pixelRatio
}

export const createWallType = (scene: Scene, titles: readonly string[]) => {
  const geometry = new PlaneGeometry(2, 2)
  const opacity = { value: 0 }
  const skew = { value: 0 }
  const rows = Array.from({ length: titles.length === 0 ? 0 : ROWS }, (_, index) => {
    const canvas = document.createElement('canvas')
    const texture = new Texture(canvas)
    texture.format = RedFormat
    texture.wrapS = RepeatWrapping
    texture.minFilter = LinearMipmapLinearFilter
    texture.magFilter = LinearFilter
    const uniforms = {
      uText: { value: texture },
      /** Screen ratio, top, height (screen heights) and text period (screen heights). */
      uRow: { value: { x: 1, y: FIRST_ROW + index * ROW_HEIGHT, z: ROW_HEIGHT, w: 1 } },
      uShift: { value: 0 },
      uSkew: skew,
      uOpacity: opacity,
    }
    const material = new ShaderMaterial({
      ...premultiplied,
      uniforms,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    })
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    scene.add(mesh)
    const title = titles[index % titles.length] ?? ''
    return { canvas, texture, uniforms, material, mesh, text: `${title.toUpperCase()} ` }
  })
  let travel = 0

  return {
    resize({ x: width, y: height }: Vector2, pixelRatio: number) {
      for (const { canvas, texture, uniforms, text } of rows) {
        const period = paintRow(canvas, text, height, Math.min(pixelRatio, 1.5))
        uniforms.uRow.value.x = width / height
        uniforms.uRow.value.w = period / height
        texture.dispose()
        texture.needsUpdate = true
      }
    },
    /** `reveal` from 0 to 1; the rows run faster with the scroll. */
    frame(dt: number, reveal: number, velocity: number, lean: number, aspect: number) {
      travel += dt * (0.009 + Math.abs(velocity) * 0.06) * aspect
      opacity.value = OPACITY * reveal
      skew.value = Math.tan((lean * 9 * Math.PI) / 180)
      rows.forEach(({ uniforms }, index) => {
        uniforms.uShift.value = index % 2 ? travel : -travel
      })
    },
    setVisible(visible: boolean) {
      for (const { mesh } of rows) mesh.visible = visible
    },
    dispose() {
      geometry.dispose()
      for (const { texture, material } of rows) {
        texture.dispose()
        material.dispose()
      }
    },
  }
}
