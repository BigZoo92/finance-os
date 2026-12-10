import { expect, test } from '@playwright/test'
import { expectDemoBadge } from './support/bigzoo'

/**
 * Mission §9.1 scenario 4: the Maison demo fixtures (packages/home/src/demo.ts) expose their
 * edge cases in the UI: a missing day (2026-11-18), a corrected day (2026-11-25) and a tariff
 * change (2026-02-01). DST days exist in the fixture curves but the page only shows the latest
 * load curve (no day picker yet), so DST is covered by `packages/home/src/time.test.ts`.
 */
test.use({ viewport: { width: 1440, height: 900 } })

test('Maison demo shows the missing day, the corrected day and the tariff change', async ({
  page,
}) => {
  await page.goto('/maison', { waitUntil: 'networkidle' })
  await expectDemoBadge(page)

  // Heatmap: exactly one missing and one corrected cell, the missing one is announced.
  const heatmap = page.getByRole('img', { name: /Calendrier de la consommation quotidienne/ })
  await expect(heatmap.locator('rect[data-status="missing"]')).toHaveCount(1)
  await expect(heatmap.locator('rect[data-status="corrected"]')).toHaveCount(1)
  await heatmap.locator('rect[data-status="missing"]').hover()
  await expect(page.getByText('mercredi 18 novembre 2026 : jour manquant')).toBeVisible()
  await heatmap.locator('rect[data-status="corrected"]').hover()
  await expect(page.getByText(/mercredi 25 novembre 2026 : .* \(corrigé\)/)).toBeVisible()

  // Table: the missing day has no energy nor cost (never 0), the corrected day keeps both.
  await page.getByText('Voir les 31 derniers jours').click()
  const missing = page.getByRole('row', { name: /^18 nov\./i })
  await expect(missing.getByRole('cell').nth(0)).toHaveText('Indisponible')
  await expect(missing.getByRole('cell').nth(1)).toHaveText('Manquant')
  await expect(missing.getByRole('cell').nth(2)).toHaveText('Indisponible')
  const corrected = page.getByRole('row', { name: /^25 nov\./i })
  await expect(corrected.getByRole('cell').nth(0)).toHaveText(/kWh$/)
  await expect(corrected.getByRole('cell').nth(1)).toHaveText('Corrigé')
  await expect(corrected.getByRole('cell').nth(2)).toHaveText(/€$/)

  // Tariffs: two fictive versions, the second starts on the change day and is current.
  const tariffs = page.getByRole('table').filter({ hasText: 'ABONNEMENT' })
  await expect(page.getByText('Tarifs fictifs de démonstration').first()).toBeVisible()
  const versions = tariffs.locator('tbody tr')
  await expect(versions).toHaveCount(2)
  await expect(versions.nth(0)).toContainText('1 nov. 2024 au 31 janv. 2026')
  await expect(versions.nth(1)).toContainText('1 févr. 2026, en cours')
  await expect(tariffs).toContainText(/\d+ (ligne|lignes) de taxe|aucune ligne de taxe/)
  await expect(tariffs).not.toContainText('ligne(s)')
  // Chart axes use French decimals ("1,5 k"), never "1.5 k".
  await expect(page.locator('svg text').filter({ hasText: /^\d+\.\d+ k$/ })).toHaveCount(0)
  await expect(versions.nth(0)).not.toContainText(
    await versions.nth(1).locator('td').last().innerText()
  )
})
