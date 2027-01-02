import { expect, type Locator, test } from '@playwright/test'

/** Fill and dash of each champion marker (circle with a position title) of the replay map. */
const markerStyles = (map: Locator) =>
  map.locator('circle:has(title)').evaluateAll(circles =>
    circles.map(circle => ({
      fill: circle.getAttribute('fill'),
      dash: circle.getAttribute('stroke-dasharray'),
      title: circle.querySelector('title')?.textContent ?? '',
    }))
  )

// Fair play §9: post-match only, no hidden MMR, no live scouting, no Arena augment winrates.
// The words may only appear inside the disclaimers that deny them.
const FORBIDDEN_FIELDS =
  /"(mmr|hiddenMmr|estimatedMmr|elo|mmrEstimate|augmentWinrate|liveGame|spectator)"/i
const RIFT_PAGES = ['/rift', '/rift/parties', '/rift/records', '/rift/legal']

/**
 * RIFT//OS visitor journey on the synthetic showcase (no session, no database):
 * player → history → timeline → records.
 */
test('rift showcase journey keeps provenance and never calls Riot', async ({
  page,
  request,
  baseURL,
}) => {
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
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-provenance="showcase"]').first()).toBeVisible()

  // History
  await page.locator('[data-shell] > header').getByRole('link', { name: 'Parties' }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Bibliothèque des parties' })
  ).toBeVisible()
  await expect(
    page.getByText('RIFT//OS n’est pas approuvé par Riot Games', { exact: false })
  ).toBeVisible()

  // Timeline (Replay Lab)
  await page.locator('table a[href^="/rift/parties/"]').first().click()
  await expect(page.getByRole('heading', { name: 'Replay et Time Travel' })).toBeVisible()
  const slider = page.locator('#rift-time-travel')
  await slider.fill('90000')
  const interpolatedMap = page.getByRole('img', { name: /interpolées entre deux frames/ })
  await expect(interpolatedMap).toBeVisible()
  // Interpolated positions are visibly distinct: hollow and dashed, never solid.
  const interpolated = await markerStyles(interpolatedMap)
  expect(interpolated.length).toBeGreaterThan(0)
  for (const marker of interpolated) {
    expect(marker.fill).toBe('none')
    expect(marker.dash).toBeTruthy()
  }
  await slider.fill('120000')
  const observedMap = page.getByRole('img', { name: /positions observées/ })
  await expect(observedMap).toBeVisible()
  for (const marker of await markerStyles(observedMap)) {
    expect(marker.fill).not.toBe('none')
    expect(marker.dash).toBeNull()
  }

  // Records open the game behind each one.
  await page.goto('/rift/records')
  await expect(page.getByRole('heading', { level: 1, name: 'Records' })).toBeVisible()
  await page.locator('#main-content a[href^="/rift/parties/"]').first().click()
  await expect(page.getByRole('heading', { name: 'Moment Explorer', exact: true })).toBeVisible()

  expect(riotCalls).toEqual([])
})

test('rift shows no hidden MMR nor live-scouting wording or field (fair play §9)', async ({
  page,
  request,
}) => {
  for (const path of [
    'overview',
    'games',
    'identity',
    'champions',
    'meta',
    'discoveries',
    'progression',
    'museum',
    'lab',
    'duo',
  ]) {
    const response = await request.get(`/api/rift/${path}`)
    expect(response.status(), path).toBe(200)
    expect(await response.text(), path).not.toMatch(FORBIDDEN_FIELDS)
  }
  for (const route of RIFT_PAGES) {
    await page.goto(route, { waitUntil: 'networkidle' })
    const text = await page.locator('#main-content').innerText()
    const sentences = text.split(/\n|(?<=\.)\s/)
    for (const sentence of sentences.filter(line =>
      /\bMMR\b|\bELO\b|augments?\b|en direct/i.test(line)
    )) {
      // Only a denial may mention them ("Aucun MMR caché", "ni une estimation de MMR").
      expect(sentence, `${route}: ${sentence}`).toMatch(/\b(aucun|ni|jamais|pas)\b/i)
    }
  }
})
