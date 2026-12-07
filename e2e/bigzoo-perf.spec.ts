import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { expect, test } from '@playwright/test'

/**
 * Q-05 measurements (opt-in: BIGZOO_PERF=1). Each route loads in a fresh context with the
 * cache disabled; numbers are written to test-results/bigzoo-qa/perf.json and printed.
 * - JS transferred: encoded bytes of every script response until network idle (CDP Network);
 * - LCP and CLS: buffered PerformanceObserver entries after load;
 * - Rift scene FPS: requestAnimationFrame ticks over 3 s, idle and while dragging, plus the
 *   frames that actually issued WebGL draw calls (the scenes render on demand).
 * Conditions are recorded with the numbers: headless Chromium, local production build, no
 * network throttling, this machine's CPU. They are not field data.
 */
test.skip(process.env.BIGZOO_PERF !== '1', 'opt-in: BIGZOO_PERF=1')
test.setTimeout(300_000)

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
]

test('initial JS, LCP and CLS per route, Rift scene FPS', async ({ browser, baseURL }) => {
  const results: Record<string, unknown> = {
    conditions: {
      browser: `Chromium ${browser.version()} headless`,
      cpu: cpus()[0]?.model ?? 'unknown',
      network: 'loopback, no throttling, cache disabled',
      build:
        'apps/web production build (pnpm --filter @finance-os/web build), harness API in demo mode',
      viewport: '1440x900',
    },
    routes: {},
  }
  const routes: Record<string, unknown> = {}

  for (const route of ROUTES) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      ...(baseURL ? { baseURL } : {}),
    })
    const page = await context.newPage()
    await page.addInitScript(() => {
      const state = { lcp: 0, cls: 0 }
      ;(window as unknown as { __vitals: typeof state }).__vitals = state
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) state.lcp = entry.startTime
      }).observe({ type: 'largest-contentful-paint', buffered: true })
      new PerformanceObserver(list => {
        for (const entry of list.getEntries() as Array<
          PerformanceEntry & { value: number; hadRecentInput: boolean }
        >) {
          if (!entry.hadRecentInput) state.cls += entry.value
        }
      }).observe({ type: 'layout-shift', buffered: true })
    })
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
    const scripts = new Set<string>()
    let jsBytes = 0
    let encoding = ''
    cdp.on('Network.responseReceived', event => {
      if (event.type === 'Script') {
        scripts.add(event.requestId)
        encoding ||=
          event.response.headers['content-encoding'] ??
          event.response.headers['Content-Encoding'] ??
          'identity'
      }
    })
    cdp.on('Network.loadingFinished', event => {
      if (scripts.has(event.requestId)) jsBytes += event.encodedDataLength
    })
    await page.goto(route, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1000)
    const vitals = await page.evaluate(
      () => (window as unknown as { __vitals: { lcp: number; cls: number } }).__vitals
    )
    routes[route] = {
      scripts: scripts.size,
      jsKB: Math.round(jsBytes / 102.4) / 10,
      contentEncoding: encoding,
      lcpMs: Math.round(vitals.lcp),
      cls: Math.round(vitals.cls * 1000) / 1000,
    }
    await context.close()
  }
  results.routes = routes

  // Rift scene FPS on /rift/identite (DNA sculpture).
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ...(baseURL ? { baseURL } : {}),
  })
  const page = await context.newPage()
  await page.addInitScript(() => {
    const counter = { draws: 0 }
    ;(window as unknown as { __gl: typeof counter }).__gl = counter
    for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      for (const name of [
        'drawArrays',
        'drawElements',
        'drawArraysInstanced',
        'drawElementsInstanced',
      ] as const) {
        const original = (proto as unknown as Record<string, unknown>)[name]
        if (typeof original !== 'function') continue
        ;(proto as unknown as Record<string, unknown>)[name] = function (
          this: unknown,
          ...args: unknown[]
        ) {
          counter.draws++
          return (original as (...a: unknown[]) => unknown).apply(this, args)
        }
      }
    }
  })
  await page.goto('/rift/identite', { waitUntil: 'networkidle' })
  const canvas = page.locator('canvas').first()
  await expect(canvas).toBeVisible()
  await canvas.scrollIntoViewIfNeeded()
  const sample = () =>
    page.evaluate(
      () =>
        new Promise<{ fps: number; renderedFps: number; worstFrameMs: number }>(resolve => {
          const gl = (window as unknown as { __gl: { draws: number } }).__gl
          let ticks = 0
          let rendered = 0
          let lastDraws = gl.draws
          let last = performance.now()
          let worst = 0
          const start = last
          const tick = (now: number) => {
            ticks++
            worst = Math.max(worst, now - last)
            last = now
            if (gl.draws !== lastDraws) rendered++
            lastDraws = gl.draws
            if (now - start < 3000) requestAnimationFrame(tick)
            else
              resolve({
                fps: ticks / ((now - start) / 1000),
                renderedFps: rendered / ((now - start) / 1000),
                worstFrameMs: worst,
              })
          }
          requestAnimationFrame(tick)
        })
    )
  const idle = await sample()
  const box = await canvas.boundingBox()
  if (!box) throw new Error('canvas without box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  const dragging = sample()
  for (let step = 0; step < 180; step++) {
    await page.mouse.move(
      box.x + box.width / 2 + Math.sin(step / 10) * 150,
      box.y + box.height / 2 + Math.cos(step / 10) * 60
    )
    await page.waitForTimeout(16)
  }
  const drag = await dragging
  await page.mouse.up()
  await context.close()
  const round = (value: { fps: number; renderedFps: number; worstFrameMs: number }) => ({
    rafFps: Math.round(value.fps * 10) / 10,
    renderedFps: Math.round(value.renderedFps * 10) / 10,
    worstFrameMs: Math.round(value.worstFrameMs * 10) / 10,
  })
  results.riftSceneFps = { route: '/rift/identite', idle: round(idle), dragging: round(drag) }

  mkdirSync('test-results/bigzoo-qa', { recursive: true })
  writeFileSync('test-results/bigzoo-qa/perf.json', `${JSON.stringify(results, null, 2)}\n`)
  console.log(JSON.stringify(results, null, 2))
})
