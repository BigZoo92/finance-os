import { expect, test } from '@playwright/test'

/**
 * RIFT//OS reads as part of BigZoo-OS (skills-coverage section 9.3): the CHESS LAB frame
 * pattern, one section menu (the navbar), the navbar scope word and the page agree,
 * and controls inside the domain never fall back to the Finance orange.
 */
test.describe('Rift frame convergence', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('one current section, a shared scope vocabulary and the Rift accent on controls', async ({
    page,
  }) => {
    await page.goto('/rift/parties', { waitUntil: 'networkidle' })
    const navbar = page.locator('[data-shell] > header')
    await expect(navbar.locator('[aria-current="page"]')).toHaveText('Parties')
    await expect(navbar.getByRole('link', { name: 'Réglages' })).toBeVisible()
    await expect(page.locator('#main-content').getByRole('link', { name: 'Records' })).toHaveCount(
      0
    )

    // The navbar names the visitor scope PUBLIC: no Finance demo badge contradicts it.
    await expect(navbar.getByText('PUBLIC')).toBeVisible()
    await expect(page.getByText('Mode démo')).toHaveCount(0)

    // The pressed segment uses the Rift accent (shared control, domain-scoped primary).
    const pressed = page.locator('[data-state="on"]').first()
    const [color, accent] = await pressed.evaluate(element => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--colors-domain-accent)'
      element.appendChild(probe)
      const resolved = getComputedStyle(probe).color
      probe.remove()
      return [getComputedStyle(element).color, resolved]
    })
    expect(color).toBe(accent)
  })
})
