/**
 * CHESS LAB scene palette (contract §4: scene palettes stay local to the domain).
 * Used only by the board, posters and 3D scenes, which are art objects that keep
 * the same obsidian and ivory material in light and dark themes.
 */
export const SCENE = {
  obsidian: '#0b0c0e',
  basalt: '#16181c',
  graphite: '#2a2d33',
  metal: '#8d8f94',
  ivory: '#efe9dc',
  bone: '#cfc6b4',
  ember: '#d9774a',
} as const
