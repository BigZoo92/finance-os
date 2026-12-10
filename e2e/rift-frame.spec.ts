import { expect, test } from '@playwright/test'

/**
 * RIFT//OS reads as part of BigZoo-OS (skills-coverage section 9.3): the CHESS LAB frame
 * pattern (accent eyebrow, one current section), the navbar scope word and the page agree,
 * and controls inside the domain never fall back to the Finance orange.
 */
test.describe('Rift frame convergence', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('one current section, a shared scope vocabulary and the Rift accent on controls', async ({
    page,
  }) => {
    await page.goto('/rift/identite', { waitUntil: 'networkidle' })
    const sections = page.getByRole('navigation', { name: 'Sections RIFT//OS' })
    await expect(sections.locator('[aria-current="page"]')).toHaveCount(1)
    await expect(sections.locator('[aria-current="page"]')).toHaveText('Identité')
    await expect(sections.getByRole('link', { name: 'Réglages' })).toBeVisible()

    // The navbar names the visitor scope PUBLIC: no Finance demo badge contradicts it.
    await expect(page.locator('[data-shell] > header').getByText('PUBLIC')).toBeVisible()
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
