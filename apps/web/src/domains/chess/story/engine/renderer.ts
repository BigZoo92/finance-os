import { HalfFloatType, NeutralToneMapping, WebGLRenderer, WebGLRenderTarget } from 'three'

/** The single WebGL context of the story, on a canvas the engine owns from start to end. */

export const createRenderer = (frame: HTMLElement) => {
  // A released context cannot be taken again on the same canvas: each start gets a new one.
  const canvas = document.createElement('canvas')
  const settings = { antialias: true, alpha: false, powerPreference: 'high-performance' } as const
  // Asked for here, not by three.js, which writes errors in the console when there is none.
  const context = canvas.getContext('webgl2', settings)
  if (!(context instanceof WebGL2RenderingContext)) throw new Error('WebGL is not available')
  const renderer = new WebGLRenderer({ canvas, context, ...settings })
  renderer.autoClear = false
  renderer.setClearColor(0x000000, 0)
  renderer.toneMapping = NeutralToneMapping
  renderer.toneMappingExposure = 1.02
  canvas.style.cssText = 'display:block;width:100%;height:100%'
  frame.append(canvas)
  return {
    renderer,
    release() {
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}

/** Marble and type of the two pages alive while one turns. */
export const createTurningTargets = () => {
  const marble = () => new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 })
  const type = () => new WebGLRenderTarget(1, 1, { depthBuffer: false })
  const targets = {
    marbleFrom: marble(),
    marbleTo: marble(),
    typeFrom: type(),
    typeTo: type(),
  }
  const all = Object.values(targets)
  return {
    ...targets,
    resize(width: number, height: number) {
      for (const target of all) target.setSize(width, height)
    },
    dispose() {
      for (const target of all) target.dispose()
    },
  }
}
