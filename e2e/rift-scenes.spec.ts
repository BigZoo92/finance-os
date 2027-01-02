import { expect, type Page, test } from '@playwright/test'

/**
 * The duo constellation, last 3D frame of RIFT//OS: it renders without a console error, offers a
 * 2D view, falls back to it without WebGL, and never traps page scroll (the wheel scrolls the
 * page until the viewer engages the scene, touch keeps vertical panning).
 */
const PATH = '/rift/duo'
const LABEL = 'Constellation duo'

const collectErrors = (page: Page) => {
  const errors: string[] = []
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', error => errors.push(error.message))
  return errors
}

test('the duo constellation renders its 3D scene and a 2D view', async ({ page }) => {
  const errors = collectErrors(page)
  await page.goto(PATH)
  await expect(page.getByRole('heading', { level: 1, name: LABEL })).toBeVisible()
  const figure = page.getByRole('figure', { name: LABEL })
  await expect(figure.locator('canvas')).toBeVisible({ timeout: 20_000 })
  await figure.getByRole('button', { name: 'Vue 2D' }).click()
  await expect(figure.locator('canvas')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the duo constellation falls back to 2D without WebGL', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
      return (original as (this: HTMLCanvasElement, ...args: unknown[]) => unknown).call(
        this,
        type,
        ...rest
      )
    } as typeof HTMLCanvasElement.prototype.getContext
  })
  const errors = collectErrors(page)
  await page.goto(PATH)
  const figure = page.getByRole('figure', { name: LABEL })
  await expect(figure).toBeVisible()
  await expect(figure.locator('canvas')).toHaveCount(0)
  await expect(figure.getByText(/WebGL indisponible/)).toBeVisible()
  expect(errors).toEqual([])
})

test.describe('Rift 3D frames do not trap page scroll', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('the wheel scrolls the page until the scene is engaged', async ({ page }) => {
    await page.goto(PATH, { waitUntil: 'networkidle' })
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
