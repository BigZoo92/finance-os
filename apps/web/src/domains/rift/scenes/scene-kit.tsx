/**
 * Shared R3F helpers, imported only from lazily loaded scene modules.
 * Rendering is on demand (frameloop "demand"): a frame is drawn only after an
 * interaction or a data change, never in an ambient loop. R3F disposes the
 * geometries and materials it created when the scene unmounts.
 * Source: https://r3f.docs.pmnd.rs/advanced/scaling-performance#on-demand-rendering
 */
import { Canvas, type ThreeElements, useThree } from '@react-three/fiber'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import type { Group } from 'three'

export type ScenePalette = {
  accent: string
  foreground: string
  muted: string
  positive: string
  negative: string
  surface: string
  categorical: string[]
}

const FALLBACK: ScenePalette = {
  accent: '#f97a3c',
  foreground: '#f6f1e6',
  muted: '#a89e8b',
  positive: '#36a6b8',
  negative: '#e8775f',
  surface: '#2c2720',
  categorical: ['#f97a3c', '#6fb5aa', '#dccba6', '#4cbb82', '#d9a441', '#e0685a'],
}

/** Resolve Panda color variables on the scene's own element (it inherits [data-domain] and .dark). */
export const readPalette = (element: Element | null): ScenePalette => {
  if (!element || typeof getComputedStyle === 'undefined') return FALLBACK
  const style = getComputedStyle(element)
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    accent: read('--colors-domain-accent', FALLBACK.accent),
    foreground: read('--colors-foreground', FALLBACK.foreground),
    muted: read('--colors-muted-foreground', FALLBACK.muted),
    positive: read('--colors-positive', FALLBACK.positive),
    negative: read('--colors-negative', FALLBACK.negative),
    surface: read('--colors-surface-1', FALLBACK.surface),
    categorical: [1, 2, 3, 4, 5, 6].map((index, position) =>
      read(`--colors-chart-${index}`, FALLBACK.categorical[position] ?? FALLBACK.accent)
    ),
  }
}

export function usePalette() {
  const ref = useRef<HTMLDivElement>(null)
  const [palette, setPalette] = useState<ScenePalette>(FALLBACK)
  useEffect(() => {
    setPalette(readPalette(ref.current))
  }, [])
  return { ref, palette }
}

/**
 * Drag to rotate, pinch (or the wheel once focused) to zoom, arrow keys to rotate, +/- to zoom.
 * Every change calls `invalidate()` once: no continuous rendering.
 */
function Orbit({ children, initialZoom = 6 }: { children: ReactNode; initialZoom?: number }) {
  const group = useRef<Group>(null)
  const { gl, camera, invalidate } = useThree()
  useEffect(() => {
    const element = gl.domElement
    let dragging = false
    let lastX = 0
    let lastY = 0
    camera.position.set(0, 0, initialZoom)
    // Start slightly from above so depth reads at once.
    if (group.current) group.current.rotation.set(0.45, -0.6, 0)
    const rotate = (dx: number, dy: number) => {
      if (!group.current) return
      group.current.rotation.y += dx
      group.current.rotation.x = Math.max(-1.2, Math.min(1.2, group.current.rotation.x + dy))
      invalidate()
    }
    const zoom = (factor: number) => {
      camera.position.z = Math.max(2.2, Math.min(14, camera.position.z * factor))
      invalidate()
    }
    const down = (event: PointerEvent) => {
      dragging = true
      lastX = event.clientX
      lastY = event.clientY
      element.setPointerCapture(event.pointerId)
    }
    const move = (event: PointerEvent) => {
      if (!dragging) return
      rotate((event.clientX - lastX) * 0.008, (event.clientY - lastY) * 0.008)
      lastX = event.clientX
      lastY = event.clientY
    }
    const up = () => {
      dragging = false
    }
    const keyTarget = (element.closest('[tabindex="0"]') as HTMLElement | null) ?? element
    // The page keeps its scroll: the wheel zooms only once the viewer engaged the scene
    // (focused it by click or Tab) or pinches on a trackpad (ctrlKey wheel).
    const wheel = (event: WheelEvent) => {
      const engaged = event.ctrlKey || keyTarget.contains(document.activeElement)
      if (!engaged) return
      event.preventDefault()
      zoom(event.deltaY > 0 ? 1.08 : 0.92)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') rotate(-0.12, 0)
      else if (event.key === 'ArrowRight') rotate(0.12, 0)
      else if (event.key === 'ArrowUp') rotate(0, -0.12)
      else if (event.key === 'ArrowDown') rotate(0, 0.12)
      else if (event.key === '+' || event.key === '=') zoom(0.9)
      else if (event.key === '-') zoom(1.1)
      else return
      event.preventDefault()
    }
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', up)
    element.addEventListener('pointercancel', up)
    element.addEventListener('wheel', wheel, { passive: false })
    keyTarget.addEventListener('keydown', key)
    invalidate()
    return () => {
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', up)
      element.removeEventListener('pointercancel', up)
      element.removeEventListener('wheel', wheel)
      keyTarget.removeEventListener('keydown', key)
    }
  }, [gl, camera, invalidate, initialZoom])
  return <group ref={group}>{children}</group>
}

export function SceneCanvas({
  label,
  children,
  zoom,
}: {
  label: string
  children: ReactNode
  zoom?: number
}) {
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 1.75]}
      performance={{ min: 0.5 }}
      gl={{ antialias: true, powerPreference: 'low-power', alpha: true }}
      camera={{ fov: 45, near: 0.1, far: 100 }}
      aria-label={label}
      role="img"
      tabIndex={0}
      // Vertical swipes scroll the page, horizontal drags rotate (never trap the page).
      style={{ touchAction: 'pan-y', outlineOffset: '-2px' }}
    >
      <ambientLight intensity={0.75} />
      <directionalLight position={[4, 6, 5]} intensity={1.1} />
      <Orbit {...(zoom === undefined ? {} : { initialZoom: zoom })}>{children}</Orbit>
    </Canvas>
  )
}

/** Hover state that requests one frame per change. */
export function useHover<T>() {
  const { invalidate } = useThree()
  const [hovered, setHovered] = useState<T | null>(null)
  const set = useCallback(
    (value: T | null) => {
      setHovered(value)
      invalidate()
    },
    [invalidate]
  )
  return [hovered, set] as const
}

export type MeshProps = ThreeElements['mesh']
