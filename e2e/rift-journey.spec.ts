import { expect, test } from '@playwright/test'

/**
 * RIFT//OS visitor journey on the synthetic showcase (no session, no database):
 * player → history → timeline → DNA → insight → comparison → replay → quest.
 */
test('rift showcase journey keeps provenance and never calls Riot', async ({ page, request, baseURL }) => {
  const riotCalls: string[] = []
  page.on('request', item => {
    if (/riotgames\.com|ddragon\.leagueoflegends\.com/.test(item.url())) riotCalls.push(item.url())
  })

  const overview = await request.get('/api/rift/overview')
  expect(overview.status()).toBe(200)
  expect(overview.headers()['cache-control']).toContain('public')
  const overviewBody = await overview.json()
  expect(overviewBody.provenance).toBe('showcase')
  expect(JSON.stringify(overviewBody)).not.toContain('puuid')

  const forbidden = await request.put('/api/rift/owner/publication', {
    data: { enabled: true },
    headers: { origin: baseURL ?? '' },
  })
  expect(forbidden.status()).toBe(403)
  expect((await forbidden.json()).code).toBe('DEMO_MODE_FORBIDDEN')

  // Player
  await page.goto('/rift')
  await expect(page.getByRole('heading', { level: 1, name: 'Showcase#BZOO' })).toBeVisible()
  await expect(page.locator('[data-provenance="showcase"]').first()).toBeVisible()
  await expect(page.getByText("RIFT//OS n’est pas approuvé par Riot Games", { exact: false })).toBeVisible()

  // History
  await page.getByRole('navigation', { name: 'Sections RIFT//OS' }).getByRole('link', { name: 'Parties' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Bibliothèque des parties' })).toBeVisible()

  // Timeline (Replay Lab)
  await page.locator('table a[href^="/rift/parties/"]').first().click()
  await expect(page.getByRole('heading', { name: 'Replay et Time Travel' })).toBeVisible()
  const slider = page.locator('#rift-time-travel')
  await slider.fill('90000')
  await expect(page.getByRole('img', { name: /interpolées entre deux frames/ })).toBeVisible()
  await slider.fill('120000')
  await expect(page.getByRole('img', { name: /positions observées/ })).toBeVisible()

  // DNA
  await page.goto('/rift/identite')
  await expect(page.getByRole('heading', { level: 1, name: 'ADN du joueur' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Miroirs statistiques' })).toBeVisible()

  // Insight
  await page.goto('/rift/decouvertes')
  await expect(page.getByRole('heading', { name: 'Pattern Room', exact: true })).toBeVisible()
  await expect(page.getByText('Fin de session').first()).toBeVisible()

  // Comparison (twin and multiverse)
  await page.getByRole('link', { name: 'Comparer aux jumeaux' }).first().click()
  await expect(page.getByRole('heading', { name: 'Twin Universe', exact: true })).toBeVisible()
  await expect(page.getByText(/pas un effet causal/)).toBeVisible()

  // Replay
  await page.getByRole('link', { name: 'Revoir la partie dans le Replay Lab' }).click()
  await expect(page.getByRole('heading', { name: 'Moment Explorer', exact: true })).toBeVisible()

  // Quest
  await page.goto('/rift/progression')
  await expect(page.getByRole('heading', { name: 'Quêtes', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Arbre de maîtrise personnel' })).toBeVisible()

  expect(riotCalls).toEqual([])
})
