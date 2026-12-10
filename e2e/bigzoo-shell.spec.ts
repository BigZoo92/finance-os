import { expect, type Page, test } from '@playwright/test'

// BigZoo-OS platform shell in demo mode: the hub at /, the Finance cockpit at /finance, the
// domain theming attribute, the persistent demo badge and the login reachable from the hub.
// Screenshots land in test-results/ (not committed).
const SHOT_DIR = 'test-results/bigzoo-shell'

const APP_ERRORS = /Internal Server Error|Application Error|Cannot GET|Unhandled/i

const expectHealthyPage = async (page: Page) => {
  await expect(page.locator('#main-content')).toBeVisible()
  await expect(page.locator('body')).not.toContainText(APP_ERRORS)
}

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
] as const) {
  test.describe(`BigZoo-OS shell (${viewport.name}, demo)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('hub at / lists the four universes and reaches the login', async ({ page }) => {
      await page.goto('/', { waitUntil: 'networkidle' })
      await expectHealthyPage(page)
      await expect(page).toHaveTitle('BigZoo-OS')
      await expect(page.getByRole('heading', { level: 1, name: 'Quatre univers' })).toBeVisible()

      const universes = page.getByRole('region', { name: 'Univers' })
      for (const name of ['Finance', 'Maison', 'RIFT//OS', 'CHESS LAB']) {
        await expect(universes.getByRole('link', { name: new RegExp(`^${name}\\.`) })).toBeVisible()
      }
      await expect(universes.getByRole('link', { name: /^Finance\..*Démo/ })).toBeVisible()
      await expect(universes.getByRole('link', { name: /^RIFT\/\/OS\..*Public/ })).toBeVisible()
      await expect(page.locator('[data-shell]')).not.toHaveAttribute('data-domain')
      await expect(page.locator('[data-demo-badge]:visible')).toHaveCount(0)
      await page.screenshot({ path: `${SHOT_DIR}/${viewport.name}-hub.png`, fullPage: true })

      await page.getByRole('link', { name: 'Se connecter' }).click()
      await expect(page).toHaveURL(/\/login/)
      await expect(page.getByRole('heading', { level: 1, name: /BigZoo\s*OS/i })).toBeVisible()
      await expect(page).toHaveTitle('Connexion | BigZoo-OS')
      await page.screenshot({ path: `${SHOT_DIR}/${viewport.name}-login.png`, fullPage: false })
    })

    for (const route of ['/finance', '/depenses']) {
      test(`${route} is a Finance route with the persistent demo badge`, async ({ page }) => {
        await page.goto(route, { waitUntil: 'networkidle' })
        await expectHealthyPage(page)
        await expect(page.locator('[data-shell]')).toHaveAttribute('data-domain', 'finance')
        await expect(page.locator('body')).toHaveAttribute('data-domain', 'finance')
        const badge = page.locator('[data-demo-badge]:visible')
        await expect(badge).toHaveCount(1)
        await expect(badge).toContainText('Mode démo')
        await expect(badge).toContainText('Données fictives')
        await page.screenshot({
          path: `${SHOT_DIR}/${viewport.name}${route.replaceAll('/', '-')}.png`,
          fullPage: false,
        })
      })
    }
  })
}

test.describe('BigZoo-OS universe switcher (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('switches from Finance back to the hub', async ({ page }) => {
    await page.goto('/depenses', { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: /Changer d’univers, actuel Finance/ }).click()
    const universes = page.getByRole('navigation', { name: 'Univers' })
    await expect(universes.getByRole('link')).toHaveCount(5)
    await expect(universes.getByRole('link', { name: /Finance/ })).toHaveAttribute(
      'aria-current',
      'page'
    )
    await universes.getByRole('link', { name: /Accueil/ }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Quatre univers' })).toBeVisible()
  })
})
