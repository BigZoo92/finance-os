import { expect, type Page, test } from '@playwright/test'
import { DEMO_ROUTES, expectDemoBadge, expectHealthyPage } from './support/bigzoo'

/**
 * Mission §9.1 scenario 7: domain isolation.
 * - Finance and Maison never download the three.js / React Three Fiber chunks (network log,
 *   chunk bodies inspected for three.js and R3F signatures);
 * - with every Rift and Chess endpoint failing (mocked 500), the hub, Finance and Maison stay
 *   usable, and the failing domains show their own error state instead of crashing.
 */

const THREE_SIGNATURES = [
  /WebGLRenderer/,
  /__THREE__/,
  /react-three-fiber|@react-three\/fiber|useThree/,
]

const collectScripts = (page: Page) => {
  const scripts: Array<{ url: string; body: Promise<string> }> = []
  page.on('response', response => {
    if (response.request().resourceType() !== 'script') return
    scripts.push({ url: response.url(), body: response.text().catch(() => '') })
  })
  return scripts
}

test.use({ viewport: { width: 1440, height: 900 } })

test('Finance and Maison never load three.js or R3F chunks', async ({ page }) => {
  const scripts = collectScripts(page)
  for (const route of ['/', ...DEMO_ROUTES]) {
    await page.goto(route, { waitUntil: 'networkidle' })
  }
  // Client-side navigation from the hub into Maison (route chunk loaded on demand).
  await page.goto('/', { waitUntil: 'networkidle' })
  await page
    .getByRole('region', { name: 'Univers' })
    .getByRole('link', { name: /^Maison\./ })
    .click()
  await expect(page.getByRole('heading', { level: 1, name: 'Maison' })).toBeVisible()
  await page.waitForLoadState('networkidle')

  expect(scripts.length).toBeGreaterThan(0)
  for (const script of scripts) {
    const body = await script.body
    for (const signature of THREE_SIGNATURES) {
      expect(signature.test(body), `${new URL(script.url).pathname} matches ${signature}`).toBe(
        false
      )
    }
  }

  // Control: a Rift scene route does load them, so the probe really detects the chunk.
  const riftScripts = collectScripts(page)
  await page.goto('/rift/duo', { waitUntil: 'networkidle' })
  const riftBodies = await Promise.all(riftScripts.map(script => script.body))
  const hasWebGl = await page.evaluate(() =>
    Boolean(document.createElement('canvas').getContext('webgl'))
  )
  if (hasWebGl) expect(riftBodies.some(body => /WebGLRenderer/.test(body))).toBe(true)
})

test('hub, Finance and Maison stay usable when Rift and Chess endpoints fail', async ({ page }) => {
  await page.route(/\/api\/(rift|chess)\//, route =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        code: 'INTERNAL_ERROR',
        message: 'mocked',
        retryable: true,
      }),
    })
  )
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.goto('/', { waitUntil: 'networkidle' })
  await expectHealthyPage(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Quatre univers' })).toBeVisible()

  for (const route of DEMO_ROUTES) {
    await page.goto(route, { waitUntil: 'networkidle' })
    await expectHealthyPage(page)
    await expectDemoBadge(page)
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Maison' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Par jour' })).toBeVisible()

  // Client navigation (browser fetches, so the mocks apply; SSR reads the API directly) into
  // the failing domains renders their own error states, the shell survives.
  for (const universe of [/^CHESS LAB\./, /^RIFT\/\/OS\./]) {
    await page.goto('/', { waitUntil: 'networkidle' })
    await page
      .getByRole('region', { name: 'Univers' })
      .getByRole('link', { name: universe })
      .click()
    await expect(page.locator('#main-content')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(/Application Error|Unhandled/)
    await expect(
      page
        .getByRole('alert')
        .or(page.getByText(/indisponible|Réessayer/i))
        .first()
    ).toBeVisible()
  }

  // Back to Finance after the failures: still fine.
  await page.goto('/depenses', { waitUntil: 'networkidle' })
  await expectHealthyPage(page)
  await expectDemoBadge(page)
  expect(pageErrors).toEqual([])
})
