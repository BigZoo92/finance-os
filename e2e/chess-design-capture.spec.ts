import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * CHESS LAB design capture (opt-in): CHESS_DESIGN_CAPTURE=<label> pnpm exec playwright test
 * e2e/chess-design-capture.spec.ts. Every section at 1440 and 390, dark and light, then each 3D
 * scene alone with its frame time while the camera is dragged. Written to
 * test-results/chess-design/<label>/ (never committed). Skipped unless the variable is set.
 */
type Probe = { __chessFrameProbe?: number[] }
const LABEL = process.env.CHESS_DESIGN_CAPTURE
const SCENES_ONLY = process.env.CHESS_DESIGN_SCENES_ONLY === '1'
const SECTIONS = [
  ['overview', '/chess'],
  ['identite', '/chess/identite'],
  ['mind-lab', '/chess/mind-lab'],
  ['ouvertures', '/chess/ouvertures'],
  ['parties', '/chess/parties'],
  ['partie', '/chess/parties/showcase-004'],
  ['jumeau', '/chess/jumeau'],
  ['espace', '/chess/espace'],
  ['finales', '/chess/finales'],
  ['decouvertes', '/chess/decouvertes'],
  ['entrainement', '/chess/entrainement'],
  ['parcours', '/chess/parcours'],
  ['galerie', '/chess/galerie'],
  ['reglages', '/chess/reglages'],
] as const
const SCENES = [
  ['scene-dna', '/chess/identite', 'Sculpture ADN'],
  ['scene-galaxy', '/chess/ouvertures', 'Galaxie des ouvertures'],
  ['scene-landscape', '/chess/mind-lab', 'Paysage du tilt en relief'],
  ['scene-multiverse', '/chess/parties/showcase-004', 'Multivers en relief'],
] as const
const VIEWPORTS = [
  ['1440', { width: 1440, height: 900 }],
  ['390', { width: 390, height: 844 }],
] as const

/** Mean and 95th percentile of animation frame intervals while the pointer drags the canvas. */
const measureFrames = async (
  page: Page,
  box: { x: number; y: number; width: number; height: number }
) => {
  await page.evaluate(() => {
    ;(window as unknown as Probe).__chessFrameProbe?.splice(0)
    const w = window as unknown as { __frames: number[]; __stop: boolean }
    w.__frames = []
    w.__stop = false
    let last = performance.now()
    const tick = (now: number) => {
      w.__frames.push(now - last)
      last = now
      if (!w.__stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  for (let step = 0; step < 60; step += 1) {
    await page.mouse.move(cx + Math.sin(step / 6) * box.width * 0.2, cy + Math.cos(step / 9) * 20)
    await page.waitForTimeout(30)
  }
  await page.mouse.up()
  return page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean }
    w.__stop = true
    const frames = w.__frames.slice(2).sort((a, b) => a - b)
    const mean = frames.reduce((sum, value) => sum + value, 0) / Math.max(1, frames.length)
    const p95 = frames[Math.floor(frames.length * 0.95)] ?? 0
    const renders = [...((window as unknown as Probe).__chessFrameProbe ?? [])].sort(
      (a, b) => a - b
    )
    const renderMean = renders.reduce((sum, value) => sum + value, 0) / Math.max(1, renders.length)
    return {
      frames: frames.length,
      meanMs: Number(mean.toFixed(2)),
      p95Ms: Number(p95.toFixed(2)),
      renders: renders.length,
      renderMeanMs: Number(renderMean.toFixed(2)),
      renderP95Ms: Number((renders[Math.floor(renders.length * 0.95)] ?? 0).toFixed(2)),
    }
  })
}

test.describe('chess design capture', () => {
  test.skip(!LABEL, 'set CHESS_DESIGN_CAPTURE=<label> to capture')
  test.setTimeout(15 * 60_000)

  test('captures every CHESS LAB section and scene', async ({ browser }) => {
    const dir = join('test-results', 'chess-design', LABEL ?? 'none')
    mkdirSync(dir, { recursive: true })
    const report: Record<string, unknown> = {}
    for (const scheme of SCENES_ONLY ? [] : (['dark', 'light'] as const)) {
      for (const [vpName, viewport] of VIEWPORTS) {
        const context = await browser.newContext({ viewport, colorScheme: scheme })
        const page = await context.newPage()
        for (const [name, path] of SECTIONS) {
          await page.goto(path, { waitUntil: 'networkidle' })
          await page.waitForTimeout(900)
          await page.screenshot({
            path: join(dir, `${name}-${vpName}-${scheme}.png`),
            fullPage: true,
          })
        }
        await context.close()
      }
    }
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
    })
    const page = await context.newPage()
    // Render-time probe (scenes/kit.tsx): wraps gl.render to time each frame on the CPU side.
    await page.addInitScript(() => {
      ;(window as unknown as Probe).__chessFrameProbe = []
    })
    for (const [name, path, label] of SCENES) {
      await page.goto(path, { waitUntil: 'networkidle' })
      const figure = page.getByRole('figure', { name: label })
      await figure.scrollIntoViewIfNeeded()
      await expect(figure.locator('canvas')).toBeVisible({ timeout: 20_000 })
      await page.waitForTimeout(1500)
      await figure.screenshot({ path: join(dir, `${name}.png`) })
      // Anchored labels: how many are placed on screen (opacity 1) out of the total.
      report[`${name}-labels`] = await figure.locator('span[data-tone]').evaluateAll(nodes => {
        const shown = nodes.filter(node => (node as HTMLElement).style.opacity === '1')
        const first = nodes[0] as HTMLElement | undefined
        return `${shown.length}/${nodes.length} [${first?.style.opacity ?? ''}|${first?.style.transform ?? ''}]`
      })
      // After one drag the projector must have placed every label in view.
      const canvasBox = await figure.locator('canvas').boundingBox()
      if (canvasBox) {
        await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2)
        await page.mouse.down()
        await page.mouse.move(
          canvasBox.x + canvasBox.width / 2 + 4,
          canvasBox.y + canvasBox.height / 2
        )
        await page.mouse.up()
        await page.waitForTimeout(600)
        report[`${name}-labels-after-drag`] = await figure
          .locator('span[data-tone]')
          .evaluateAll(
            nodes => nodes.filter(node => (node as HTMLElement).style.opacity === '1').length
          )
      }
      const box = await figure.locator('canvas').boundingBox()
      if (box) report[name] = await measureFrames(page, box)
    }
    await context.close()
    writeFileSync(join(dir, 'frames.json'), JSON.stringify(report, null, 2))
  })
})
