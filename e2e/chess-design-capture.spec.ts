import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from '@playwright/test'

/**
 * CHESS LAB design capture (opt-in): CHESS_DESIGN_CAPTURE=<label> pnpm exec playwright test
 * e2e/chess-design-capture.spec.ts. Every section at 1440 and 390, dark and light. Written to
 * test-results/chess-design/<label>/ (never committed). Skipped unless the variable is set.
 */
const LABEL = process.env.CHESS_DESIGN_CAPTURE
const SECTIONS = [
  ['overview', '/chess'],
  ['ouvertures', '/chess/ouvertures'],
  ['parties', '/chess/parties'],
  ['partie', '/chess/parties/showcase-004'],
  ['entrainement', '/chess/entrainement'],
  ['parcours', '/chess/parcours'],
  ['reglages', '/chess/reglages'],
] as const
const VIEWPORTS = [
  ['1440', { width: 1440, height: 900 }],
  ['390', { width: 390, height: 844 }],
] as const

test.describe('chess design capture', () => {
  test.skip(!LABEL, 'set CHESS_DESIGN_CAPTURE=<label> to capture')
  test.setTimeout(15 * 60_000)

  test('captures every CHESS LAB section', async ({ browser }) => {
    const dir = join('test-results', 'chess-design', LABEL ?? 'none')
    mkdirSync(dir, { recursive: true })
    for (const scheme of ['dark', 'light'] as const) {
      for (const [vpName, viewport] of VIEWPORTS) {
        const context = await browser.newContext({ viewport, colorScheme: scheme })
        const page = await context.newPage()
        for (const [name, path] of SECTIONS) {
          await page.goto(path, { waitUntil: 'networkidle' })
          await page.waitForTimeout(900)
          await page.screenshot({
            path: join(dir, `${name}-${vpName}-${scheme}.png`),
            fullPage: true,
          })
        }
        await context.close()
      }
    }
  })
})
