import { mkdirSync } from 'node:fs'
import { test } from '@playwright/test'

// Evidence capture for docs/bigzoo-os/skills-coverage.md (demo mode). Not a regression test.
const OUT = process.env.SKILLS_SHOT_DIR ?? 'test-results/skills'
const targets: Array<[string, string, number, number]> = [
  ['hub-desktop', '/', 1440, 900],
  ['hub-mobile', '/', 390, 844],
  ['maison', '/maison', 1440, 900],
  ['rift-infini', '/rift/infini', 1440, 900],
  ['chess-mobile', '/chess', 390, 844],
  ['finance-mobile', '/finance', 390, 844],
]
mkdirSync(OUT, { recursive: true })
for (const [name, path, width, height] of targets) {
  test(`capture ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto(path, { waitUntil: 'networkidle' })
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    console.log(`${name} overflowX=${overflow} title=${await page.title()}`)
  })
}
