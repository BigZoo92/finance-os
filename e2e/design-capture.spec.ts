import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

/**
 * Design capture (opt-in): DESIGN_CAPTURE=<label> pnpm exec playwright test e2e/design-capture.spec.ts
 * One pass over every user-facing page in demo mode: a full-page light desktop shot, a dark phone
 * shot, the cumulative layout shift and console errors. The same run before and after a design pass
 * gives like-for-like comparisons. Skipped unless DESIGN_CAPTURE is set.
 */

const LABEL = process.env.DESIGN_CAPTURE
const PAGES = [
  ['hub', '/'],
  ['cockpit', '/finance'],
  ['depenses', '/depenses'],
  ['patrimoine', '/patrimoine'],
  ['objectifs', '/objectifs'],
  ['investissements', '/investissements'],
  ['inv-performance', '/investissements/performance'],
  ['inv-rapport', '/investissements/rapport'],
  ['inv-flash', '/investissements/flash'],
  ['inv-graphe', '/investissements/graphe'],
  ['inv-simulation', '/investissements/simulation'],
  ['advisor', '/ia'],
  ['chat', '/ia/chat'],
  ['memoire', '/ia/memoire'],
  ['strategie', '/ia/strategie-investissement'],
  ['laboratoire', '/ia/laboratoire'],
  ['radar', '/radar'],
  ['signaux', '/signaux'],
  ['social', '/social-intelligence'],
  ['actualites', '/actualites'],
  ['marches', '/marches'],
  ['orchestration', '/orchestration'],
  ['couts', '/couts'],
  ['integrations', '/integrations'],
  ['sante', '/sante'],
  ['lab', '/lab'],
  ['login', '/login'],
] as const

test.describe('design capture', () => {
  test.skip(!LABEL, 'set DESIGN_CAPTURE=<label> to capture')
  test.setTimeout(10 * 60_000)

  test('captures every page', async ({ browser }) => {
    // Outside test-results: Playwright empties that folder at the start of every run.
    const dir = join('.tmp', 'design', LABEL ?? 'none')
    mkdirSync(dir, { recursive: true })
    const report: Record<string, unknown> = {}
    for (const [name, path] of PAGES) {
      const desktop = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: 'light',
      })
      const page = await desktop.newPage()
      const errors: string[] = []
      page.on(
        'console',
        message => message.type() === 'error' && errors.push(message.text().slice(0, 160))
      )
      await page.addInitScript(() => {
        ;(window as unknown as { __cls: number }).__cls = 0
        new PerformanceObserver(list => {
          for (const entry of list.getEntries() as Array<
            PerformanceEntry & { value: number; hadRecentInput: boolean }
          >) {
            if (!entry.hadRecentInput) (window as unknown as { __cls: number }).__cls += entry.value
          }
        }).observe({ type: 'layout-shift', buffered: true })
      })
      const response = await page.goto(path, { waitUntil: 'networkidle' })
      await page.waitForTimeout(600)
      const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls)
      await page.screenshot({
        path: join(dir, `${name}-desktop.png`),
        fullPage: true,
        clip: undefined,
      })
      await desktop.close()

      const phone = await browser.newContext({
        viewport: { width: 390, height: 844 },
        colorScheme: 'dark',
        isMobile: true,
        hasTouch: true,
      })
      const mobile = await phone.newPage()
      await mobile.goto(path, { waitUntil: 'networkidle' })
      await mobile.waitForTimeout(400)
      const overflow = await mobile.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      await mobile.screenshot({ path: join(dir, `${name}-mobile.png`) })
      await phone.close()

      report[name] = {
        path,
        status: response?.status() ?? null,
        cls: Math.round(cls * 1000) / 1000,
        overflowPx: overflow,
        errors,
      }
    }
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2))
    expect(Object.keys(report)).toHaveLength(PAGES.length)
  })
})
