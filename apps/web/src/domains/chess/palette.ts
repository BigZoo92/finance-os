/**
 * CHESS LAB scene palette (contract §4: scene palettes stay local to the domain).
 * Used only by the board, posters and 3D scenes, which are art objects that keep
 * the same obsidian, ivory and polished brass material in light and dark themes.
 */
export const SCENE = {
  obsidian: '#0b0c0e',
  basalt: '#16181c',
  graphite: '#2a2d33',
  metal: '#8d8f94',
  ivory: '#efe9dc',
  bone: '#cfc6b4',
  ember: '#d9774a',
  brass: '#d8b770',
  brassDeep: '#7d6024',
  brassPale: '#f1e2bd',
  /**
   * Cool pole of the performance scale (below expectation), paired with brass above.
   * Validated with the dataviz palette checker on obsidian: CVD separation from the
   * metal midpoint 9.5 (protan), above the 8 target; the old #6f86a0 measured 4.4.
   */
  slate: '#5b8fd0',
} as const
