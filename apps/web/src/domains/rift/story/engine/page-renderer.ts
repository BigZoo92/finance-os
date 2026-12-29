import type { passageBlend } from '@/domains/shared/story/director'
import { hexToRgb } from '@/domains/shared/story/easing'
import type { StoryViewport } from '@/domains/shared/story/engine'
import { TONES } from '../palette'
import { PAGE_FRAGMENT_SHADER, PAGE_VERTEX_SHADER } from '../shaders/page-shader'
import { PAGE_TURNS, RIFT_SCENES } from '../story-scenes'
import type { PageState } from './page-state'

/** Texture units, in the order of the samplers. The first four are the splashes. */
const SAMPLERS = [
  'uSplash0',
  'uSplash1',
  'uSplash2',
  'uSplash3',
  'uLetters',
  'uGlobe',
  'uWords',
] as const
export type PageTexture = (typeof SAMPLERS)[number]

export interface PageFrame {
  readonly time: number
  readonly lean: number
  readonly pointerX: number
  readonly pointerY: number
  /** Scene shown when no page is turning. */
  readonly scene: number
  readonly blend: ReturnType<typeof passageBlend> | null
}

const EMPTY_PIXEL = new Uint8Array([20, 16, 24, 255])

const compile = (gl: WebGL2RenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('The story shader could not be created')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  return shader
}

const link = (gl: WebGL2RenderingContext) => {
  const program = gl.createProgram()
  const vertex = compile(gl, gl.VERTEX_SHADER, PAGE_VERTEX_SHADER)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, PAGE_FRAGMENT_SHADER)
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.bindAttribLocation(program, 0, 'aPosition')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`The story shader was refused: ${gl.getShaderInfoLog(fragment) ?? ''}`)
  }
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  return program
}

const createTextures = (gl: WebGL2RenderingContext) =>
  SAMPLERS.map((sampler, unit) => {
    const texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_WRAP_S,
      sampler === 'uGlobe' ? gl.REPEAT : gl.CLAMP_TO_EDGE
    )
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, EMPTY_PIXEL)
    return texture
  })

/** Everything a lost context takes away. */
const createPipeline = (gl: WebGL2RenderingContext) => {
  const program = link(gl)
  gl.useProgram(program)
  const triangle = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, triangle)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  const locations = new Map<string, WebGLUniformLocation | null>()
  const at = (name: string) => {
    const known = locations.get(name)
    if (known !== undefined) return known
    const location = gl.getUniformLocation(program, name)
    locations.set(name, location)
    return location
  }
  const textures = createTextures(gl)
  SAMPLERS.forEach((sampler, unit) => gl.uniform1i(at(sampler), unit))
  gl.uniform3fv(at('uAccents'), new Float32Array(TONES.flatMap(({ accent }) => hexToRgb(accent))))
  return {
    at,
    dispose() {
      for (const texture of textures) gl.deleteTexture(texture)
      gl.deleteBuffer(triangle)
      gl.deleteProgram(program)
    },
  }
}

const turnIndex = (boundary: number) => {
  const turn = RIFT_SCENES[boundary]?.turn
  return turn ? PAGE_TURNS.indexOf(turn) : 0
}

/**
 * Owns the only WebGL context of the story. The canvas is created here and not by React: a
 * context given back on dispose cannot be asked again from the same canvas.
 */
export const createPageRenderer = (parent: HTMLElement) => {
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display:block;width:100%;height:100%'
  const context = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  })
  if (!context) throw new Error('WebGL 2 is not available')
  const gl = context
  let pipeline = createPipeline(gl)
  parent.append(canvas)

  const sources = new Map<PageTexture, TexImageSource>()
  let viewport: Pick<StoryViewport, 'width' | 'height' | 'portrait'> | null = null
  let pixelRatio = 1
  let accentColor = ''

  const upload = (texture: PageTexture, source: TexImageSource) => {
    gl.activeTexture(gl.TEXTURE0 + SAMPLERS.indexOf(texture))
    // The words are the only picture with transparency.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, texture === 'uWords')
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
  }

  const applySize = () => {
    if (!viewport) return
    canvas.width = Math.round(viewport.width * pixelRatio)
    canvas.height = Math.round(viewport.height * pixelRatio)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(pipeline.at('uResolution'), canvas.width, canvas.height)
    gl.uniform1i(pipeline.at('uPortrait'), viewport.portrait ? 1 : 0)
  }

  const onLost = (event: Event) => event.preventDefault()
  const onRestored = () => {
    pipeline = createPipeline(gl)
    accentColor = ''
    for (const [texture, source] of sources) upload(texture, source)
    applySize()
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)

  const setPages = ({ scene, blend }: PageFrame) => {
    const { at } = pipeline
    gl.uniform1i(at('uPageBefore'), blend ? blend.low : scene)
    gl.uniform1i(at('uPageAfter'), blend ? blend.high : scene)
    gl.uniform1f(at('uAmount'), blend ? blend.amount : 0)
    gl.uniform1i(at('uTurn'), blend ? turnIndex(blend.kind) : 0)
    gl.uniform1i(at('uWordsSide'), blend ? blend.snapshotSide : 0)
  }

  const setState = (state: PageState) => {
    const { at } = pipeline
    gl.uniform2fv(at('uFocus'), state.focus)
    gl.uniform1fv(at('uLetterEdges'), state.letterEdges)
    gl.uniform1f(at('uLetterMiddle'), state.letterMiddle)
    gl.uniform2fv(at('uPlate'), state.plate)
    gl.uniform2fv(at('uGlobeRotation'), state.globeRotation)
    gl.uniform1f(at('uPulseAt'), state.pulseAt)
    gl.uniform1f(at('uSelectedRow'), state.selectedRow)
    if (accentColor !== state.boardAccent) {
      accentColor = state.boardAccent
      gl.uniform3fv(at('uBoardAccent'), hexToRgb(accentColor))
    }
    gl.uniform1f(at('uCharge'), state.charge)
    gl.uniform2fv(at('uChargeAt'), state.chargeAt)
    gl.uniform3fv(at('uWaves'), state.waves)
    gl.uniform4fv(at('uCuts'), state.cuts)
    gl.uniform1fv(at('uCutWidths'), state.cutWidths)
    gl.uniform2fv(at('uLens'), state.lens)
    gl.uniform1i(at('uElementFrom'), state.elementFrom)
    gl.uniform1i(at('uElementTo'), state.elementTo)
    gl.uniform1f(at('uElementMix'), state.elementMix)
    gl.uniform1f(at('uBurstAt'), state.burstAt)
    gl.uniform3fv(at('uSpots'), state.spots)
    gl.uniform1f(at('uVenomBurstAt'), state.venomBurstAt)
  }

  return {
    setTexture(texture: PageTexture, source: TexImageSource) {
      // A canvas measured while hidden has no pixels, and WebGL refuses it.
      if (source instanceof HTMLCanvasElement && source.width * source.height === 0) return
      sources.set(texture, source)
      if (!gl.isContextLost()) upload(texture, source)
    },
    resize(next: StoryViewport, nextPixelRatio: number) {
      viewport = next
      pixelRatio = nextPixelRatio
      applySize()
    },
    draw(frame: PageFrame, state: PageState) {
      if (gl.isContextLost()) return
      setPages(frame)
      gl.uniform1f(pipeline.at('uTime'), frame.time)
      gl.uniform1f(pipeline.at('uLean'), frame.lean)
      gl.uniform2f(pipeline.at('uPointer'), frame.pointerX, frame.pointerY)
      setState(state)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      pipeline.dispose()
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      canvas.remove()
    },
  }
}
export type PageRenderer = ReturnType<typeof createPageRenderer>
