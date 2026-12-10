import { expect, test } from '@playwright/test'

/**
 * CHESS LAB overview at phone width (390 px): the "Dernières parties" table stacks one
 * labelled block per game, so cells never run together and the page never scrolls sideways.
 */
test.use({ viewport: { width: 390, height: 844 } })

test('chess overview recent games stay readable at 390 px', async ({ page }) => {
  await page.goto('/chess')
  const table = page.locator('table[data-stack]').first()
  await expect(table).toBeVisible()
  await expect(table.locator('thead')).toBeHidden()

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(0)

  const firstRow = table.locator('tbody tr').first()
  const opening = firstRow.locator('td[data-label="Ouverture"]')
  const accuracy = firstRow.locator('td[data-label="Précision"]')
  await expect(opening).toBeVisible()

  // Each cell is a full-width line: label on the left, value on the right, no overlap.
  const cells = await firstRow.locator('td').evaluateAll(nodes =>
    nodes.map(node => {
      const box = node.getBoundingClientRect()
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
    })
  )
  expect(cells.length).toBe(5)
  for (let index = 1; index < cells.length; index += 1) {
    expect(cells[index]!.top).toBeGreaterThanOrEqual(cells[index - 1]!.bottom - 1)
  }
  for (const cell of cells) expect(cell.right).toBeLessThanOrEqual(390)

  const label = await accuracy.evaluate(node => getComputedStyle(node, '::before').content)
  expect(label).toContain('Précision')
})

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
