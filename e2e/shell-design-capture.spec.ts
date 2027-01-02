import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, type BrowserContextOptions, expect, type Page, test } from '@playwright/test'
import { mintSessionToken, SESSION_COOKIE_NAME } from './support/harness-session'
import { routeShortOwnerMaison } from './support/maison-owner'

/**
 * Shell, hub and Maison design capture (opt-in): SHELL_DESIGN_CAPTURE=<label> pnpm exec
 * playwright test e2e/shell-design-capture.spec.ts. Every surface at 1440 and 390, dark and
 * light, plus the open universe switcher, the mobile drawer and the owner Maison with 42 days
 * of history. Written to `.tmp/shell-design/<label>` (Playwright empties test-results).
 */

const LABEL = process.env.SHELL_DESIGN_CAPTURE
const DIR = join('.tmp', 'shell-design', LABEL ?? 'none')

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
} satisfies Record<string, BrowserContextOptions>
const SCHEMES = ['dark', 'light'] as const

const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle').catch(() => undefined)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(500)
}

const withPage = async (
  browser: Browser,
  options: BrowserContextOptions,
  owner: boolean,
  run: (page: Page) => Promise<void>
) => {
  const context = await browser.newContext({ ...options, reducedMotion: 'reduce' })
  if (owner) {
    await context.addCookies([
      {
        name: SESSION_COOKIE_NAME,
        value: mintSessionToken(),
        url: test.info().project.use.baseURL ?? 'http://127.0.0.1:3000',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ])
  }
  const page = await context.newPage()
  try {
    await run(page)
  } finally {
    await context.close()
  }
}

const shot = (page: Page, name: string, fullPage = true) =>
  page.screenshot({ path: join(DIR, `${name}.png`), fullPage })

/** Client navigation from the hub, so `/api/home/*` goes through the browser (routable). */
const openOwnerMaison = async (page: Page, state: 'healthy' | 'broken' = 'healthy') => {
  await routeShortOwnerMaison(page, { days: 42, state })
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.locator('a[href="/maison"]').first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Maison' })).toBeVisible()
  await settle(page)
}

test.describe('shell design capture', () => {
  test.skip(!LABEL, 'set SHELL_DESIGN_CAPTURE=<label> to capture')
  test.setTimeout(15 * 60_000)

  test('captures shell, hub, Maison and Finance', async ({ browser }) => {
    mkdirSync(DIR, { recursive: true })
    const pages = [
      ['hub', '/'],
      ['finance', '/finance'],
      ['depenses', '/depenses'],
      ['maison-demo', '/maison'],
    ] as const
    for (const [viewportName, options] of Object.entries(VIEWPORTS)) {
      for (const colorScheme of SCHEMES) {
        const contextOptions = { ...options, colorScheme }
        const suffix = `${viewportName}-${colorScheme}`
        for (const [name, path] of pages) {
          await withPage(browser, contextOptions, false, async page => {
            await page.goto(path, { waitUntil: 'networkidle' })
            await settle(page)
            await shot(page, `${name}-${suffix}`)
          })
        }
        await withPage(browser, contextOptions, true, async page => {
          await openOwnerMaison(page)
          await shot(page, `maison-owner-42d-${suffix}`)
        })
        await withPage(browser, contextOptions, true, async page => {
          await page.goto('/', { waitUntil: 'domcontentloaded' })
          await settle(page)
          await shot(page, `hub-owner-${suffix}`)
        })
        if (viewportName === 'desktop') {
          await withPage(browser, contextOptions, true, async page => {
            await page.goto('/', { waitUntil: 'domcontentloaded' })
            await settle(page)
            await page.getByRole('button', { name: /Changer d’univers/ }).click()
            await page.waitForTimeout(400)
            await shot(page, `switcher-owner-${suffix}`, false)
          })
          await withPage(browser, contextOptions, false, async page => {
            await page.goto('/rift/parties', { waitUntil: 'domcontentloaded' })
            await settle(page)
            await shot(page, `navbar-rift-${suffix}`, false)
          })
        } else {
          await withPage(browser, contextOptions, false, async page => {
            await page.goto('/finance', { waitUntil: 'networkidle' })
            await settle(page)
            await page.getByRole('button', { name: 'Plus' }).click()
            await page.waitForTimeout(500)
            await shot(page, `drawer-${suffix}`, false)
          })
        }
      }
    }
    await withPage(browser, { ...VIEWPORTS.desktop, colorScheme: 'dark' }, true, async page => {
      await openOwnerMaison(page, 'broken')
      await shot(page, 'maison-owner-broken-desktop-dark')
    })
  })
})
