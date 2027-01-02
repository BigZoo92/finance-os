import { clamp, follow } from '@/domains/shared/story/easing'

/** Pointer over the stage: position, a slow follower, drags and taps. */

/** Controls of the page keep their own clicks and moves. */
const CONTROLS = 'button, a, input, label, [data-controls]'
const SLOP = 8
const DRAG_SLOP = 6
const FOLLOW_RATE = 4.4

export interface PointerState {
  /** -1 to 1, right and up. */
  x: number
  y: number
  /** Pixels in the viewport. */
  px: number
  py: number
  /** The pointer has been seen over the stage and is not on a control. */
  free: boolean
  slowX: number
  slowY: number
  dragging: boolean
}

export interface PointerHooks {
  readonly onStroke: (fromX: number, fromY: number, x: number, y: number, width: number) => void
  readonly onMove: () => void
  /** Horizontal drag, in screen widths. */
  readonly onDrag: (dx: number) => void
  readonly onTap: () => void
}

export const createPointer = (stage: HTMLElement, reducedMotion: boolean, hooks: PointerHooks) => {
  const state: PointerState = {
    x: 0.24,
    y: 0.1,
    px: 0,
    py: 0,
    free: false,
    slowX: 0.24,
    slowY: 0.1,
    dragging: false,
  }
  let width = 1
  let height = 1
  let travelled = 0
  let isDown = false
  const isControl = (event: Event) =>
    event.target instanceof Element && event.target.closest(CONTROLS) !== null

  const place = (event: PointerEvent | MouseEvent) => {
    state.px = event.clientX
    state.py = event.clientY
    state.x = (event.clientX / width) * 2 - 1
    state.y = 1 - (event.clientY / height) * 2
  }

  const onPointerMove = (event: PointerEvent) => {
    const { px, py } = state
    const distance = Math.hypot(event.clientX - px, event.clientY - py)
    if (!reducedMotion && state.free && distance > 1.5) {
      hooks.onStroke(px, py, event.clientX, event.clientY, clamp(distance * 0.12, 1.4, 5))
    }
    place(event)
    state.free = !isControl(event)
    if (state.free) hooks.onMove()
    if (!isDown) return
    travelled += distance
    if (travelled > DRAG_SLOP) {
      state.dragging = true
      hooks.onDrag((event.clientX - px) / width)
    }
  }
  const onPointerDown = (event: PointerEvent) => {
    if (isControl(event)) return
    isDown = true
    travelled = 0
    place(event)
    state.free = true
  }
  const release = () => {
    isDown = false
    state.dragging = false
  }
  const onPointerLeave = () => {
    release()
    state.free = false
  }
  const onClick = (event: MouseEvent) => {
    if (isControl(event) || travelled > SLOP) return
    place(event)
    hooks.onTap()
  }

  stage.addEventListener('pointermove', onPointerMove, { passive: true })
  stage.addEventListener('pointerdown', onPointerDown)
  stage.addEventListener('pointerup', release)
  stage.addEventListener('pointercancel', release)
  stage.addEventListener('pointerleave', onPointerLeave)
  stage.addEventListener('click', onClick)

  return {
    state,
    resize(nextWidth: number, nextHeight: number) {
      width = nextWidth
      height = nextHeight
    },
    follow(dt: number) {
      const share = follow(FOLLOW_RATE, dt)
      state.slowX += (state.x - state.slowX) * share
      state.slowY += (state.y - state.slowY) * share
    },
    dispose() {
      stage.removeEventListener('pointermove', onPointerMove)
      stage.removeEventListener('pointerdown', onPointerDown)
      stage.removeEventListener('pointerup', release)
      stage.removeEventListener('pointercancel', release)
      stage.removeEventListener('pointerleave', onPointerLeave)
      stage.removeEventListener('click', onClick)
    },
  }
}
