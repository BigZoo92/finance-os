import { expect, type Page, test } from '@playwright/test'

/**
 * Mission §9.1 scenario 8, WebGL absent: Chromium launched with --disable-webgl and
 * --disable-3d-apis (its own worker, hence its own file). Both stories turn into a static page
 * that keeps every chapter, and the duo constellation shows its 2D view, without an error.
 */
test.use({
  viewport: { width: 1440, height: 900 },
  launchOptions: { args: ['--disable-webgl', '--disable-3d-apis'] },
})

const watch = (page: Page) => {
  const problems: string[] = []
  page.on('console', message => {
    if (message.type() === 'error') problems.push(message.text())
  })
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`))
  return problems
}

for (const route of ['/chess', '/rift']) {
  test(`${route} keeps every chapter without WebGL`, async ({ page }) => {
    const problems = watch(page)
    await page.goto(route, { waitUntil: 'networkidle' })
    expect(
      await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl')))
    ).toBe(false)
    await expect(page.locator('[data-mode=static]')).toHaveCount(1)
    const sections = page.locator('[data-story-section]')
    const total = await sections.count()
    expect(total).toBeGreaterThan(4)
    for (let index = 0; index < total; index += 1) {
      const section = sections.nth(index)
      await section.scrollIntoViewIfNeeded()
      await expect(section.getByRole('heading').first()).toHaveText(/\S/)
      const box = await section.boundingBox()
      expect(box?.height, `chapter ${index}`).toBeGreaterThan(200)
    }
    await page.screenshot({
      path: `test-results/bigzoo-qa/nowebgl${route.replaceAll('/', '-')}.png`,
      fullPage: true,
    })
    expect(problems).toEqual([])
  })
}

test('the duo constellation shows its 2D view without WebGL', async ({ page }) => {
  const problems = watch(page)
  await page.goto('/rift/duo', { waitUntil: 'networkidle' })
  await expect(page.getByText('Vue 2D (WebGL indisponible)').first()).toBeVisible()
  await expect(page.locator('canvas')).toHaveCount(0)
  expect(problems).toEqual([])
})
