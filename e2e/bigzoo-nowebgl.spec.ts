import { expect, test } from '@playwright/test'

/**
 * Mission §9.1 scenario 8, WebGL absent: Chromium launched with --disable-webgl and
 * --disable-3d-apis (its own worker, hence its own file). Every Rift scene must show its
 * accessible 2D view, without a console error.
 */
test.use({
  viewport: { width: 1440, height: 900 },
  launchOptions: { args: ['--disable-webgl', '--disable-3d-apis'] },
})

test('Rift scenes show their accessible 2D view without WebGL', async ({ page }) => {
  const problems: string[] = []
  page.on('console', message => {
    if (message.type() === 'error') problems.push(message.text())
  })
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`))

  await page.goto('/rift', { waitUntil: 'networkidle' })
  expect(
    await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl')))
  ).toBe(false)
  for (const route of ['/rift/identite', '/rift/infini', '/rift/lab', '/rift/champions']) {
    await page.goto(route, { waitUntil: 'networkidle' })
    await expect(page.getByText('Vue 2D (WebGL indisponible)').first()).toBeVisible()
    await expect(page.locator('canvas')).toHaveCount(0)
    await page.screenshot({
      path: `test-results/bigzoo-qa/nowebgl${route.replaceAll('/', '-')}.png`,
      fullPage: false,
    })
  }
  // The 2D ring of /rift/infini still links every section.
  await page.goto('/rift/infini', { waitUntil: 'networkidle' })
  await expect(page.locator('figure ol a').first()).toBeVisible()
  expect(problems).toEqual([])
})
