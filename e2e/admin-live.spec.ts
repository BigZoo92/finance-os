import { expect, type Page, test } from '@playwright/test'

/**
 * Admin paths against a real stack: a real login through the web `/api` proxy, a real session
 * cookie, the API reading a real (empty or seeded) database. The other specs mock `/api/auth/me`;
 * this one proves the admin session end to end, so it never runs against the owner's stack.
 *
 * Opt-in: start a throwaway stack, then
 *   E2E_BASE_URL=http://127.0.0.1:<web port> E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… \
 *     pnpm test:e2e e2e/admin-live.spec.ts
 * (E2E_BASE_URL makes playwright.config.ts start no server of its own).
 */
const email = process.env.E2E_ADMIN_EMAIL ?? ''
const password = process.env.E2E_ADMIN_PASSWORD ?? ''

const APP_ERRORS = /Internal Server Error|Application Error|Cannot GET|Unhandled/i
const ADMIN_ROUTES = [
  '/',
  '/finance',
  '/depenses',
  '/patrimoine',
  '/investissements',
  '/investissements/performance',
  '/investissements/flash',
  '/investissements/rapport',
  '/investissements/simulation',
  '/investissements/graphe',
  '/investissements/reglages',
  '/objectifs',
  '/ia',
  '/ia/chat',
  '/ia/memoire',
  '/ia/trading-lab',
  '/ia/laboratoire',
  '/radar',
  '/social-intelligence',
  '/orchestration',
  '/couts',
  '/integrations',
  '/sante',
] as const

const login = async (page: Page) => {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.getByLabel('Email').fill(email)
  await page.locator('#password').fill(password)
  await page.locator('#password').press('Enter')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByText('ADMIN', { exact: true })).toBeVisible()
}

test.describe('admin session against a live stack', () => {
  test.skip(
    !process.env.E2E_BASE_URL || !email || !password,
    'opt-in: E2E_BASE_URL, E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD'
  )
  test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })

  test('rejects wrong credentials without leaking details', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' })
    await page.getByLabel('Email').fill(email)
    await page.locator('#password').fill(`${password}-wrong`)
    await page.locator('#password').press('Enter')
    await expect(page.getByText('Identifiants incorrects')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(/request id|stack|INVALID_CREDENTIALS/i)
    const me = await page.request.get('/api/auth/me')
    expect((await me.json()).mode).toBe('demo')
  })

  test('logs in, renders every admin route without a server error, and logs out', async ({
    page,
  }) => {
    test.setTimeout(300_000)
    const pageErrors: string[] = []
    const serverErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    page.on('response', response => {
      const url = new URL(response.url())
      // A 500 is a bug; a 503 is the documented fail-soft answer of a disabled provider.
      if (url.pathname.startsWith('/api/') && response.status() === 500) {
        serverErrors.push(`${response.request().method()} ${url.pathname} ${response.status()}`)
      }
    })

    await login(page)
    for (const route of ADMIN_ROUTES) {
      await page.goto(route, { waitUntil: 'networkidle' })
      await expect(page.locator('#main-content'), route).toBeVisible()
      await expect(page.locator('body'), route).not.toContainText(APP_ERRORS)
      // The session holds on every page: never silently back to demo figures.
      await expect(page.getByText('ADMIN', { exact: true }), route).toBeVisible()
      await expect(page.locator('[data-demo-badge]:visible'), route).toHaveCount(0)
    }

    const navbar = page.getByRole('navigation', { name: 'Navigation principale' })
    await navbar.getByRole('button', { name: /Ops/ }).click()
    await expect(page.getByRole('link', { name: /Orchestration/ })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: 'Menu utilisateur' }).click()
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page.locator('[data-demo-badge]:visible')).toBeVisible()
    const me = await page.request.get('/api/auth/me')
    expect((await me.json()).mode).toBe('demo')

    expect(pageErrors).toEqual([])
    expect(serverErrors).toEqual([])
  })
})
