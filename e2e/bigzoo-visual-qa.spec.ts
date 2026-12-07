import { expect, type Page, test } from '@playwright/test'
import { horizontalOverflow } from './support/bigzoo'

/**
 * Mission §9.1 scenario 8: visual QA in a real browser (Chromium, production build of the web
 * app, harness API in demo mode). Screenshots land in test-results/bigzoo-qa (not committed).
 * - desktop 1440 and mobile 390 for every domain entry and one detail page each;
 * - no console error, no hydration warning, no horizontal overflow;
 * - keyboard: skip link first, visible focus ring on the next stops;
 * - prefers-reduced-motion: no running infinite animation;
 * - WebGL disabled: see bigzoo-nowebgl.spec.ts (needs its own browser launch);
 * - loading and empty states;
 * - 10 round trips between domains: no console error, JS heap measured (CDP).
 */

const SHOT_DIR = 'test-results/bigzoo-qa'
const ROUTES = [
  '/',
  '/finance',
  '/depenses',
  '/maison',
  '/rift',
  '/rift/identite',
  '/rift/infini',
  '/chess',
  '/chess/parties/showcase-072',
] as const

const HYDRATION = /Minified React error #(418|419|421|422|423|425)|[Hh]ydration|did not match/

const watchConsole = (page: Page) => {
  const problems: string[] = []
  page.on('console', message => {
    if (message.type() === 'error' || HYDRATION.test(message.text())) problems.push(message.text())
  })
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`))
  return problems
}

const slug = (route: string) => (route === '/' ? 'hub' : route.slice(1).replaceAll('/', '-'))

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
] as const) {
  test.describe(`visual QA (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    for (const route of ROUTES) {
      test(`${route} renders without errors, overflow or hydration warning`, async ({ page }) => {
        const problems = watchConsole(page)
        await page.goto(route, { waitUntil: 'networkidle' })
        await expect(page.locator('#main-content')).toBeVisible()
        await expect(page.locator('h1').first()).toBeVisible()
        await page.screenshot({
          path: `${SHOT_DIR}/${viewport.name}-${slug(route)}.png`,
          fullPage: true,
        })
        expect(await horizontalOverflow(page), `${route} horizontal overflow`).toBeLessThanOrEqual(
          0
        )
        expect(problems, route).toEqual([])
      })
    }
  })
}

test.describe('keyboard and focus (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  for (const route of ['/', '/maison', '/rift', '/chess']) {
    test(`${route}: skip link first, visible focus on each stop`, async ({ page }) => {
      await page.goto(route, { waitUntil: 'networkidle' })
      await page.keyboard.press('Tab')
      await expect(page.locator(':focus')).toHaveText('Aller au contenu principal')
      for (let stop = 0; stop < 6; stop++) {
        await page.keyboard.press('Tab')
        const ring = await page.evaluate(() => {
          const element = document.activeElement as HTMLElement | null
          if (!element || element === document.body) return 'none'
          const style = getComputedStyle(element)
          const outline = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0
          const shadow = style.boxShadow !== 'none'
          return outline || shadow
            ? 'visible'
            : `invisible:${element.tagName}:${element.textContent?.trim().slice(0, 30)}`
        })
        expect(ring, `${route} stop ${stop + 1}`).toBe('visible')
      }
    })
  }
})

test.describe('reduced motion (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

  test('no infinite animation keeps running when motion is reduced', async ({ page }) => {
    for (const route of ['/', '/finance', '/maison', '/rift', '/rift/identite', '/chess']) {
      await page.goto(route, { waitUntil: 'networkidle' })
      const infinite = await page.evaluate(() =>
        document
          .getAnimations()
          .filter(animation => animation.playState === 'running')
          .filter(
            animation =>
              animation.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY
          )
          .map(
            animation =>
              (animation.effect as KeyframeEffect | null)?.target?.className
                ?.toString()
                .slice(0, 60) ?? '?'
          )
      )
      expect(infinite, route).toEqual([])
    }
  })
})

test.describe('loading and empty states (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('chess shows a loading state while data arrives and an empty state for no match', async ({
    page,
  }) => {
    await page.goto('/chess', { waitUntil: 'networkidle' })
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    await page.route(/\/api\/chess\/games(\?|$)/, async route => {
      await gate
      await route.continue()
    })
    await page
      .getByRole('navigation', { name: 'Sections CHESS LAB' })
      .getByRole('link', { name: 'Parties' })
      .click()
    // The route loader holds the navigation while data is slow: the page never goes blank
    // (previous view or a loading status stays on screen), then the list arrives.
    for (let tick = 0; tick < 3; tick++) {
      await page.waitForTimeout(500)
      await expect(
        page.locator('#main-content h1, #main-content [role="status"]').first()
      ).toBeVisible()
    }
    release()
    await expect(page.locator('table a[href^="/chess/parties/"]').first()).toBeVisible()
    await page.unroute(/\/api\/chess\/games(\?|$)/)

    await page.goto('/chess/parties?timeClass=daily', { waitUntil: 'networkidle' })
    await expect(page.getByText('Aucune partie pour ces filtres.')).toBeVisible()
  })
})

test.describe('repeated navigation between domains', () => {
  test.use({ viewport: { width: 1440, height: 900 } })
  test.setTimeout(240_000)

  test('10 round trips: no console error and a bounded JS heap', async ({ page }) => {
    const problems = watchConsole(page)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage')
      const { metrics } = await cdp.send('Performance.getMetrics')
      return metrics.find(metric => metric.name === 'JSHeapUsedSize')?.value ?? 0
    }
    await page.goto('/', { waitUntil: 'networkidle' })
    const universes = page.getByRole('region', { name: 'Univers' })
    const roundTrip = async () => {
      for (const name of [/^Finance\./, /^Maison\./, /^RIFT\/\/OS\./, /^CHESS LAB\./]) {
        await page.goto('/', { waitUntil: 'networkidle' })
        await universes.getByRole('link', { name }).click()
        await page.waitForLoadState('networkidle')
        await expect(page.locator('h1').first()).toBeVisible()
      }
    }
    await roundTrip() // warm-up: route chunks and query cache
    const before = await heap()
    for (let trip = 0; trip < 10; trip++) await roundTrip()
    const after = await heap()
    const growthMb = (after - before) / 1024 / 1024
    test.info().annotations.push({
      type: 'heap',
      description: `JSHeapUsedSize after GC: ${(before / 1048576).toFixed(1)} MB → ${(after / 1048576).toFixed(1)} MB (${growthMb >= 0 ? '+' : ''}${growthMb.toFixed(1)} MB) over 10 round trips`,
    })
    console.log(test.info().annotations.at(-1)?.description)
    expect(problems).toEqual([])
    expect(growthMb).toBeLessThan(25)
  })
})
