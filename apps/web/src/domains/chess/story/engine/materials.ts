import {
  type Data3DTexture,
  DataTexture,
  DoubleSide,
  FrontSide,
  LinearFilter,
  MeshPhysicalMaterial,
  RGBAFormat,
  RepeatWrapping,
  ShadowMaterial,
  Vector3,
} from 'three'
import { CRACK_MAP_HEIGHT, CRACK_MAP_WIDTH } from './crack-map'
import {
  halftoneShadow,
  marbleColor,
  marbleEmissive,
  marbleFragmentHead,
  marbleMetalness,
  marbleRoughness,
  marbleVertexBody,
  marbleVertexHead,
} from './shaders/marble'

interface MarbleOptions {
  readonly tint?: number
  readonly roughness?: number
  /** Carries the turnaround cracks: the whole king only. */
  readonly cracks?: boolean
  /** Broken piece: its inner faces are bronze. */
  readonly shard?: boolean
}

export const createMaterials = (noise: Data3DTexture, crackPixels: Uint8Array<ArrayBuffer>) => {
  const cracks = new DataTexture(crackPixels, CRACK_MAP_WIDTH, CRACK_MAP_HEIGHT, RGBAFormat)
  cracks.wrapS = RepeatWrapping
  cracks.magFilter = LinearFilter
  cracks.minFilter = LinearFilter
  cracks.needsUpdate = true
  const uniforms = {
    uNoise: { value: noise },
    uCracks: { value: cracks },
    uCrackReveal: { value: 0 },
    /** Number of the lit crack counted from 1, 0 for none. */
    uCrackSelected: { value: 0 },
    uStoneTime: { value: 0 },
  }
  const shadowUniforms = {
    uDot: { value: 7 },
    uCentre: { value: new Vector3() },
    uFade: { value: 9 },
  }

  const marble = ({
    tint = 0xf4f1ee,
    roughness = 0.34,
    cracks: hasCracks = false,
    shard = false,
  }: MarbleOptions = {}) => {
    const material = new MeshPhysicalMaterial({
      color: tint,
      roughness,
      clearcoat: 0.35,
      clearcoatRoughness: 0.2,
      side: shard ? DoubleSide : FrontSide,
    })
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', marbleVertexHead)
        .replace('#include <begin_vertex>', marbleVertexBody)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', marbleFragmentHead)
        .replace('#include <color_fragment>', marbleColor({ cracks: hasCracks, shard }))
        .replace('#include <roughnessmap_fragment>', marbleRoughness)
        .replace('#include <metalnessmap_fragment>', marbleMetalness)
        .replace('#include <emissivemap_fragment>', marbleEmissive)
    }
    material.customProgramCacheKey = () => `marble-${hasCracks}-${shard}`
    return material
  }

  const shadow = new ShadowMaterial({ color: 0x160a07, transparent: true })
  shadow.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shadowUniforms)
    shader.vertexShader = shader.vertexShader.replace(
      'void main() {',
      'varying vec3 vWorld;\nvoid main() {\nvWorld = (modelMatrix * vec4(position, 1.)).xyz;'
    )
    const source = shader.fragmentShader
    shader.fragmentShader = source
      .replace(
        'void main() {',
        'uniform float uDot, uFade;\nuniform vec3 uCentre;\nvarying vec3 vWorld;\nvoid main() {'
      )
      .replace('gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );', halftoneShadow)
  }

  const white = marble()
  const materials = {
    white,
    black: marble({ tint: 0x17151a, roughness: 0.2 }),
    cracked: marble({ cracks: true }),
    shard: marble({ shard: true }),
    /** Instanced stones: three compiles them apart, they keep their own colours. */
    pawns: marble(),
    blocks: marble(),
    shadow,
  }
  return {
    ...materials,
    uniforms,
    shadowUniforms,
    dispose() {
      cracks.dispose()
      noise.dispose()
      for (const material of Object.values(materials)) material.dispose()
    },
  }
}
export type Materials = ReturnType<typeof createMaterials>
