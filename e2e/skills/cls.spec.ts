import { test } from '@playwright/test'

// CLS probe (evidence for docs/bigzoo-os/skills-coverage.md). Reports only; never fails.
for (const [path, width, height] of [
  ['/', 390, 844],
  ['/maison', 390, 844],
  ['/rift/infini', 390, 844],
  ['/chess', 390, 844],
  ['/', 1440, 900],
] as const) {
  test(`cls ${path} @${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => {
      ;(window as unknown as { __cls: number }).__cls = 0
      new PerformanceObserver(list => {
        for (const entry of list.getEntries() as unknown as Array<{
          value: number
          hadRecentInput: boolean
        }>) {
          if (!entry.hadRecentInput) (window as unknown as { __cls: number }).__cls += entry.value
        }
      }).observe({ type: 'layout-shift', buffered: true })
    })
    await page.goto(path, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1500)
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls)
    console.log(`CLS ${path}@${width} ${cls.toFixed(4)}`)
  })
}
