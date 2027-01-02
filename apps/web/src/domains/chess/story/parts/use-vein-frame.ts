import { type RefObject, useEffect, useState } from 'react'
import type { VeinFrame } from '../model/veins'

const DEFAULT_FRAME: VeinFrame = { width: 1440, height: 900, portrait: false }
const PORTRAIT_ASPECT = 0.8

/** Size of the element the veins run through. The server draws a laptop screen. */
export const useVeinFrame = (ref: RefObject<HTMLElement | null>) => {
  const [frame, setFrame] = useState(DEFAULT_FRAME)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      if (width === 0 || height === 0) return
      setFrame({ width, height, portrait: width / height < PORTRAIT_ASPECT })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return frame
}
