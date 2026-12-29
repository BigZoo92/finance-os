import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { mapPage } from '../content/map'
import { championAt } from '../kit'
import { MAP_CENTER } from '../map-projection'
import type { RiftStoryStore } from '../story-state'
import { createLastHitTable } from './last-hit-table'
import { sizeMapCanvas } from './map-motion'
import { createEventPainter, paintReach } from './map-painter'
import { loadPosterFont } from './poster-type'
import { findHook } from './scene-motion'

const PORTRAIT_ASPECT = 0.8

const startMap = (
  stage: HTMLElement,
  { story, store }: { readonly story: RiftStoryDto; readonly store: RiftStoryStore },
  signal: AbortSignal
) => {
  const canvas = findHook<HTMLCanvasElement>(stage, 'map')
  const context = canvas.getContext('2d')
  if (!context) return
  const page = mapPage(story)
  const paintEvents = createEventPainter(story.map.events)
  const paint = () => {
    const { minute, eventKinds, mapChampion, reachChampion } = store.get()
    if (page) {
      const filters = { minute, kinds: eventKinds, champion: mapChampion }
      paintEvents(context, { ...filters, isComplete: minute >= page.lastMinute }, null)
    } else {
      paintReach(context, championAt(reachChampion), MAP_CENTER, { time: 0, lean: 0 })
    }
  }
  // Nothing runs by itself here: the map opens on the whole story.
  const settle = () => {
    if (page && store.get().isMinuteRunning) {
      store.set({ minute: page.lastMinute, isMinuteRunning: false })
    }
    paint()
  }
  const observer = new ResizeObserver(() => {
    sizeMapCanvas(canvas, canvas.clientWidth)
    paint()
  })
  observer.observe(canvas)
  const unsubscribe = store.subscribe(settle)
  settle()
  signal.addEventListener('abort', () => {
    observer.disconnect()
    unsubscribe()
  })
}

const startGame = (stage: HTMLElement, store: RiftStoryStore, signal: AbortSignal) => {
  const canvas = findHook<HTMLCanvasElement>(stage, 'lane')
  const table = createLastHitTable(canvas, store, true)
  let handle = 0
  let previous = 0
  /** Runs while a game is played, then leaves the last picture on the page. */
  const frame = (time: number) => {
    const dt = Math.min(0.05, (time - previous) / 1000)
    previous = time
    table.frame({ dt, time: time / 1000, lean: 0 })
    handle = store.get().game === 'playing' ? requestAnimationFrame(frame) : 0
  }
  let answered = store.get().playRequests
  const unsubscribe = store.subscribe(() => {
    const { playRequests } = store.get()
    if (playRequests === answered) return
    answered = playRequests
    if (handle !== 0) return
    previous = performance.now()
    handle = requestAnimationFrame(frame)
  })
  const observer = new ResizeObserver(() => {
    const width = canvas.clientWidth
    const height = canvas.clientHeight || 1
    const aspect = width / height
    table.resize({ width, height, aspect, portrait: aspect < PORTRAIT_ASPECT })
    if (handle === 0) table.frame({ dt: 0, time: 0, lean: 0 })
  })
  observer.observe(canvas)
  canvas.parentElement?.addEventListener(
    'pointerdown',
    event => {
      const box = canvas.getBoundingClientRect()
      table.strike(event.clientX - box.left, event.clientY - box.top)
    },
    { signal }
  )
  signal.addEventListener('abort', () => {
    observer.disconnect()
    unsubscribe()
    cancelAnimationFrame(handle)
  })
}

export const startStaticCanvases = (
  stage: HTMLElement,
  data: { readonly story: RiftStoryDto; readonly store: RiftStoryStore },
  signal: AbortSignal
) => {
  startMap(stage, data, signal)
  loadPosterFont().then(
    () => {
      if (!signal.aborted) startGame(stage, data.store, signal)
    },
    () => undefined
  )
}
