/**
 * CHESS LAB studio materials: obsidian, ivory and polished brass as physically based
 * materials, each with a fresnel rim injected through `onBeforeCompile` (the rim lifts
 * silhouettes off the dark stage without bloom). Imported only by lazy scene modules.
 *
 * Shader injections (GLSL, three r183 chunk names):
 * - rim: after `emissivemap_fragment`, adds `rimColor * (1 - N.V)^power * strength`
 *   to the emitted radiance, so it reads in every light and never changes the albedo.
 * - instanced highlight: a per-instance `aHighlight` attribute (0 idle, 1 searched,
 *   2 selected) swells the node in the vertex stage and adds a brass glow in the
 *   fragment stage, so a search result lights up without a second draw call.
 * - terrain ramp: per-vertex `aAccuracy` (0 to 1, negative when unknown) picks the
 *   albedo on a bronze to pale brass ramp, and `aLevel` (signed performance) draws
 *   contour lines every 0.1 with screen-space derivatives.
 */
import { Color, MeshStandardMaterial, type MeshStandardMaterialParameters } from 'three'
import { SCENE } from '../palette'

type Rim = { color: string; power: number; strength: number }

const RIM_FRAGMENT = /* glsl */ `
#include <emissivemap_fragment>
float chessRimF = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), uRimPower);
totalEmissiveRadiance += uRimColor * chessRimF * uRimStrength;
`

/** Adds the fresnel rim uniforms and chunk to a standard material. */
export const applyRim = <M extends MeshStandardMaterial>(material: M, rim: Rim, extra = '') => {
  const previous = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer)
    shader.uniforms.uRimColor = { value: new Color(rim.color) }
    shader.uniforms.uRimPower = { value: rim.power }
    shader.uniforms.uRimStrength = { value: rim.strength }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        'uniform vec3 uRimColor;\nuniform float uRimPower;\nuniform float uRimStrength;\nvoid main() {'
      )
      .replace('#include <emissivemap_fragment>', RIM_FRAGMENT)
  }
  const key = `chess-rim-${rim.color}-${rim.power}-${rim.strength}${extra}`
  material.customProgramCacheKey = () => key
  return material
}

const standard = (parameters: MeshStandardMaterialParameters, rim: Rim) =>
  applyRim(new MeshStandardMaterial(parameters), rim)

/** Polished black stone: dark albedo, low roughness, cool rim. */
export const obsidian = () =>
  standard(
    { color: SCENE.obsidian, roughness: 0.32, metalness: 0.1 },
    { color: SCENE.slate, power: 3.2, strength: 0.18 }
  )

/** Satin ivory: warm off-white, soft roughness, faint brass rim. */
export const ivory = () =>
  standard(
    { color: SCENE.ivory, roughness: 0.48, metalness: 0 },
    { color: SCENE.brassPale, power: 3, strength: 0.12 }
  )

/** Polished brass: full metal, low roughness, reflects the studio environment. */
export const brass = (roughness = 0.24) =>
  standard(
    { color: SCENE.brass, roughness, metalness: 1 },
    { color: SCENE.brassPale, power: 2.4, strength: 0.25 }
  )

/** Lacquered pieces and squares: colour per instance (ivory or obsidian), shared rim. */
export const lacquer = (roughness = 0.34) =>
  applyRim(
    new MeshStandardMaterial({ roughness, metalness: 0.05 }),
    { color: SCENE.brassPale, power: 3, strength: 0.16 },
    `-lacquer-${roughness}`
  )

/** Instanced nodes: per-instance colour (instanceColor) plus the `aHighlight` attribute. */
export const instancedNodes = () => {
  const material = applyRim(
    new MeshStandardMaterial({ roughness: 0.3, metalness: 0.35 }),
    { color: SCENE.ivory, power: 2.6, strength: 0.35 },
    '-nodes'
  )
  const rim = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    rim(shader, renderer)
    shader.uniforms.uGlow = { value: new Color(SCENE.brass) }
    shader.vertexShader = shader.vertexShader
      .replace(
        'void main() {',
        'attribute float aHighlight;\nvarying float vHighlight;\nvoid main() {\nvHighlight = aHighlight;'
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed *= 1.0 + 0.45 * step(0.5, aHighlight) + 0.35 * step(1.5, aHighlight);'
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uGlow;\nvarying float vHighlight;\nvoid main() {')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlow * (0.35 * step(0.5, vHighlight) + 0.45 * step(1.5, vHighlight));'
      )
  }
  return material
}

/** Terrain: albedo from the accuracy ramp, contour lines from the performance level. */
export const terrainMaterial = () => {
  const material = applyRim(
    new MeshStandardMaterial({ roughness: 0.55, metalness: 0.2, flatShading: false }),
    { color: SCENE.brassPale, power: 3, strength: 0.08 },
    '-terrain'
  )
  const rim = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    rim(shader, renderer)
    shader.uniforms.uLow = { value: new Color(SCENE.brassDeep) }
    shader.uniforms.uHigh = { value: new Color(SCENE.brassPale) }
    shader.uniforms.uMissing = { value: new Color(SCENE.graphite) }
    shader.uniforms.uLine = { value: new Color(SCENE.obsidian) }
    shader.vertexShader = shader.vertexShader.replace(
      'void main() {',
      'attribute float aAccuracy;\nattribute float aLevel;\nvarying float vAccuracy;\nvarying float vLevel;\nvoid main() {\nvAccuracy = aAccuracy;\nvLevel = aLevel;'
    )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        'uniform vec3 uLow;\nuniform vec3 uHigh;\nuniform vec3 uMissing;\nuniform vec3 uLine;\nvarying float vAccuracy;\nvarying float vLevel;\nvoid main() {'
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 chessRamp = vAccuracy < 0.0 ? uMissing : mix(uLow, uHigh, clamp(vAccuracy, 0.0, 1.0));
float chessScaled = vLevel * 10.0;
float chessContour = abs(fract(chessScaled - 0.5) - 0.5) / max(fwidth(chessScaled), 1e-4);
float chessLine = 1.0 - min(chessContour, 1.0);
diffuseColor.rgb = mix(chessRamp, uLine, chessLine * 0.55);`
      )
  }
  return material
}
