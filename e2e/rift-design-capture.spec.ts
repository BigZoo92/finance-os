import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Browser, expect, type Page, test } from '@playwright/test'

/**
 * RIFT//OS design capture (opt-in): RIFT_DESIGN=<label> pnpm exec playwright test e2e/rift-design-capture.spec.ts
 * Every Rift section at 1440 and 390, dark and light, each 3D scene alone, and the frame time
 * of each scene while it is dragged (rAF intervals of frames that issued WebGL draws).
 * Output: test-results/rift-design/<label>/ (copied out before the next run, Playwright empties
 * test-results). Conditions: headless Chromium, software GL, local production build.
 */

const LABEL = process.env.RIFT_DESIGN
const OUT = join('.tmp', 'rift-design', LABEL ?? 'none')

const SECTIONS = [
  ['univers', '/rift'],
  ['identite', '/rift/identite'],
  ['champions', '/rift/champions'],
  ['parties', '/rift/parties'],
  ['multivers', '/rift/multivers'],
  ['meta', '/rift/meta'],
  ['decouvertes', '/rift/decouvertes'],
  ['progression', '/rift/progression'],
  ['duo', '/rift/duo'],
  ['musee', '/rift/musee'],
  ['lab', '/rift/lab'],
  ['infini', '/rift/infini'],
  ['reglages', '/rift/reglages'],
] as const

const SCENES = [
  ['dna', '/rift/identite'],
  ['galaxy', '/rift/champions'],
  ['nebula', '/rift/lab'],
  ['duo', '/rift/duo'],
  ['infini', '/rift/infini'],
] as const

const withTheme = async (browser: Browser, theme: 'dark' | 'light', width: number) => {
  const context = await browser.newContext({
    viewport: { width, height: width > 600 ? 900 : 844 },
    colorScheme: theme,
  })
  await context.addInitScript(value => {
    localStorage.setItem('finance-os-theme', value)
  }, theme)
  return context
}

const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(700)
}

test.describe('rift design capture', () => {
  test.skip(!LABEL, 'set RIFT_DESIGN=<label> to capture')
  test.setTimeout(20 * 60_000)

  test('captures every section and scene', async ({ browser }) => {
    mkdirSync(OUT, { recursive: true })
    // Resolve one match and one champion from the showcase lists.
    const probe = await (await withTheme(browser, 'dark', 1440)).newPage()
    await probe.goto('/rift/parties')
    await settle(probe)
    const match = await probe.locator('a[href^="/rift/parties/"]').first().getAttribute('href')
    await probe.goto('/rift/champions')
    await settle(probe)
    const champion = await probe.locator('a[href^="/rift/champions/"]').first().getAttribute('href')
    await probe.context().close()
    const pages: (readonly [string, string])[] = [...SECTIONS]
    if (match) pages.push(['partie', match])
    if (champion) pages.push(['champion', champion])

    for (const theme of ['dark', 'light'] as const) {
      for (const width of [1440, 390]) {
        const context = await withTheme(browser, theme, width)
        const page = await context.newPage()
        for (const [name, path] of pages) {
          await page.goto(path)
          await settle(page)
          await page.screenshot({
            path: join(OUT, `${name}-${width}-${theme}.png`),
            fullPage: true,
          })
        }
        await context.close()
      }
    }

    const frames: Record<string, unknown> = {}
    for (const [name, path] of SCENES) {
      const context = await withTheme(browser, 'dark', 1440)
      const page = await context.newPage()
      await page.addInitScript(() => {
        const counter = { draws: 0 }
        ;(window as unknown as { __gl: typeof counter }).__gl = counter
        for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
          for (const fn of [
            'drawArrays',
            'drawElements',
            'drawArraysInstanced',
            'drawElementsInstanced',
          ]) {
            const original = (proto as unknown as Record<string, unknown>)[fn]
            if (typeof original !== 'function') continue
            ;(proto as unknown as Record<string, unknown>)[fn] = function (
              this: unknown,
              ...args: unknown[]
            ) {
              counter.draws++
              return (original as (...a: unknown[]) => unknown).apply(this, args)
            }
          }
        }
      })
      await page.goto(path)
      await settle(page)
      const canvas = page.locator('canvas').first()
      if ((await canvas.count()) === 0) {
        frames[name] = 'no canvas'
        await context.close()
        continue
      }
      await canvas.scrollIntoViewIfNeeded()
      await page.waitForTimeout(800)
      const figure = page.locator('figure:has(canvas)').first()
      await figure.screenshot({ path: join(OUT, `scene-${name}.png`) })
      const box = await canvas.boundingBox()
      if (!box) throw new Error('canvas without box')
      const sample = page.evaluate(
        () =>
          new Promise<{ frames: number; meanMs: number; p95Ms: number; drawsPerFrame: number }>(
            resolve => {
              const gl = (window as unknown as { __gl: { draws: number } }).__gl
              const intervals: number[] = []
              let last = performance.now()
              let lastDraws = gl.draws
              let draws = 0
              const start = last
              const tick = (now: number) => {
                if (gl.draws !== lastDraws) {
                  intervals.push(now - last)
                  draws += gl.draws - lastDraws
                }
                lastDraws = gl.draws
                last = now
                if (now - start < 2500) requestAnimationFrame(tick)
                else {
                  const sorted = [...intervals].sort((a, b) => a - b)
                  resolve({
                    frames: intervals.length,
                    meanMs: intervals.reduce((s, v) => s + v, 0) / Math.max(1, intervals.length),
                    p95Ms: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
                    drawsPerFrame: draws / Math.max(1, intervals.length),
                  })
                }
              }
              requestAnimationFrame(tick)
            }
          )
      )
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      for (let step = 0; step < 120; step++) {
        await page.mouse.move(
          box.x + box.width / 2 + Math.sin(step / 10) * 150,
          box.y + box.height / 2 + Math.cos(step / 10) * 60
        )
        await page.waitForTimeout(16)
      }
      await page.mouse.up()
      const result = await sample
      frames[name] = {
        frames: result.frames,
        meanMs: Math.round(result.meanMs * 10) / 10,
        p95Ms: Math.round(result.p95Ms * 10) / 10,
        drawsPerFrame: Math.round(result.drawsPerFrame),
      }
      await context.close()
    }
    writeFileSync(join(OUT, 'frames.json'), `${JSON.stringify(frames, null, 2)}\n`)
    console.log(JSON.stringify(frames))
    expect(Object.keys(frames)).toHaveLength(SCENES.length)
  })
})
