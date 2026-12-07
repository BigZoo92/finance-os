import { expect, test } from '@playwright/test'

/**
 * Decision system in demo mode, end to end: the API answers through the web
 * proxy with the deterministic demo computed by the engine, the pages render
 * it, every mutation is refused, and the SSR HTML carries no internal URL or
 * server credential.
 */

const APP_ERRORS = /Internal Server Error|Application Error|Cannot GET|Unhandled/i

test.describe('decision system (demo)', () => {
  test('the API serves the same deterministic demo decision through the proxy', async ({
    request,
  }) => {
    const first = await request.get('/api/dashboard/intelligence/investments')
    expect(first.status()).toBe(200)
    expect(first.headers()['cache-control']).toContain('no-store')
    const view = await first.json()
    expect(view).toMatchObject({ mode: 'demo', status: 'ready', headline: { verdict: 'URGENT' } })
    expect(view.selfEvaluation.edgeStatus).toBe('NO_DEMONSTRATED_EDGE')
    const second = await (await request.get('/api/dashboard/intelligence/investments')).json()
    expect(second).toEqual(view)

    const episodes = await (await request.get('/api/dashboard/intelligence/episodes')).json()
    expect(episodes.chain).toMatchObject({ verified: true, problems: 0 })
    for (const path of ['performance', 'report', 'lab', 'flash', 'settings', 'instruments']) {
      const response = await request.get(`/api/dashboard/intelligence/${path}`)
      expect(response.status(), path).toBe(200)
    }
    const simulation = await (await request.get('/api/dashboard/simulation/state')).json()
    expect(simulation).toMatchObject({ environment: 'simulation', intents: [] })
  })

  test('visitors cannot run a cycle, answer, classify, or simulate', async ({ request }) => {
    const origin = { origin: 'http://127.0.0.1:3000' }
    for (const [path, body] of [
      ['/api/dashboard/intelligence/cycle', { cadence: 'manual' }],
      [
        '/api/dashboard/intelligence/recommendations/demo-2026-10:x/response',
        { response: 'executed' },
      ],
      ['/api/dashboard/intelligence/settings/household', {}],
      ['/api/dashboard/simulation/kill-switch', { state: 'ARMED', reason: 'go now' }],
    ] as const) {
      const response = await request.post(path, { data: body, headers: origin })
      expect([401, 403], path).toContain(response.status())
    }
  })

  test('the Investments page leads with the decision and hides admin controls', async ({
    page,
  }) => {
    const response = await page.goto('/investissements', { waitUntil: 'domcontentloaded' })
    expect(response?.status()).toBe(200)
    const headers = response?.headers() ?? {}
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['cache-control']).toContain('no-store')
    const html = (await response?.text()) ?? ''
    for (const leak of [
      '127.0.0.1:3001',
      'x-internal-token',
      'PRIVATE_ACCESS_TOKEN',
      'API_INTERNAL_URL',
    ]) {
      expect(html, leak).not.toContain(leak)
    }

    await expect(page.locator('#main-content')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(APP_ERRORS)
    await expect(page.locator('body')).toContainText('USDX')
    await expect(page.getByRole('button', { name: /Lancer un cycle/i })).toHaveCount(0)
    // Investments v2: evidence, the month's plan and why it beats the alternatives.
    await expect(page.getByRole('region', { name: 'Niveau de preuve' })).toContainText(
      'E2 Observation prospective'
    )
    await expect(page.getByRole('region', { name: 'Ce qu’il faut faire' })).toContainText(
      'Maintenant'
    )
    await expect(page.getByRole('region', { name: 'Pourquoi ce plan' })).toContainText(
      'Excédent investissable'
    )
    await expect(
      page.getByRole('region', { name: 'Sur quoi repose cette décision' })
    ).toContainText('M0 référence')
  })

  test('the Performance dashboard states that no net alpha is demonstrated, with its evidence', async ({
    page,
    request,
  }) => {
    const performance = await (await request.get('/api/dashboard/intelligence/performance')).json()
    expect(performance.mode).toBe('demo')
    expect(performance.evidence.status).toBe('NO_ALPHA_DEMONSTRATED')
    expect(performance.evidence.strategyGate).toEqual({
      status: 'NO_STRATEGY_REGISTERED',
      registered: 0,
    })
    expect(performance.shadow.horizons.map((board: { horizon: string }) => board.horizon)).toEqual([
      '3m',
      '1y',
    ])

    const response = await page.goto('/investissements/performance', {
      waitUntil: 'domcontentloaded',
    })
    expect(response?.status()).toBe(200)
    await expect(page.locator('#main-content')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(APP_ERRORS)
    // Forecasting skill and net alpha are separate statements.
    const status = page.getByRole('region', { name: 'État du laboratoire de prévision' })
    await expect(status).toContainText('Laboratoire de prévision opérationnel')
    await expect(status).toContainText('Collecte de preuves active')
    await expect(status).toContainText('Aucune prévision meilleure que la référence à ce jour')
    await expect(status).toContainText('Aucun alpha net démontré : aucune stratégie enregistrée')
    await expect(page.getByRole('region', { name: 'Portefeuilles contrefactuels' })).toContainText(
      'Indicatif seulement'
    )
    await expect(page.getByRole('table', { name: 'Prévisions de marché' })).toBeVisible()
    await expect(
      page.getByRole('region', { name: 'Le choix bat-il ce qu’il a écarté ?' })
    ).toContainText('Test du signe')

    const report = await page.goto('/investissements/rapport', { waitUntil: 'domcontentloaded' })
    expect(report?.status()).toBe(200)
    await expect(page.getByRole('region', { name: 'Prévision et alpha net' })).toContainText(
      'Aucun alpha net démontré à ce jour'
    )
    await expect(page.getByRole('region', { name: 'Plan de novembre 2026' })).toBeVisible()
  })

  test('the household graph explorer reads the demo graph, an entity and its changes', async ({
    page,
    request,
  }) => {
    const status = await (await request.get('/api/dashboard/intelligence/graph/status')).json()
    expect(status).toMatchObject({ mode: 'demo', enabled: true, lag: 0 })

    const response = await page.goto('/investissements/graphe?entity=Venue%3Ademo-platform-c', {
      waitUntil: 'domcontentloaded',
    })
    expect(response?.status()).toBe(200)
    const html = (await response?.text()) ?? ''
    for (const leak of ['127.0.0.1:3001', 'API_INTERNAL_URL']) {
      expect(html, leak).not.toContain(leak)
    }

    await expect(page.locator('#main-content')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(APP_ERRORS)
    await expect(page.getByRole('heading', { name: 'Graphe du foyer' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Exposition du foyer' })).toContainText(
      'Portefeuille crypto'
    )
    await expect(page.getByRole('heading', { name: 'Plateforme C (fictive)' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Voisinage' })).toContainText('À 2 liens')
    await expect(page.getByRole('region', { name: 'Ce qui a changé' })).toContainText(
      /\d+ changements?/
    )
  })

  test('the settings page is read-only for visitors', async ({ page }) => {
    await page.goto('/investissements/reglages', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#main-content')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(APP_ERRORS)
    await expect(page.getByRole('button', { name: /Déclarer|Approuver|Classer/i })).toHaveCount(0)
  })
})
