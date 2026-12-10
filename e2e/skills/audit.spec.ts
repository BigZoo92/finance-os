import { test } from '@playwright/test'

// DOM-level audit probes used as evidence for docs/bigzoo-os/skills-coverage.md (demo mode).
// Reports counts only; it never fails the build. Offline: no axe download.
const routes: Array<[string, number, number]> = [
  ['/', 1440, 900],
  ['/', 390, 844],
  ['/maison', 390, 844],
  ['/rift/infini', 1440, 900],
  ['/chess', 390, 844],
]

for (const [path, width, height] of routes) {
  test(`probe ${path} @${width}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width, height })
    await page.goto(path, { waitUntil: 'networkidle' })
    const report = await page.evaluate(() => {
      const vis = (el: Element) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0
      }
      const targets = [
        ...document.querySelectorAll('a[href],button,[role=button],input,select,summary'),
      ].filter(vis)
      const small = targets.filter(el => {
        const r = el.getBoundingClientRect()
        return r.height < 44 || r.width < 44
      })
      const unnamed = targets.filter(
        el =>
          !(
            el.getAttribute('aria-label') ||
            el.getAttribute('aria-labelledby') ||
            (el.textContent ?? '').trim() ||
            el.getAttribute('title')
          )
      )
      const running = document.getAnimations().filter(a => a.playState === 'running').length
      const allTransitions = [...document.querySelectorAll('*')].filter(
        el => getComputedStyle(el).transitionProperty === 'all'
      ).length
      const h1 = document.querySelectorAll('h1').length
      const landmarks = [...document.querySelectorAll('main,nav,header,footer,[role=region]')]
        .length
      const sample = small
        .slice(0, 4)
        .map(
          el =>
            `${el.tagName}:${(el.textContent ?? '').trim().slice(0, 16)}:${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`
        )
      return {
        targets: targets.length,
        small: small.length,
        unnamed: unnamed.length,
        running,
        allTransitions,
        h1,
        landmarks,
        sample,
      }
    })
    console.log(`PROBE ${path}@${width} ${JSON.stringify(report)}`)
  })
}
