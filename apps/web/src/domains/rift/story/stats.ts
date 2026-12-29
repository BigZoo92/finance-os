/** Official growth of a champion statistic between levels 1 and 18. */
export const MAX_LEVEL = 18

export const statAtLevel = (base: number, growth: number, level: number) =>
  base + growth * (level - 1) * (0.7025 + 0.0175 * (level - 1))

/** Attack speed grows as a percentage of its base. */
export const attackSpeedAtLevel = (base: number, growthPercent: number, level: number) =>
  base * (1 + statAtLevel(0, growthPercent, level) / 100)
