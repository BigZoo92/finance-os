import { expect, type Locator, type Page, test } from '@playwright/test'

/**
 * RIFT//OS scene ergonomics (skills-coverage findings routed to QA):
 * - /rift/infini is immersive: the navbars float over the canvas and never cover the Rift
 *   header nor its tabs (desktop and phone), content does not start flush at x=0;
 * - its primary action uses the Rift accent, not the Finance orange;
 * - a 3D frame never traps page scroll: the wheel scrolls the page until the viewer engages
 *   the scene, touch keeps vertical panning.
 */

const resolveAccent = (_page: Page, scope: Locator) =>
  scope.evaluate(element => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = 'var(--colors-domain-accent)'
    element.appendChild(probe)
    const color = getComputedStyle(probe).backgroundColor
    probe.remove()
    return color
  })

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

test.describe('Rift infinite navigation layout (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('the navbar never covers the Rift header and the primary action uses the Rift accent', async ({
    page,
  }) => {
    await page.goto('/rift/infini', { waitUntil: 'networkidle' })
    await expect(page.locator('[data-shell]')).toHaveAttribute('data-layout', 'immersive')
    const navbar = await page.locator('[data-shell] > header').first().boundingBox()
    const wordmark = await page.getByRole('link', { name: 'RIFT//OS, accueil' }).boundingBox()
    const tabs = await page.getByRole('navigation', { name: 'Sections RIFT//OS' }).boundingBox()
    expect(navbar && wordmark && tabs).toBeTruthy()
    if (!navbar || !wordmark || !tabs) return
    expect(overlaps(navbar, wordmark)).toBe(false)
    expect(overlaps(navbar, tabs)).toBe(false)
    expect(wordmark.x).toBeGreaterThanOrEqual(16)

    const enter = page.getByRole('button', { name: 'Entrer' })
    const accent = await resolveAccent(page, enter)
    expect(await enter.evaluate(element => getComputedStyle(element).backgroundColor)).toBe(accent)
    // The Rift accent is not the Finance signal orange.
    await page.goto('/finance', { waitUntil: 'networkidle' })
    expect(await resolveAccent(page, page.locator('[data-shell]'))).not.toBe(accent)
  })
})

test.describe('Rift infinite navigation layout (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the floating top row never covers the Rift header', async ({ page }) => {
    await page.goto('/rift/infini', { waitUntil: 'networkidle' })
    await expect(page.locator('[data-shell]')).toHaveAttribute('data-layout', 'immersive')
    const topRow = await page
      .locator('[data-shell] > div')
      .filter({ has: page.locator('a[href="/"]') })
      .first()
      .boundingBox()
    const eyebrow = await page.getByRole('link', { name: 'RIFT//OS, accueil' }).boundingBox()
    expect(topRow && eyebrow).toBeTruthy()
    if (!topRow || !eyebrow) return
    expect(overlaps(topRow, eyebrow)).toBe(false)
    expect(eyebrow.x).toBeGreaterThanOrEqual(16)
  })
})

test.describe('Rift 3D frames do not trap page scroll', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('the wheel scrolls the page until the scene is engaged', async ({ page }) => {
    await page.goto('/rift/identite', { waitUntil: 'networkidle' })
    const canvas = page.locator('canvas').first()
    test.skip((await canvas.count()) === 0, 'no WebGL in this browser: the 2D view is shown')
    await canvas.scrollIntoViewIfNeeded()
    // Touch keeps vertical page panning over the scene.
    expect(
      await canvas.evaluate(
        element => getComputedStyle(element.parentElement?.parentElement ?? element).touchAction
      )
    ).toBe('pan-y')

    const box = await canvas.boundingBox()
    if (!box) throw new Error('canvas without box')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const before = await page.evaluate(() => window.scrollY)
    await page.mouse.wheel(0, 400)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before)

    // Once engaged (click focuses the scene), the wheel zooms and the page stays put.
    const engaged = await canvas.boundingBox()
    if (!engaged) throw new Error('canvas without box')
    await page.mouse.click(engaged.x + engaged.width / 2, engaged.y + engaged.height / 2)
    const pinned = await page.evaluate(() => window.scrollY)
    await page.mouse.wheel(0, 400)
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => window.scrollY)).toBe(pinned)
  })
})
