import { clamp, springOut } from '@/domains/shared/story/easing'

/** Advice tablets: they land one after the other, then lean towards the pointer. */
export const createTablets = (stage: HTMLElement) => {
  const tablets = [...stage.querySelectorAll<HTMLElement>('[data-tablet]')]
  return {
    frame(t: number, pointerX: number, pointerY: number, lean: number) {
      tablets.forEach((tablet, index) => {
        const centre = ((index + 0.5) / tablets.length) * 2 - 1
        const gap = pointerX - centre
        const landing = (1 - springOut((t - 0.7 - index * 0.08) / 1.1)) * 120
        const lift = Math.exp(-gap * gap * 9) * 3.2
        tablet.style.transform = `translateY(${(landing - lift + lean * (6 + index * 2)).toFixed(2)}%) rotateY(${clamp(gap * 16, -16, 16).toFixed(2)}deg) rotateX(${(pointerY * -5 + lean * 9).toFixed(2)}deg)`
      })
    },
  }
}
