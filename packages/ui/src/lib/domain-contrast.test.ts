import { DOMAIN_PALETTES, financeOsPreset } from '@finance-os/styled-system/preset'
import { describe, expect, it } from 'vitest'

/**
 * WCAG 2.x contrast proof for the BigZoo-OS domain accents (DESIGN.md Domains), light and dark.
 * Accent is an indicator and fill color: 3:1 against the canvas and the card (UI components).
 * Text drawn on an accent fill or on the muted wash needs 4.5:1. Maison, RIFT//OS and CHESS LAB
 * accents also reach 4.5:1 on the canvas so a domain may use them as text; Finance keeps the
 * signal orange of `primary`, which stays an indicator color in light mode.
 */

const luminance = (hex: string) => {
  const channels = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
  const [r, g, b] = channels.map(value =>
    value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  ) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrastRatio = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

type ThemedValue = { value: { base: string; _dark: string } }
const colors = financeOsPreset.theme?.extend?.semanticTokens?.colors as unknown as Record<
  string,
  ThemedValue | Record<string, ThemedValue>
>
const themed = (token: ThemedValue, mode: 0 | 1) =>
  mode === 0 ? token.value.base : token.value._dark
const surfaces = colors.surface as Record<string, ThemedValue>
const foreground = colors.foreground as ThemedValue

const MODES = [
  ['light', 0],
  ['dark', 1],
] as const

describe('domain accent contrast', () => {
  for (const [domain, palette] of Object.entries(DOMAIN_PALETTES)) {
    for (const [modeName, mode] of MODES) {
      describe(`${domain} ${modeName}`, () => {
        const accent = palette.accent[mode]
        const canvas = themed(surfaces[0] as ThemedValue, mode)
        const card = themed(surfaces[1] as ThemedValue, mode)

        it('accent reaches 3:1 on the canvas and the card (UI)', () => {
          expect(contrastRatio(accent, canvas)).toBeGreaterThanOrEqual(3)
          expect(contrastRatio(accent, card)).toBeGreaterThanOrEqual(3)
        })

        it('text on the accent fill reaches 4.5:1', () => {
          expect(contrastRatio(palette.accentForeground[mode], accent)).toBeGreaterThanOrEqual(4.5)
        })

        it('foreground text on the muted wash reaches 4.5:1', () => {
          expect(
            contrastRatio(themed(foreground, mode), palette.accentMuted[mode])
          ).toBeGreaterThanOrEqual(4.5)
        })

        // Finance light keeps the primary orange (3.20:1 on the canvas): indicator only.
        const textMinimum = domain === 'finance' && mode === 0 ? 3 : 4.5
        it(`accent as text on the canvas reaches ${textMinimum}:1`, () => {
          expect(contrastRatio(accent, canvas)).toBeGreaterThanOrEqual(textMinimum)
        })
      })
    }
  }

  it('Finance accent stays the primary signal orange', () => {
    const primary = (colors.primary as Record<string, ThemedValue>).DEFAULT as ThemedValue
    expect(DOMAIN_PALETTES.finance.accent).toEqual([primary.value.base, primary.value._dark])
  })

  it('the semantic tokens resolve per data-domain in light and dark', () => {
    const domainTokens = colors.domain as Record<string, { value: Record<string, string> }>
    const accent = domainTokens.accent?.value ?? {}
    expect(accent.base).toBe(DOMAIN_PALETTES.finance.accent[0])
    expect(accent._domainRift).toBe(DOMAIN_PALETTES.rift.accent[0])
    expect(accent._domainChessDark).toBe(DOMAIN_PALETTES.chess.accent[1])
    expect(accent._domainHomeDark).toBe(DOMAIN_PALETTES.home.accent[1])
  })
})
