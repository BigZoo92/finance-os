import { expect, type Page, test } from '@playwright/test'
import { expectNoLeak, horizontalOverflow, recordNetwork } from './support/bigzoo'

/**
 * The two scroll stories, `/chess` and `/rift`, on the public showcase: the content is in the
 * server markup, the engine starts, every chapter can be reached, nothing leaks. The page
 * without WebGL is covered by `bigzoo-nowebgl.spec.ts`, which needs its own browser flags.
 */
const STORIES = [
  { route: '/chess', label: 'Chess', notice: /pas affilié à Chess\.com/ },
  { route: '/rift', label: 'Rift', notice: /Riot Games/ },
] as const

const stage = (page: Page) =>
  page.locator('[data-mode]').filter({ has: page.locator('[data-story-section]') })
const chapters = (page: Page) => page.getByRole('navigation', { name: 'Chapitres' })

/** Without a graphics card, preparing the marble takes several seconds. */
const expectReady = (page: Page) =>
  expect(stage(page)).toHaveAttribute('data-ready', 'true', { timeout: 30_000 })

const openStory = async (page: Page, route: string) => {
  await page.goto(route, { waitUntil: 'networkidle' })
  await expect(stage(page)).toHaveAttribute('data-mode', 'staged')
  await expectReady(page)
}

const chapterCount = (page: Page) => page.locator('[data-story-section]').count()

const goToChapter = async (page: Page, index: number) => {
  await chapters(page).getByRole('button').first().click()
  await chapters(page).getByRole('listitem').nth(index).getByRole('button').click()
  await expect(page.locator('[data-story-section]').nth(index)).toHaveAttribute('data-live', '')
}

for (const story of STORIES) {
  test.describe(`${story.label} story`, () => {
    test.use({ viewport: { width: 1440, height: 900 } })

    test('serves its text and figures before any script runs', async ({ request }) => {
      const response = await request.get(story.route)
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(html).toContain('Parties de démonstration')
      expect(html.match(/data-story-section/g)?.length ?? 0).toBeGreaterThan(4)
      expect(html).toMatch(story.notice)
    })

    test('reaches every chapter, one at a time, without an error or a foreign host', async ({
      page,
      baseURL,
    }) => {
      // Continuous integration draws every page turn without a graphics card.
      test.slow()
      const log = recordNetwork(page)
      await openStory(page, story.route)
      const total = await chapterCount(page)
      for (let index = 1; index < total; index += 1) {
        await goToChapter(page, index)
        await expect(page.locator('[data-story-section][data-live]')).toHaveCount(1)
        // Some names are drawn letter by letter: their heading is then read aloud, not seen.
        await expect(
          page.locator('[data-story-section][data-live]').getByRole('heading').first()
        ).toHaveText(/\S/)
      }
      await expect(page.getByText(story.notice).last()).toBeVisible()

      await log.settle()
      expect(log.thirdPartyHosts(new URL(baseURL ?? '').origin)).toEqual([])
      for (const response of log.apiResponses) expectNoLeak(response.url, response.body)
      expect(log.requests.filter(url => /\/owner\//.test(url))).toEqual([])
      expect(log.consoleErrors).toEqual([])
    })

    test('turns one page per gesture, however strong', async ({ page }) => {
      await openStory(page, story.route)
      const sections = page.locator('[data-story-section]')
      for (const expected of [1, 2]) {
        // About five screens in one burst. `mouse.wheel` waits for a frame between two events: on a
        // machine without a GPU that makes as many separate gestures.
        await page.evaluate(() => {
          const target = document.elementFromPoint(720, 450)
          for (let index = 0; index < 20; index += 1) {
            target?.dispatchEvent(
              new WheelEvent('wheel', { deltaY: 220, bubbles: true, cancelable: true })
            )
          }
        })
        await expect(sections.nth(expected)).toHaveAttribute('data-live', '')
        await page.waitForTimeout(1_200)
        await expect(sections.nth(expected)).toHaveAttribute('data-live', '')
      }
    })

    test('follows the wheel and turns back', async ({ page }) => {
      await openStory(page, story.route)
      const sections = page.locator('[data-story-section]')
      await page.mouse.move(720, 450)
      await page.mouse.wheel(0, 1_300)
      await expect(sections.nth(1)).toHaveAttribute('data-live', '')
      await expect(sections.nth(0)).not.toHaveAttribute('data-live', '')
      await page.mouse.wheel(0, -1_300)
      await expect(sections.nth(0)).toHaveAttribute('data-live', '')
    })

    test('leaves the canvas and its loop behind when the visitor goes to the archive', async ({
      page,
    }) => {
      const log = recordNetwork(page)
      await openStory(page, story.route)
      // Client-side navigation: the engine is disposed, then built again on the way back.
      await page.locator('[data-shell] > header').getByRole('link', { name: 'Parties' }).click()
      await expect(page).toHaveURL(new RegExp(`${story.route}/parties$`))
      await expect(page.locator('[data-story-section]')).toHaveCount(0)
      await page.goBack()
      await expectReady(page)
      expect(log.consoleErrors).toEqual([])
    })
  })

  test.describe(`${story.label} story with reduced motion`, () => {
    test.use({
      viewport: { width: 1440, height: 900 },
      contextOptions: { reducedMotion: 'reduce' },
    })

    test('switches chapters at once', async ({ page }) => {
      await openStory(page, story.route)
      await goToChapter(page, (await chapterCount(page)) - 1)
      await expect(page.getByText(story.notice).last()).toBeVisible()
    })
  })

  test.describe(`${story.label} story on a phone`, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

    test('fits the screen in every chapter', async ({ page }) => {
      await openStory(page, story.route)
      const total = await chapterCount(page)
      for (let index = 0; index < total; index += 1) {
        if (index > 0) await goToChapter(page, index)
        expect(await horizontalOverflow(page), `chapter ${index}`).toBeLessThanOrEqual(0)
      }
    })
  })
}
