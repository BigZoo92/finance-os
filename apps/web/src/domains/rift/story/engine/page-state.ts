import { CHAMPIONS } from '../kit'

/** A stamp no shader animation can still be playing. */
export const LONG_AGO = -99

export const MAX_WAVES = 3
export const MAX_SPOTS = 6
export const MAX_CUTS = 6

/**
 * What the pages are printed with, mutated in place by the scenes and read once per frame by
 * the renderer. Screen points are 0 to 1 from the bottom left, stamps are engine seconds.
 */
export const createPageState = () => ({
  /** Splash focus of the four champions, x and y in turn. */
  focus: new Float32Array(CHAMPIONS.flatMap(({ skins }) => skins[0]?.focus ?? [0.5, 0.5])),
  letterEdges: new Float32Array([0, 0.25, 0.5, 0.75, 1]),
  letterMiddle: 0.52,
  plate: new Float32Array([0.5, 0.5]),

  globeRotation: new Float32Array([0.4, 0.12]),
  pulseAt: LONG_AGO,
  /** Champion lit on the globe, -2 for none (rows of other champions print -1). */
  selectedRow: -2,
  boardAccent: CHAMPIONS[0]?.tone.accent ?? '',

  charge: 0,
  chargeAt: new Float32Array([0.45, 0.5]),
  waves: new Float32Array(MAX_WAVES * 3).fill(LONG_AGO),

  cuts: new Float32Array(MAX_CUTS * 4),
  cutWidths: new Float32Array(MAX_CUTS),

  lens: new Float32Array([0.45, 0.5]),
  elementFrom: 0,
  elementTo: 0,
  elementMix: 9,
  burstAt: LONG_AGO,

  spots: new Float32Array(MAX_SPOTS * 3).fill(LONG_AGO),
  venomBurstAt: LONG_AGO,
})
export type PageState = ReturnType<typeof createPageState>
