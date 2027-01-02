/** Wheel and touch of the page, as vertical moves in pixels. Keyboard and scrollbar stay native. */

const LINE = 20
/** The stage does not slide under the finger: a plain swipe must be enough to turn a page. */
const TOUCH_GAIN = 1.8
/** Inertia of a flick: share of the speed kept after one second, and the speed that ends it. */
const FRICTION = 0.03
const REST = 40
/** A finger that stopped this long before leaving throws nothing, in milliseconds. */
const STILL = 80

export interface ScrollInputHooks {
  /** A finger has just been put down. */
  readonly onBegin: () => void
  readonly onMove: (pixels: number) => void
}

/** Dialogs, sliders and boxes with their own vertical scroll keep their gestures. */
const keepsGesture = (target: EventTarget | null) => {
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (node === document.body) return false
    if (node.matches('dialog, [role=dialog], [role=listbox], input, select, textarea')) return true
    if (node.scrollHeight > node.clientHeight + 1) {
      const { overflowY } = getComputedStyle(node)
      if (overflowY === 'auto' || overflowY === 'scroll') return true
    }
  }
  return false
}

export const listenToScroll = ({ onBegin, onMove }: ScrollInputHooks) => {
  let touch: { x: number; y: number; time: number } | null = null
  /** Null until the first move tells a vertical gesture from a horizontal one. */
  let isVertical: boolean | null = null
  let speed = 0
  let inertia = 0

  const stopInertia = () => {
    cancelAnimationFrame(inertia)
    inertia = 0
  }

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || event.ctrlKey || keepsGesture(event.target)) return
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    event.preventDefault()
    stopInertia()
    const unit = event.deltaMode === 1 ? LINE : event.deltaMode === 2 ? window.innerHeight : 1
    onMove(event.deltaY * unit)
  }

  const onTouchStart = (event: TouchEvent) => {
    stopInertia()
    const [finger] = event.touches
    touch = null
    if (!finger || event.touches.length > 1 || keepsGesture(event.target)) return
    touch = { x: finger.clientX, y: finger.clientY, time: event.timeStamp }
    isVertical = null
    speed = 0
    onBegin()
  }
  const onTouchMove = (event: TouchEvent) => {
    const [finger] = event.touches
    if (!touch || !finger) return
    const moved = (touch.y - finger.clientY) * TOUCH_GAIN
    isVertical ??= Math.abs(touch.y - finger.clientY) > Math.abs(touch.x - finger.clientX)
    if (!isVertical || !event.cancelable) {
      touch = null
      return
    }
    event.preventDefault()
    const seconds = Math.max(1, event.timeStamp - touch.time) / 1000
    speed += (moved / seconds - speed) * 0.5
    touch = { x: finger.clientX, y: finger.clientY, time: event.timeStamp }
    onMove(moved)
  }
  const onTouchEnd = (event: TouchEvent) => {
    if (!touch) return
    const isStill = event.timeStamp - touch.time > STILL
    touch = null
    if (isStill || !isVertical) return
    let previous = performance.now()
    const glide = (time: number) => {
      const seconds = Math.min(0.05, Math.max(0, time - previous) / 1000)
      previous = time
      speed *= FRICTION ** seconds
      if (Math.abs(speed) < REST) return
      onMove(speed * seconds)
      inertia = requestAnimationFrame(glide)
    }
    inertia = requestAnimationFrame(glide)
  }
  const onTouchCancel = () => {
    touch = null
  }

  window.addEventListener('wheel', onWheel, { passive: false })
  window.addEventListener('touchstart', onTouchStart, { passive: true })
  window.addEventListener('touchmove', onTouchMove, { passive: false })
  window.addEventListener('touchend', onTouchEnd)
  window.addEventListener('touchcancel', onTouchCancel)
  return () => {
    stopInertia()
    window.removeEventListener('wheel', onWheel)
    window.removeEventListener('touchstart', onTouchStart)
    window.removeEventListener('touchmove', onTouchMove)
    window.removeEventListener('touchend', onTouchEnd)
    window.removeEventListener('touchcancel', onTouchCancel)
  }
}
