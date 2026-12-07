/**
 * CHESS LAB R3F kit, imported only by lazily loaded scene modules.
 * - Rendering is on demand (frameloop "demand"): a frame is drawn after an
 *   interaction or a data change only. Source:
 *   https://r3f.docs.pmnd.rs/advanced/scaling-performance#on-demand-rendering
 * - Adaptive quality: the pixel ratio drops to half while the camera moves (R3F
 *   performance regression) and recovers 250 ms after the motion stops.
 * - GPU resources created imperatively go through `useDisposeOnUnmount`, which
 *   disposes them when replaced or unmounted; declarative geometries and materials are disposed by R3F.
 * - The camera never moves on its own: only drag, wheel, keys or an explicit
 *   selection move it, and a selection jumps without easing under reduced motion.
 */
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from 'react'
import { PMREMGenerator, Spherical, Vector3 } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { SCENE } from '../palette'

type Disposable = { dispose: () => void }

/**
 * Disposes an imperatively created GPU resource (geometry, texture) when it is
 * replaced or when the scene unmounts. Pair it with a `useMemo` that creates it.
 */
export function useDisposeOnUnmount(resource: Disposable) {
  useEffect(() => () => resource.dispose(), [resource])
}

/** Soft studio reflections so polished brass reads as metal; disposed on unmount. */
function StudioEnvironment() {
  const gl = useThree(state => state.gl)
  const environment = useMemo(() => {
    const pmrem = new PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const target = pmrem.fromScene(room, 0.04)
    room.dispose()
    pmrem.dispose()
    return target
  }, [gl])
  useDisposeOnUnmount(environment)
  return <primitive attach="environment" object={environment.texture} />
}

const MAX_DPR = 1.75

/** Pixel ratio follows the performance factor (1 at rest, down to `min` while moving). */
function AdaptiveDpr() {
  const current = useThree(state => state.performance.current)
  const setDpr = useThree(state => state.setDpr)
  useEffect(() => {
    const device = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
    setDpr(Math.max(1, Math.min(MAX_DPR, device)) * current)
  }, [current, setDpr])
  return null
}

export type OrbitFocus = { target: [number, number, number]; distance: number }

/**
 * Orbit around a target: drag to rotate, wheel or pinch to zoom, arrows rotate,
 * plus and minus zoom. Every change invalidates one frame. `focus` moves the
 * target (selection), eased over 450 ms unless reduced motion is requested.
 */
function Orbit({
  initial,
  focus,
  reducedMotion,
  minDistance,
  maxDistance,
}: {
  initial: { distance: number; theta: number; phi: number; target?: [number, number, number] }
  focus: OrbitFocus | null
  reducedMotion: boolean
  minDistance: number
  maxDistance: number
}) {
  // Narrow selectors: the performance object is replaced on every regression, so
  // depending on it would rebind the listeners (and drop a drag) mid-gesture.
  const gl = useThree(state => state.gl)
  const camera = useThree(state => state.camera)
  const invalidate = useThree(state => state.invalidate)
  const regress = useThree(state => state.performance.regress)
  const spherical = useRef(new Spherical(initial.distance, initial.phi, initial.theta))
  const target = useRef(new Vector3(...(initial.target ?? [0, 0, 0])))
  const tween = useRef<{
    from: Vector3
    to: Vector3
    r0: number
    r1: number
    start: number
  } | null>(null)

  const apply = useCallback(() => {
    const offset = new Vector3().setFromSpherical(spherical.current)
    camera.position.copy(target.current).add(offset)
    camera.lookAt(target.current)
    invalidate()
  }, [camera, invalidate])

  useEffect(() => {
    const element = gl.domElement
    let dragging = false
    let lastX = 0
    let lastY = 0
    const rotate = (dTheta: number, dPhi: number) => {
      const s = spherical.current
      s.theta -= dTheta
      s.phi = Math.max(0.15, Math.min(Math.PI / 2 - 0.02, s.phi - dPhi))
      regress()
      apply()
    }
    const zoom = (factor: number) => {
      const s = spherical.current
      s.radius = Math.max(minDistance, Math.min(maxDistance, s.radius * factor))
      regress()
      apply()
    }
    const down = (event: PointerEvent) => {
      dragging = true
      lastX = event.clientX
      lastY = event.clientY
      element.setPointerCapture(event.pointerId)
    }
    const move = (event: PointerEvent) => {
      if (!dragging) return
      rotate((event.clientX - lastX) * 0.008, (event.clientY - lastY) * 0.006)
      lastX = event.clientX
      lastY = event.clientY
    }
    const up = () => {
      dragging = false
    }
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      zoom(event.deltaY > 0 ? 1.08 : 0.92)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') rotate(-0.12, 0)
      else if (event.key === 'ArrowRight') rotate(0.12, 0)
      else if (event.key === 'ArrowUp') rotate(0, 0.08)
      else if (event.key === 'ArrowDown') rotate(0, -0.08)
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
    // The focusable element is the Canvas wrapper (tabIndex), not the canvas itself.
    const keyTarget = (element.closest('[tabindex="0"]') as HTMLElement | null) ?? element
    keyTarget.addEventListener('keydown', key)
    apply()
    return () => {
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', up)
      element.removeEventListener('pointercancel', up)
      element.removeEventListener('wheel', wheel)
      keyTarget.removeEventListener('keydown', key)
    }
  }, [gl, regress, minDistance, maxDistance, apply])

  useEffect(() => {
    if (!focus) return
    const to = new Vector3(...focus.target)
    if (reducedMotion) {
      target.current.copy(to)
      spherical.current.radius = focus.distance
      apply()
      return
    }
    tween.current = {
      from: target.current.clone(),
      to,
      r0: spherical.current.radius,
      r1: focus.distance,
      start: -1,
    }
    invalidate()
  }, [focus, reducedMotion, apply, invalidate])

  useFrame(state => {
    const move = tween.current
    if (!move) return
    if (move.start < 0) move.start = state.clock.elapsedTime
    const t = Math.min(1, (state.clock.elapsedTime - move.start) / 0.45)
    const eased = 1 - (1 - t) ** 3
    target.current.lerpVectors(move.from, move.to, eased)
    spherical.current.radius = move.r0 + (move.r1 - move.r0) * eased
    apply()
    if (t >= 1) tween.current = null
  })
  return null
}

declare global {
  interface Window {
    /** Opt-in render timing for measurements (never set by the app). */
    __chessFrameProbe?: number[]
  }
}

export function ChessCanvas({
  label,
  children,
  reducedMotion,
  camera,
  focus = null,
  minDistance = 2,
  maxDistance = 30,
}: {
  label: string
  children: ReactNode
  reducedMotion: boolean
  camera: { distance: number; theta: number; phi: number; target?: [number, number, number] }
  focus?: OrbitFocus | null
  minDistance?: number
  maxDistance?: number
}) {
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, MAX_DPR]}
      performance={{ min: 0.5, debounce: 250 }}
      gl={{ antialias: true, powerPreference: 'low-power', alpha: false }}
      camera={{ fov: 38, near: 0.1, far: 200 }}
      aria-label={label}
      role="img"
      tabIndex={0}
      style={{ touchAction: 'none', outline: 'none' }}
      onCreated={({ gl, scene }) => {
        scene.background = null
        gl.setClearColor(SCENE.obsidian)
        const probe = typeof window === 'undefined' ? undefined : window.__chessFrameProbe
        if (probe) {
          const render = gl.render.bind(gl)
          gl.render = (s, c) => {
            const start = window.performance.now()
            render(s, c)
            probe.push(window.performance.now() - start)
          }
        }
      }}
    >
      <StudioEnvironment />
      <AdaptiveDpr />
      <ambientLight intensity={0.25} />
      {/* Key light warm from above left, rim light cool from behind: restrained, no bloom. */}
      <directionalLight position={[-5, 9, 6]} intensity={1.4} color="#fff4e0" />
      <directionalLight position={[6, 3, -8]} intensity={0.5} color="#b8c7ff" />
      <Orbit
        initial={camera}
        focus={focus}
        reducedMotion={reducedMotion}
        minDistance={minDistance}
        maxDistance={maxDistance}
      />
      {children}
    </Canvas>
  )
}
