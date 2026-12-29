import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { follow } from '@/domains/shared/story/easing'
import { mapPage } from '../content/map'
import { formatCount } from '../format'
import { championAt } from '../kit'
import { fromPicture, MAP_CENTER, walkSeconds } from '../map-projection'
import { createEventPainter, type MapCenter, paintCountCircle, paintReach } from './map-painter'
import { findHook, type SceneMotionFactory } from './scene-motion'

/** La Faille: the fights appear minute by minute, a circle counts them under the pointer. */

const MINUTES_PER_SECOND = 4.2
const FOLLOW_RATE = 9
const MAX_PIXEL_RATIO = 2

export const sizeMapCanvas = (canvas: HTMLCanvasElement, width: number) => {
  const size = Math.round(width * Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO))
  if (canvas.width === size) return
  canvas.width = size
  canvas.height = size
}

export const createMapMotion =
  (story: RiftStoryDto): SceneMotionFactory =>
  (context, section) => {
    const { host, pointer, store } = context
    const canvas = findHook<HTMLCanvasElement>(section, 'map')
    const ink = canvas.getContext('2d')
    if (!ink) throw new Error('Canvas 2D is not available')
    const lastMinute = mapPage(story)?.lastMinute ?? null
    const paintEvents = createEventPainter(story.map.events)
    const center = { x: MAP_CENTER.x, y: MAP_CENTER.y }
    let area = { left: 0, top: 0, size: 1 }
    let minute = 0
    let counted = ''
    let painted = ''

    /** Place under the pointer in game units, null outside of the map. */
    const pointed = (): MapCenter | null => {
      const { isPresent, isOnControl, x, y } = pointer.state
      const shareX = (x - area.left) / area.size
      const shareY = (y - area.top) / area.size
      const isInside = shareX > 0 && shareX < 1 && shareY > 0 && shareY < 1
      return isPresent && !isOnControl && isInside ? fromPicture(shareX, shareY) : null
    }

    const runClock = (last: number, dt: number, velocity: number, isSettled: boolean) => {
      const state = store.get()
      if (!state.isMinuteRunning) {
        minute = state.minute
        return
      }
      // A filter or a new visit sends the clock back to zero.
      if (state.minute === 0 && minute >= 1) minute = 0
      if (host.reducedMotion) minute = last
      else if (isSettled) {
        minute = Math.min(last, minute + dt * (MINUTES_PER_SECOND + Math.abs(velocity) * 6))
      }
      store.set({ minute: Math.floor(minute), isMinuteRunning: minute < last })
    }

    const showEvents = (last: number, place: MapCenter | null) => {
      const { eventKinds, mapChampion } = store.get()
      const view = [minute, eventKinds.join(), mapChampion, canvas.width].join()
      // Nothing moves on a finished map without a pointer: keep the last picture.
      if (!place && painted === view) return
      painted = place ? '' : view
      const counts = paintEvents(
        ink,
        { minute, isComplete: minute >= last, kinds: eventKinds, champion: mapChampion },
        place ? center : null
      )
      if (place) paintCountCircle(ink, center, host.reducedMotion ? 0 : context.now)
      counted = place
        ? `${formatCount(counts.kill, 'élimination')}, ${formatCount(counts.death, 'mort')}`
        : ''
    }

    const showReach = (lean: number) => {
      const champion = championAt(store.get().reachChampion)
      paintReach(ink, champion, center, { time: host.reducedMotion ? 0 : context.now, lean })
      store.set({ walkSeconds: Math.round(walkSeconds(center, champion.moveSpeed)) })
    }

    return {
      resize() {
        const rect = canvas.getBoundingClientRect()
        const stageTop = host.stage.getBoundingClientRect().top
        area = { left: rect.left, top: rect.top - stageTop, size: Math.max(1, rect.width) }
        sizeMapCanvas(canvas, rect.width)
        painted = ''
      },
      enter() {
        minute = 0
        if (lastMinute !== null) store.set({ minute: 0, isMinuteRunning: true })
      },
      update({ dt, lean, velocity, isSettled }) {
        const place = pointed()
        const goal = place ?? MAP_CENTER
        const share = host.reducedMotion ? 1 : follow(FOLLOW_RATE, dt)
        center.x += (goal.x - center.x) * share
        center.y += (goal.y - center.y) * share
        if (lastMinute === null) {
          showReach(lean)
          return
        }
        runClock(lastMinute, dt, velocity, isSettled)
        showEvents(lastMinute, place)
      },
      step(direction) {
        if (lastMinute === null) return
        const next = Math.min(lastMinute, Math.max(0, store.get().minute + direction))
        store.set({ isMinuteRunning: false, minute: next })
      },
      hint: () => counted,
    }
  }
