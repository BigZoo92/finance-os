import { follow } from '@/domains/shared/story/easing'
import type { StoryViewport } from '@/domains/shared/story/engine'

/** Pointer of the stage: where it is, what it holds, and what it lets go. */

export interface StagePoint {
  /** Pixels from the top left corner of the screen. */
  readonly x: number
  readonly y: number
}

export interface StageDrag {
  readonly start: StagePoint
  readonly end: StagePoint
  /** Distance covered, in pixels: tells a click from a gesture. */
  readonly travel: number
}

export interface PointerHooks {
  /** Pressed on the page itself, not on a control. */
  readonly onPress: (point: StagePoint) => void
  readonly onDrag: (dx: number, dy: number, drag: StageDrag) => void
  readonly onRelease: (drag: StageDrag) => void
  /** The browser took the gesture over, to scroll. */
  readonly onCancel: () => void
}

const CONTROLS = 'a, button, input, [data-control]'
const FOLLOW_RATE = 7

const elementOf = (event: Event) => (event.target instanceof Element ? event.target : null)

export const createStagePointer = (stage: HTMLElement, hooks: PointerHooks) => {
  let width = 1
  let height = 1
  let drag: (StageDrag & { readonly pointer: number }) | null = null
  const state = {
    x: 0,
    y: 0,
    /** A pointer has been seen on the page. */
    isPresent: false,
    isOnControl: false,
    /** Sentence of the mark under the pointer. */
    tip: '',
    /** Smoothed position, 0 to 1 from the bottom left, as the shaders read it. */
    u: 0.5,
    v: 0.5,
  }

  const read = (event: PointerEvent) => {
    const element = elementOf(event)
    state.x = event.clientX
    state.y = event.clientY
    state.isPresent = true
    state.isOnControl = element?.closest(CONTROLS) != null
    state.tip = element?.closest<HTMLElement>('[data-tip]')?.dataset.tip ?? ''
  }

  const onMove = (event: PointerEvent) => {
    read(event)
    if (!drag || drag.pointer !== event.pointerId) return
    const dx = event.clientX - drag.end.x
    const dy = event.clientY - drag.end.y
    drag = {
      ...drag,
      end: { x: event.clientX, y: event.clientY },
      travel: drag.travel + Math.abs(dx) + Math.abs(dy),
    }
    hooks.onDrag(dx, dy, drag)
  }
  const onDown = (event: PointerEvent) => {
    read(event)
    if (state.isOnControl || event.button !== 0) return
    const point = { x: event.clientX, y: event.clientY }
    drag = { start: point, end: point, travel: 0, pointer: event.pointerId }
    hooks.onPress(point)
  }
  const onUp = (event: PointerEvent) => {
    if (!drag || drag.pointer !== event.pointerId) return
    const released = drag
    drag = null
    hooks.onRelease(released)
  }
  const onCancel = () => {
    if (!drag) return
    drag = null
    hooks.onCancel()
  }
  const onLeave = () => {
    state.isPresent = false
    state.tip = ''
  }

  const controller = new AbortController()
  const options = { signal: controller.signal, passive: true }
  stage.addEventListener('pointermove', onMove, options)
  stage.addEventListener('pointerdown', onDown, options)
  stage.addEventListener('pointerleave', onLeave, options)
  // A drag may end outside of the stage.
  window.addEventListener('pointerup', onUp, options)
  window.addEventListener('pointercancel', onCancel, options)

  return {
    state: state as Readonly<typeof state>,
    get drag(): StageDrag | null {
      return drag
    },
    resize(viewport: StoryViewport) {
      width = viewport.width
      height = viewport.height
    },
    toShader: (point: StagePoint) => [point.x / width, 1 - point.y / height] as const,
    update(dt: number) {
      const share = follow(FOLLOW_RATE, dt)
      state.u += (state.x / width - state.u) * (state.isPresent ? share : 0)
      state.v += (1 - state.y / height - state.v) * (state.isPresent ? share : 0)
    },
    dispose: () => controller.abort(),
  }
}
export type StagePointer = ReturnType<typeof createStagePointer>
