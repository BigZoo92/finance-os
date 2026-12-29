import { expect, test } from '@playwright/test'

/**
 * CHESS LAB game list at phone and tablet width: the table stacks one labelled block per game,
 * so cells never run together and the page never scrolls sideways.
 */
test.use({ viewport: { width: 390, height: 844 } })

const pageOverflow = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test('chess games list stacks its rows and never scrolls sideways at 390 px', async ({ page }) => {
  await page.goto('/chess/parties')
  const table = page.locator('table[data-stack]').first()
  await expect(table).toBeVisible()
  await expect(table.locator('thead')).toBeHidden()
  const firstRow = table.locator('tbody tr').first()
  await expect(firstRow.locator('td[data-label="Adversaire"] a')).toBeVisible()

  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  const rights = await firstRow
    .locator('td')
    .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().right))
  for (const right of rights) expect(right).toBeLessThanOrEqual(390)
})

test('chess games list keeps the page within the viewport at tablet width', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 })
  await page.goto('/chess/parties')
  await expect(page.locator('table[data-stack] thead')).toBeVisible()
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
})
