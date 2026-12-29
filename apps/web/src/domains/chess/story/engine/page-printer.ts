import {
  type Camera,
  type IUniform,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
  type WebGLRenderer,
} from 'three'
import { hexToRgb } from '@/domains/shared/story/easing'
import { knightTour } from '../model/knight-tour'
import { type Page, PAGE_TURNS, type PageTurn } from '../model/pages'
import { pageTurns } from './shaders/page-turns'
import { printedPage } from './shaders/printed-page'

/**
 * Prints the page behind a scene, or two pages and everything on them while one turns: the
 * halftone, the monumental type, the marble and the photographed text break together.
 */

const VERTEX = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0., 1.); }`

const PRINT = /* glsl */ `${pageTurns}${printedPage}
uniform Page uFrom;
void main() { gl_FragColor = vec4(printPage(gl_FragCoord.xy / uResolution, uFrom), 1.); }`

const TURN = /* glsl */ `${pageTurns}${printedPage}
uniform Page uFrom, uTo;
uniform sampler2D uMarbleFrom, uMarbleTo, uTypeFrom, uTypeTo, uPhoto;
uniform float uPhotoSide;
void main() {
  Turned p = turnPage(gl_FragCoord.xy / uResolution);
  if (p.side > 1.5) { gl_FragColor = vec4(.086, .04, .028, 1.); return; }
  bool arrives = p.side > .5;
  vec2 u = arrives ? p.to : p.from;
  vec3 color = arrives ? printPage(u, uTo) : printPage(u, uFrom);
  vec4 type = arrives ? texture(uTypeTo, u) : texture(uTypeFrom, u);
  color = color * (1. - type.a) + type.rgb;
  vec4 marble = arrives ? texture(uMarbleTo, u) : texture(uMarbleFrom, u);
  gl_FragColor = vec4(marble.rgb / max(marble.a, .001), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  color = mix(color, gl_FragColor.rgb, clamp(marble.a, 0., 1.));
  if (arrives ? uPhotoSide > 1.5 : uPhotoSide < 1.5) {
    vec4 photo = texture(uPhoto, u);
    color = color * (1. - photo.a) + photo.rgb;
  }
  color = mix(color * p.shade, p.edge.rgb, p.edge.a);
  gl_FragColor = vec4(color, 1.);
}`

/** Blocks of text a page can keep clear of its halftone. */
export const QUIET_BLOCKS = 3

export const pageUniform = (page: Page) => ({
  ground: new Vector3(...hexToRgb(page.ground)),
  second: new Vector3(...hexToRgb(page.second)),
  halo: new Vector4(...page.halo),
  strokes: page.strokes,
  slab: page.slab ? 1 : 0,
  quiet: Array.from({ length: QUIET_BLOCKS }, () => new Vector4()),
  /** Which ink is the paper of the text. */
  paper: page.paper === page.second ? 1 : 0,
})
export type PageUniform = ReturnType<typeof pageUniform>

export interface PageTextures {
  readonly trail: Texture
  readonly slab: Texture
  readonly queen: Texture
  readonly photo: Texture
}

export interface Turning {
  readonly from: PageUniform
  readonly to: PageUniform
  readonly amount: number
  readonly turn: PageTurn
  readonly originX: number
  readonly originY: number
  readonly photoSide: 1 | 2
}

export const createPagePrinter = ({ trail, slab, queen, photo }: PageTextures) => {
  const shared = {
    uTurn: { value: 0 },
    uAmount: { value: 0 },
    uTour: { value: [...knightTour()] },
    uOrigin: { value: new Vector2(0.5, 0.5) },
    uResolution: { value: new Vector2(1, 1) },
    uQueen: { value: queen },
    uTime: { value: 0 },
    uCell: { value: 5 },
    uAngle: { value: 0 },
    uLean: { value: 0 },
    uTrail: { value: trail },
    uSlab: { value: slab },
  }
  const from: IUniform<PageUniform | null> = { value: null }
  const to: IUniform<PageUniform | null> = { value: null }
  const layer = (): IUniform<Texture | null> => ({ value: null })
  const layers = {
    uMarbleFrom: layer(),
    uMarbleTo: layer(),
    uTypeFrom: layer(),
    uTypeTo: layer(),
  }
  const photoSide = { value: 1 }
  const flat = { vertexShader: VERTEX, depthTest: false, depthWrite: false }
  const printMaterial = new ShaderMaterial({
    ...flat,
    fragmentShader: PRINT,
    uniforms: { ...shared, uFrom: from },
  })
  const turnMaterial = new ShaderMaterial({
    ...flat,
    fragmentShader: TURN,
    uniforms: {
      ...shared,
      ...layers,
      uFrom: from,
      uTo: to,
      uPhoto: { value: photo },
      uPhotoSide: photoSide,
    },
  })
  const geometry = new PlaneGeometry(2, 2)
  const sheet = new Mesh(geometry, printMaterial)
  sheet.frustumCulled = false
  const scene = new Scene()
  scene.add(sheet)
  const camera: Camera = new OrthographicCamera()

  return {
    layers,
    /** Size of the drawing buffer, and size of a halftone dot in its pixels. */
    resize(width: number, height: number, cell: number) {
      shared.uResolution.value.set(width, height)
      shared.uCell.value = cell
    },
    move(time: number, angle: number, lean: number) {
      shared.uTime.value = time
      shared.uAngle.value = angle
      shared.uLean.value = lean
    },
    print(renderer: WebGLRenderer, page: PageUniform) {
      from.value = page
      sheet.material = printMaterial
      renderer.render(scene, camera)
    },
    turn(renderer: WebGLRenderer, turning: Turning) {
      from.value = turning.from
      to.value = turning.to
      shared.uAmount.value = turning.amount
      shared.uTurn.value = PAGE_TURNS[turning.turn]
      shared.uOrigin.value.set(turning.originX, turning.originY)
      photoSide.value = turning.photoSide
      sheet.material = turnMaterial
      renderer.render(scene, camera)
    },
    dispose() {
      geometry.dispose()
      printMaterial.dispose()
      turnMaterial.dispose()
    },
  }
}
export type PagePrinter = ReturnType<typeof createPagePrinter>
