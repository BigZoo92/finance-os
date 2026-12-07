import { expect, test } from '@playwright/test'
import {
  DEMO_ROUTES,
  expectDemoBadge,
  expectHealthyPage,
  expectNoLeak,
  recordNetwork,
} from './support/bigzoo'

/**
 * Mission §9.1 scenarios 1 and 2: a visitor without a session.
 * 1. Finance and Maison keep `Mode démo` + `Données fictives` on every route, deep link and
 *    reload, desktop and mobile; nothing private is served and no third-party host is contacted.
 * 2. Rift and Chess have no login wall, show their provenance, filters, drill-down, replay and
 *    evidence work; owner mutations answer DEMO_MODE_FORBIDDEN; nothing secret leaks; no route
 *    accepts a chess position.
 */

const PRIVATE_MARKERS = [/"provenance":"private"/, /"mode":"admin"/]

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
] as const) {
  test.describe(`visitor demo labels (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('Finance and Maison deep links keep the demo badge across reload and navigation', async ({
      page,
      baseURL,
    }) => {
      const log = recordNetwork(page)
      for (const route of DEMO_ROUTES) {
        // Deep link (fresh SSR), then a reload.
        await page.goto(route, { waitUntil: 'networkidle' })
        await expectHealthyPage(page)
        await expectDemoBadge(page)
        await page.reload({ waitUntil: 'networkidle' })
        await expectDemoBadge(page)
      }
      // Client-side navigation from the hub into Maison keeps the badge too.
      await page.goto('/', { waitUntil: 'networkidle' })
      await expect(page.locator('[data-demo-badge]:visible')).toHaveCount(0)
      await page
        .getByRole('region', { name: 'Univers' })
        .getByRole('link', { name: /^Maison\./ })
        .click()
      await expect(page).toHaveURL(/\/maison$/)
      await expectDemoBadge(page)
      await expect(page.locator('[data-provenance="demo"]:visible').first()).toHaveText(
        'Données de démonstration'
      )

      await log.settle()
      expect(log.thirdPartyHosts(new URL(baseURL ?? '').origin)).toEqual([])
      for (const response of log.apiResponses) {
        for (const marker of PRIVATE_MARKERS) {
          expect(marker.test(response.body), `${response.url} must not serve owner data`).toBe(
            false
          )
        }
        expectNoLeak(response.url, response.body)
      }
      // The browser never calls an owner endpoint on its own as a visitor.
      expect(log.requests.filter(url => /\/api\/(rift|chess)\/owner\//.test(url))).toEqual([])
      expect(log.consoleErrors).toEqual([])
    })
  })
}

test.describe('visitor public domains (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('Rift: no login wall, provenance, filters, drill-down, evidence and replay', async ({
    page,
    baseURL,
  }) => {
    const log = recordNetwork(page)
    await page.goto('/rift', { waitUntil: 'networkidle' })
    await expect(page).not.toHaveURL(/\/login/)
    await expect(page.locator('[data-provenance="showcase"]').first()).toBeVisible()
    await expect(page.locator('[data-demo-badge]:visible')).toHaveCount(0)

    // Filters (search params) on the game library.
    await page.goto('/rift/parties', { waitUntil: 'networkidle' })
    const role = page.getByLabel('Rôle')
    const firstRole = await role.locator('option').nth(1).getAttribute('value')
    expect(firstRole).toBeTruthy()
    await role.selectOption(firstRole ?? '')
    await expect(page).toHaveURL(new RegExp(`role=${firstRole}`))
    await expect(page.locator('table a[href^="/rift/parties/"]').first()).toBeVisible()

    // Drill-down into one game, then the replay slider.
    await page.locator('table a[href^="/rift/parties/"]').first().click()
    await expect(page.getByRole('heading', { name: 'Replay et Time Travel' })).toBeVisible()
    await expect(page.locator('#rift-time-travel')).toBeVisible()

    // Evidence links from a discovery open the game that supports it.
    await page.goto('/rift/decouvertes', { waitUntil: 'networkidle' })
    const evidence = page.getByRole('link', { name: /^Preuve : \d+ partie/ }).first()
    await expect(evidence).toBeVisible()
    await evidence.click()
    await expect(page).toHaveURL(/\/rift\/parties\/[A-Z0-9]+_\d+/)
    await expect(page.getByRole('heading', { name: 'Replay et Time Travel' })).toBeVisible()

    await log.settle()
    expect(log.thirdPartyHosts(new URL(baseURL ?? '').origin)).toEqual([])
    for (const response of log.apiResponses) expectNoLeak(response.url, response.body)
    expect(log.consoleErrors).toEqual([])
  })

  test('Chess: no login wall, provenance, filters, drill-down and replay', async ({
    page,
    baseURL,
  }) => {
    const log = recordNetwork(page)
    await page.goto('/chess/parties', { waitUntil: 'networkidle' })
    await expect(page).not.toHaveURL(/\/login/)
    await expect(page.locator('[data-provenance="showcase"]').first()).toBeVisible()

    const filters = page.getByRole('group', { name: 'Filtres croisés' })
    const chip = filters.getByRole('link').first()
    await chip.click()
    await expect(page).toHaveURL(/timeClass=/)
    await expect(filters.locator('[aria-pressed="true"]')).toHaveCount(1)

    await page.locator('table a[href^="/chess/parties/"]').first().click()
    await expect(page).toHaveURL(/\/chess\/parties\/[^/?]+/)
    await page.getByRole('button', { name: 'Coup suivant' }).click()
    await expect(page.getByText('Position initiale')).toHaveCount(0)

    await log.settle()
    expect(log.thirdPartyHosts(new URL(baseURL ?? '').origin)).toEqual([])
    for (const response of log.apiResponses) expectNoLeak(response.url, response.body)
    expect(log.consoleErrors).toEqual([])
  })

  test('SSR HTML and hydration payload of every domain carry no secret', async ({ request }) => {
    for (const route of [
      '/',
      '/finance',
      '/maison',
      '/rift',
      '/rift/identite',
      '/chess',
      '/chess/parties',
    ]) {
      const response = await request.get(route)
      expect(response.status(), route).toBe(200)
      expectNoLeak(`HTML ${route}`, await response.text())
    }
  })
})

test.describe('visitor API boundary', () => {
  const OWNER_MUTATIONS: Array<[method: 'put' | 'post' | 'delete', path: string, body?: object]> = [
    ['put', '/api/rift/owner/publication', { enabled: true }],
    ['put', '/api/rift/owner/target', { gameName: 'a', tagLine: 'b', platform: 'euw1' }],
    ['put', '/api/rift/owner/preferences', {}],
    ['post', '/api/rift/owner/notes', { body: 'x' }],
    ['delete', '/api/rift/owner/notes/1'],
    ['post', '/api/rift/owner/notebook', {}],
    ['delete', '/api/rift/owner/notebook/1'],
    ['post', '/api/rift/owner/duo-consent', {}],
    ['delete', '/api/rift/owner/duo-consent/1'],
    ['put', '/api/chess/owner/settings', {}],
    ['put', '/api/chess/owner/publication', { enabled: true }],
    ['post', '/api/chess/owner/journal', { text: 'x' }],
    ['delete', '/api/chess/owner/journal/x'],
    ['post', '/api/chess/owner/training/review', {}],
    ['post', '/api/chess/owner/analysis-requests', { gameId: 'x', depth: 'fast' }],
    ['post', '/api/home/tariffs', {}],
    ['delete', '/api/home/tariffs/x'],
    ['post', '/api/home/energy/refresh', {}],
    ['post', '/api/ops/reliability/providers/powens/retry', {}],
    ['post', '/api/ops/reliability/kill-switch', { scope: 'global', stopped: true }],
  ]

  test('owner mutations from a visitor answer DEMO_MODE_FORBIDDEN', async ({
    request,
    baseURL,
  }) => {
    for (const [method, path, body] of OWNER_MUTATIONS) {
      const response = await request[method](path, {
        headers: { origin: baseURL ?? '' },
        ...(body ? { data: body } : {}),
      })
      expect(response.status(), `${method} ${path}`).toBe(403)
      const payload = await response.json()
      expect(payload.code, `${method} ${path}`).toBe('DEMO_MODE_FORBIDDEN')
      expect(response.headers()['cache-control'] ?? '', `${method} ${path}`).toContain('no-store')
    }
  })

  test('owner reads from a visitor are forbidden and never cached', async ({ request }) => {
    for (const path of [
      '/api/rift/owner/settings',
      '/api/rift/owner/notes',
      '/api/rift/owner/publication/preview',
      '/api/chess/owner/settings',
      '/api/chess/owner/journal',
      '/api/chess/owner/coach',
      '/api/ops/reliability/repairs/1/task',
    ]) {
      const response = await request.get(path)
      expect(response.status(), path).toBe(403)
      expect((await response.json()).code, path).toBe('DEMO_MODE_FORBIDDEN')
      expect(response.headers()['cache-control'] ?? '', path).toContain('no-store')
    }
  })

  test('public JSON carries provenance and no private field', async ({ request }) => {
    for (const path of [
      '/api/rift/overview',
      '/api/rift/games',
      '/api/rift/identity',
      '/api/rift/discoveries',
      '/api/rift/progression',
      '/api/chess/overview',
      '/api/chess/games',
      '/api/chess/identity',
      '/api/chess/training',
      '/api/chess/gallery',
    ]) {
      const response = await request.get(path)
      expect(response.status(), path).toBe(200)
      const text = await response.text()
      expect(JSON.parse(text).provenance, path).toMatch(/^(showcase|published)$/)
      expectNoLeak(path, text)
    }
    for (const path of [
      '/api/home/energy/overview',
      '/api/home/tariffs',
      '/api/ops/reliability/',
    ]) {
      const response = await request.get(path)
      const text = await response.text()
      expect(response.status(), path).toBe(200)
      expect(text, path).toMatch(/"(provenance|mode)":"demo"/)
      expectNoLeak(path, text)
    }
  })

  test('no route accepts a chess position for analysis (fair play §9)', async ({
    request,
    baseURL,
  }) => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const headers = { origin: baseURL ?? '' }
    // Unknown public analysis endpoints do not exist.
    for (const path of [
      '/api/chess/analysis',
      '/api/chess/analyze',
      '/api/chess/analysis-requests',
      '/api/chess/engine',
    ]) {
      const response = await request.post(path, { headers, data: { fen } })
      expect(response.status(), path).toBeGreaterThanOrEqual(400)
      expect(await response.text(), path).not.toMatch(/"(bestMove|score|eval|cp)"/)
    }
    // Public reads ignore a position parameter: the answer is the precomputed showcase.
    const withFen = await request.get(`/api/chess/space?fen=${encodeURIComponent(fen)}`)
    const without = await request.get('/api/chess/space')
    expect(await withFen.json()).toEqual(await without.json())
    // The owner route takes a stored game id only; a visitor is refused before parsing.
    const owner = await request.post('/api/chess/owner/analysis-requests', {
      headers,
      data: { fen },
    })
    expect(owner.status()).toBe(403)
  })
})
