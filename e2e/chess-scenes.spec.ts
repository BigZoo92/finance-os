import { expect, type Page, test } from '@playwright/test'

/**
 * CHESS LAB and Rift Duo scenes (C-07, C-09, C-11, C-12, C-13, L-22): each route
 * renders its lazy 3D scene without console errors, offers the 2D view, and falls
 * back to 2D when WebGL is absent. Visitor mode, synthetic showcase only.
 */
const SCENES = [
  { path: '/chess/identite', heading: 'Identité', label: 'Sculpture ADN' },
  { path: '/chess/ouvertures', heading: 'Ouvertures', label: 'Galaxie des ouvertures' },
  { path: '/chess/mind-lab', heading: 'Mind Lab', label: 'Paysage du tilt en relief' },
  { path: '/chess/parties/showcase-004', heading: 'Analyse', label: 'Multivers en relief' },
  { path: '/rift/duo', heading: 'Constellation duo', label: 'Constellation duo' },
] as const

const collectErrors = (page: Page) => {
  const errors: string[] = []
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', error => errors.push(error.message))
  return errors
}

for (const scene of SCENES) {
  test(`${scene.path} renders its 3D scene and a 2D view`, async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto(scene.path)
    await expect(page.getByRole('heading', { level: 1, name: scene.heading })).toBeVisible()
    const figure = page.getByRole('figure', { name: scene.label })
    await expect(figure.locator('canvas')).toBeVisible({ timeout: 20_000 })
    await figure.getByRole('button', { name: 'Vue 2D' }).click()
    await expect(figure.locator('canvas')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test(`${scene.path} falls back to 2D without WebGL`, async ({ page }) => {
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
    await page.goto(scene.path)
    const figure = page.getByRole('figure', { name: scene.label })
    await expect(figure).toBeVisible()
    await expect(figure.locator('canvas')).toHaveCount(0)
    await expect(figure.getByText(/WebGL indisponible/)).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('chess twin shows the baseline evaluation and the engine label stays on the multiverse', async ({
  page,
}) => {
  const errors = collectErrors(page)
  await page.goto('/chess/jumeau')
  await expect(page.getByRole('heading', { level: 1, name: 'Jumeau' })).toBeVisible()
  await expect(page.getByRole('cell', { name: /kNN exact/ })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Moyenne globale' })).toBeVisible()
  await expect(page).toHaveTitle(/CHESS LAB/)
  await page.goto('/chess/parties/showcase-004')
  await expect(page.getByText('Continuations moteur, pas une prédiction humaine.')).toBeVisible()
  expect(errors).toEqual([])
})
