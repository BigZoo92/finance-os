import { expect, test } from '@playwright/test'
import { expectNoLeak, recordNetwork } from './support/bigzoo'

/**
 * Mission §9.1 scenario 6: CHESS LAB visitor journey on the synthetic showcase.
 * games list → game analysis (evaluation curve, perspective) → critical position →
 * training card, showcase provenance everywhere, no engine call from the browser.
 * Selectors use roles and copy only: the chess domain is being reworked in parallel.
 */
test.use({ viewport: { width: 1440, height: 900 } })

test('chess showcase journey: list, analysis, critical position, training card', async ({
  page,
  baseURL,
}) => {
  const log = recordNetwork(page)

  // Games list
  await page.goto('/chess/parties', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { level: 1, name: 'Parties' })).toBeVisible()
  await expect(page.locator('[data-provenance="showcase"]').first()).toHaveText(
    'Données de démonstration'
  )
  await expect(page.getByText('Parties terminées uniquement', { exact: false })).toBeVisible()

  // Pick, from the deterministic showcase, a listed game with a critical player mistake.
  const listed = await page
    .locator('table a[href^="/chess/parties/"]')
    .evaluateAll(links => links.map(link => link.getAttribute('href') ?? ''))
  let target = ''
  for (const href of listed) {
    const detail = await (
      await page.request.get(`/api/chess/games/${href.split('/').pop()}`)
    ).json()
    const critical = detail.critical as Array<{ isPlayer: boolean; swing: number }>
    if (critical.some(point => point.isPlayer && point.swing < 0) && detail.multiverse.length > 0) {
      target = href
      break
    }
  }
  expect(target, 'a showcase game with a critical position').not.toBe('')

  // Game analysis: the evaluation curve states its perspective (the player).
  await page.locator(`table a[href="${target}"]`).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Analyse' })).toBeVisible()
  await expect(page.locator('[data-provenance="showcase"]').first()).toBeVisible()
  const curve = page.getByRole('img', { name: /Espérance de gain du joueur/ })
  await expect(curve).toBeVisible()
  await expect(curve.locator('path').first()).toHaveAttribute('d', /^M/)

  // Critical position: a marked swing on the curve, then the multiverse branches stay hidden
  // until asked (training mode), then show the engine lines.
  await expect(curve.locator('circle').first()).toBeAttached()
  const multiverse = page.getByRole('heading', { name: 'Multivers' })
  await expect(multiverse).toBeVisible()
  const moments = page.getByRole('group', { name: 'Moments critiques' }).getByRole('button')
  await expect(moments.first()).toHaveText(/^Coup \d+$/)
  await expect(moments.first()).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('list', { name: 'Continuations' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Révéler sans choisir' }).click()
  await expect(
    page.getByRole('list', { name: 'Continuations' }).getByRole('button').first()
  ).toHaveText(/^1\. /)

  // Move navigation by keyboard and buttons.
  await page.getByRole('button', { name: 'Coup suivant' }).click()
  await expect(page.getByText('Position initiale')).toHaveCount(0)
  const moves = page.getByRole('group', { name: 'Coups de la partie' }).getByRole('button')
  await moves.nth(9).click()
  await expect(moves.nth(9)).toHaveAttribute('aria-current', 'true')

  // Training card from completed games.
  await page.goto('/chess/entrainement', { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { level: 1, name: 'Entraînement' })).toBeVisible()
  await expect(page.locator('[data-provenance="showcase"]').first()).toBeVisible()
  await expect(page.getByText(/Positions tirées de parties terminées uniquement/)).toBeVisible()
  await page.getByRole('button', { name: 'Révéler la solution' }).click()
  await expect(page.getByText(/^Motif : /)).toBeVisible()
  // A visitor cannot grade a card (owner only).
  await expect(page.getByRole('group', { name: 'Auto-évaluation' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Exercice suivant' }).click()
  await expect(page.getByRole('heading', { name: /^Exercice 2 sur \d+$/ })).toBeVisible()

  await log.settle()
  expect(log.thirdPartyHosts(new URL(baseURL ?? '').origin)).toEqual([])
  expect(log.requests.filter(url => /chess\.com|lichess|stockfish/i.test(url))).toEqual([])
  for (const response of log.apiResponses) expectNoLeak(response.url, response.body)
  expect(log.consoleErrors).toEqual([])
})

test('chess filter chips follow the URL at once, even while the filtered list loads', async ({
  page,
}) => {
  // Root cause of a cold-start flake: the pressed state followed the resolved route match,
  // which waits for the loader, while the URL changes on click. A slow list must not leave
  // `?timeClass=` in the URL with no chip pressed.
  await page.goto('/chess/parties', { waitUntil: 'networkidle' })
  await page.route(/\/api\/chess\/games\?/, async route => {
    await new Promise(resolve => setTimeout(resolve, 4_000))
    await route.continue()
  })
  const filters = page.getByRole('group', { name: 'Filtres croisés' })
  await filters.getByRole('link').first().click()
  await expect(page).toHaveURL(/timeClass=bullet/)
  await expect(filters.locator('[aria-pressed="true"]')).toHaveCount(1, { timeout: 1_500 })
  await expect(filters.getByRole('link', { name: 'Bullet' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})

test('chess analysis shows the score or mate with its perspective (mission §9.1 #6)', async ({
  page,
}) => {
  // The game detail carries `evalAfter: { cp | mate }` (White perspective, contract §7); the
  // page reads it at the selected ply from the player's side, like the curve, with its engine.
  await page.goto('/chess/parties/showcase-072', { waitUntil: 'networkidle' })
  const readout = page.locator('[data-eval-readout]')
  await expect(readout).toContainText('Évaluation')
  await expect(readout).toContainText(/Point de vue du joueur \((Blancs|Noirs)\), Stockfish \d+/)
  // The initial position has no stored evaluation: it says so instead of showing 0.
  await expect(readout).toContainText('non analysé')
  await page.getByRole('button', { name: 'Coup suivant' }).click()
  await expect(readout).toContainText(/Évaluation\s*([+-]?\d+,\d{2}|M[+-]\d+)\s*Point de vue/)
  await expect(readout).not.toContainText('non analysé')
})
