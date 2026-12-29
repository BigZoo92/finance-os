import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFrameLoop } from './frame-loop'
import { lowerPixelRatio } from './pixel-ratio'

describe('lowerPixelRatio', () => {
  it('stays sharp on a slow computer and softens on a very slow one', () => {
    expect(lowerPixelRatio(2, 30)).toBe(1.5)
    expect(lowerPixelRatio(1.25, 30)).toBe(1)
    expect(lowerPixelRatio(1, 30)).toBeNull()
    expect(lowerPixelRatio(1, 200)).toBe(0.5)
    expect(lowerPixelRatio(0.5, 200)).toBeNull()
  })
})

describe('createFrameLoop', () => {
  let callback: FrameRequestCallback = () => {}
  let time = 0
  const run = (frames: number, duration: number) => {
    for (let index = 0; index < frames; index += 1) {
      time += duration
      callback(time)
    }
  }

  beforeEach(() => {
    time = 0
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => {
      callback = next
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })
    vi.spyOn(performance, 'now').mockImplementation(() => time)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const start = (onSlow: (averageFrame: number) => boolean) => {
    const loop = createFrameLoop({ onFrame: () => {}, onSlow })
    loop.start()
    return loop
  }

  it('leaves a smooth story alone, even after a hitch or a pause', () => {
    const onSlow = vi.fn(() => true)
    const loop = start(onSlow)
    run(600, 16)
    run(1, 30_000)
    run(60, 16)
    run(1, 900)
    run(60, 16)
    loop.stop()
    expect(onSlow).not.toHaveBeenCalled()
  })

  it('measures a very slow story until something lighter is drawn', () => {
    const averages: number[] = []
    const loop = start(average => {
      averages.push(average)
      return average > 60
    })
    run(60, 220)
    loop.stop()
    expect(averages[0]).toBeGreaterThan(24)
    expect(averages.some(average => average > 60)).toBe(true)
  })
})
