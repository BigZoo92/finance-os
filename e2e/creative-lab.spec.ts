import { expect, type Page, test } from '@playwright/test'

/**
 * Creative Lab in demo mode: the recurrence spiral renders server-side and hydrates without
 * warnings, reads no transaction data in demo, is explorable with the keyboard, stays inside a
 * phone viewport, and drops its transitions under reduced motion.
 */

const watchConsole = (page: Page) => {
  const problems: string[] = []
  page.on('console', message => {
    const text = message.text()
    if (message.type() === 'error' || /hydrat|did not match/i.test(text)) problems.push(text)
  })
  page.on('pageerror', error => problems.push(error.message))
  return problems
}

test.describe('Creative Lab (demo)', () => {
  test('renders the spiral from fixtures and is keyboard-explorable', async ({
    page,
  }, testInfo) => {
    const problems = watchConsole(page)
    const transactionRequests: string[] = []
    page.on('request', request => {
      if (request.url().includes('/api/dashboard/transactions'))
        transactionRequests.push(request.url())
    })

    await page.goto('/lab')
    await expect(page.getByRole('heading', { name: 'Rythme des flux' })).toBeVisible()
    await expect(page.getByRole('img', { name: /Rythme des flux/ })).toBeVisible()
    await expect(page.getByText(/3 cycles observés/)).toBeVisible()

    const slider = page.getByRole('slider', { name: /Spirale des flux/ })
    await slider.focus()
    await slider.press('ArrowRight')
    await expect(page.getByRole('status').filter({ hasText: 'Entrées' })).toBeVisible()
    await slider.press('End')
    await expect(slider).toHaveAttribute('aria-valuetext', /28 févr\..*entrées/)
    await page.screenshot({ path: testInfo.outputPath('lab-desktop-light.png'), fullPage: true })

    await page.getByRole('radio', { name: 'Par semaine' }).click()
    await expect(page.getByText(/reviennent chaque semaine/)).toBeVisible()

    expect(transactionRequests).toEqual([])
    expect(problems).toEqual([])
  })

  test('fits a phone, in dark mode, with reduced motion', async ({ page }, testInfo) => {
    const problems = watchConsole(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })

    await page.goto('/lab')
    await expect(page.getByRole('img', { name: /Rythme des flux/ })).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(overflow).toBeLessThanOrEqual(0)
    const transition = await page
      .locator('svg[role="img"] line[stroke-linecap="round"]')
      .first()
      .evaluate(element => getComputedStyle(element).transitionDuration)
    // The global reduced-motion reset sets 0.01ms; anything under a millisecond is off.
    expect(Number.parseFloat(transition)).toBeLessThan(0.001)
    await page.screenshot({ path: testInfo.outputPath('lab-mobile-dark.png'), fullPage: true })
    expect(problems).toEqual([])
  })
})
