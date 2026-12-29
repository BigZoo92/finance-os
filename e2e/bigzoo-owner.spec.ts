import { expect, type Page, test } from '@playwright/test'
import { expectDemoBadge } from './support/bigzoo'
import { isHarnessStack, mintSessionToken, SESSION_COOKIE_NAME } from './support/harness-session'

/**
 * Mission §9.1 scenario 3: the owner boundary.
 *
 * The harness API has no real password hash nor database, so the owner session is minted with
 * the harness-only secret (e2e/support/harness-session.ts). With every source unreachable the
 * private views must show an unavailable or `Non configuré` state, never the demo fixtures.
 * Logout then clears the client cache; back and reload reveal nothing private.
 * The negative API tests run on any stack.
 */

const ownerCookie = (baseURL: string, value = mintSessionToken()) => ({
  name: SESSION_COOKIE_NAME,
  value,
  url: baseURL,
  httpOnly: true,
  sameSite: 'Lax' as const,
})

const expectNoFixtures = async (page: Page) => {
  await expect(page.locator('[data-demo-badge]:visible')).toHaveCount(0)
  await expect(page.locator('[data-provenance="demo"]:visible')).toHaveCount(0)
}

test.describe('owner session (harness only)', () => {
  test.skip(!isHarnessStack(), 'needs the harness session secret')
  // Owner SSR waits for the unreachable database (several seconds per panel).
  test.setTimeout(180_000)
  test.use({ viewport: { width: 1440, height: 900 } })

  test('private views never fall back to demo data, logout clears everything', async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([ownerCookie(baseURL ?? '')])
    const me = await page.request.get('/api/auth/me')
    expect((await me.json()).mode).toBe('admin')

    // Maison: unavailable (database unreachable) or Non configuré, never the fixtures.
    await page.goto('/maison', { waitUntil: 'domcontentloaded', timeout: 90_000 })
    await expect(
      page.getByText(/Données électricité indisponibles|Électricité non configurée/)
    ).toBeVisible({ timeout: 60_000 })
    await expectNoFixtures(page)
    await expect(page.getByRole('heading', { name: 'Par jour' })).toHaveCount(0)

    // Rift owner settings: the storage is not configured, said so explicitly.
    const riftSettings = await page.request.get('/api/rift/owner/settings')
    expect(riftSettings.status()).toBe(503)
    expect(riftSettings.headers()['cache-control']).toContain('no-store')
    // Chess owner reads fail closed (no showcase substituted for private data).
    const chessJournal = await page.request.get('/api/chess/owner/journal')
    expect(chessJournal.status()).toBeGreaterThanOrEqual(500)
    expect(await chessJournal.text()).not.toContain('"provenance":"showcase"')

    // Finance cockpit under the owner session: no demo badge.
    await page.goto('/finance', { waitUntil: 'domcontentloaded', timeout: 90_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Cockpit' })).toBeVisible()
    await expectNoFixtures(page)

    // Logout from the user menu.
    await page.getByRole('button', { name: 'Menu utilisateur' }).click()
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect
      .poll(async () =>
        (await context.cookies()).some(cookie => cookie.name === SESSION_COOKIE_NAME)
      )
      .toBe(false)
    await expect
      .poll(async () => (await (await page.request.get('/api/auth/me')).json()).mode)
      .toBe('demo')

    // Back to the owner page and reload: demo only, nothing private in the DOM.
    await page.goto('/maison', { waitUntil: 'networkidle' })
    await expectDemoBadge(page)
    await page.goBack({ waitUntil: 'networkidle' }).catch(() => undefined)
    await page.reload({ waitUntil: 'networkidle' })
    await expect(page.locator('body')).not.toContainText('Données privées')
    await page.goto('/maison', { waitUntil: 'networkidle' })
    await expectDemoBadge(page)
    await expect(page.locator('[data-provenance="private"]')).toHaveCount(0)
  })

  test('a stolen owner cookie still works after logout (stateless session, documented)', async ({
    request,
    baseURL,
  }) => {
    // Evidence for the report: logout only clears the browser cookie. A copied token stays
    // valid until AUTH_SESSION_TTL_DAYS (30 by default) because sessions are stateless HMAC.
    const token = mintSessionToken()
    const logout = await request.post('/api/auth/logout', {
      headers: { origin: baseURL ?? '', cookie: `${SESSION_COOKIE_NAME}=${token}` },
    })
    expect(logout.status()).toBeLessThan(400)
    const replay = await request.get('/api/auth/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    })
    test.info().annotations.push({
      type: 'finding',
      description: `replayed owner cookie after logout resolves mode=${(await replay.json()).mode}`,
    })
  })
})

test.describe('owner boundary: forged access never selects the owner scope', () => {
  const FORGED_HEADERS: Record<string, string>[] = [
    { 'x-finance-os-access-token': 'forged-token' },
    { authorization: 'Bearer forged-token' },
    { 'x-internal-token': 'forged-token' },
    { 'x-mode': 'admin', 'x-admin': 'true', 'x-user-mode': 'admin' },
    { 'x-forwarded-user': 'admin@example.test', 'x-remote-user': 'admin' },
  ]

  test('forged headers and query parameters stay in demo', async ({ request, baseURL }) => {
    for (const headers of FORGED_HEADERS) {
      const label = Object.keys(headers).join(',')
      const me = await request.get('/api/auth/me', { headers })
      expect((await me.json()).mode, label).toBe('demo')
      const overview = await request.get('/api/home/energy/overview', { headers })
      expect(await overview.text(), label).toContain('"provenance":"demo"')
      const write = await request.put('/api/rift/owner/publication', {
        headers: { ...headers, origin: baseURL ?? '' },
        data: { enabled: true },
      })
      expect(write.status(), label).toBe(403)
    }
    for (const query of ['?mode=private', '?mode=admin', '?scope=owner', '?provenance=private']) {
      const overview = await request.get(`/api/home/energy/overview${query}`)
      expect(await overview.text(), query).toContain('"provenance":"demo"')
      const rift = await request.get(`/api/rift/overview${query}`)
      expect((await rift.json()).provenance, query).toBe('showcase')
      const owner = await request.get(`/api/chess/owner/settings${query}`)
      expect(owner.status(), query).toBe(403)
    }
  })

  test('cookies from another secret, expired, future or non-admin are refused', async ({
    request,
  }) => {
    const now = Math.floor(Date.now() / 1000)
    const forged = {
      'other secret': mintSessionToken({ secret: 'another-deployment-secret-000000000000' }),
      expired: mintSessionToken({ issuedAtSeconds: now - 31 * 24 * 3600 }),
      'issued in the future': mintSessionToken({ issuedAtSeconds: now + 3600 }),
      'admin false': mintSessionToken({ payload: { admin: false, iat: now } }),
      'unsigned payload': `${Buffer.from(JSON.stringify({ admin: true, iat: now })).toString('base64url')}.`,
      'tampered signature': `${mintSessionToken().slice(0, -2)}xx`,
    }
    for (const [label, token] of Object.entries(forged)) {
      const headers = { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      const me = await request.get('/api/auth/me', { headers })
      expect((await me.json()).mode, label).toBe('demo')
      const owner = await request.get('/api/chess/owner/journal', { headers })
      expect(owner.status(), label).toBe(403)
    }
  })

  test('a localStorage flag never turns the visitor into the owner', async ({ page }) => {
    await page.addInitScript(() => {
      for (const key of ['mode', 'authMode', 'finance-os:mode', 'bigzoo:mode', 'isAdmin']) {
        window.localStorage.setItem(key, key === 'isAdmin' ? 'true' : 'admin')
      }
    })
    await page.goto('/maison', { waitUntil: 'networkidle' })
    await expectDemoBadge(page)
    await expect(page.locator('[data-provenance="demo"]').first()).toBeVisible()
  })
})
