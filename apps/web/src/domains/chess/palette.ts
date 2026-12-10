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

const hexToRgb = (hex: string) => {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255] as const
}

/** Linear interpolation between two hex colours (t clamped to [0, 1]). */
export const mixHex = (from: string, to: string, t: number) => {
  const k = Math.max(0, Math.min(1, t))
  const a = hexToRgb(from)
  const b = hexToRgb(to)
  return `#${a
    .map((channel, i) =>
      Math.round(channel + ((b[i] ?? 0) - channel) * k)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}

/**
 * Diverging performance colour: slate below 50 %, metal grey at 50 %, brass above.
 * Null (no decided games) stays graphite, never the midpoint.
 */
export const performanceColor = (score: number | null) => {
  if (score === null) return SCENE.graphite
  return score < 0.5
    ? mixHex(SCENE.slate, SCENE.metal, score / 0.5)
    : mixHex(SCENE.metal, SCENE.brass, (score - 0.5) / 0.5)
}

/** Sequential decision-quality colour: deep bronze (low) to pale brass (high). */
export const qualityColor = (t: number | null) =>
  t === null ? SCENE.graphite : mixHex(SCENE.brassDeep, SCENE.brassPale, t)
