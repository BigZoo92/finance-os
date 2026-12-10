/**
 * CHESS LAB R3F kit, imported only by lazily loaded scene modules.
 * - Rendering is on demand (frameloop "demand"): a frame is drawn after an
 *   interaction or a data change only. Source:
 *   https://r3f.docs.pmnd.rs/advanced/scaling-performance#on-demand-rendering
 * - Adaptive quality: the pixel ratio (clamped to 1.75) drops to half while the camera
 *   moves and recovers 250 ms after the motion stops.
 * - GPU resources created imperatively go through `useDisposeOnUnmount`, which
 *   disposes them when replaced or unmounted; declarative geometries and materials are disposed by R3F.
 * - The camera never moves on its own: only drag, wheel, keys or an explicit
 *   selection move it. A released drag glides to rest (momentum, about 0.4 s) unless
 *   reduced motion is requested; a selection jumps without easing under reduced motion.
 * - Touch: a vertical swipe scrolls the page (touch-action pan-y), a horizontal one
 *   turns the scene, so a phone never gets trapped inside a canvas.
 * - Labels are DOM elements anchored to 3D points: projected after each rendered
 *   frame and written straight to their transform (no React render per frame).
 */
import { css } from '@finance-os/styled-system/css'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { type Material, PMREMGenerator, Spherical, Vector3 } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { SCENE } from '../palette'

type Disposable = { dispose: () => void }

/**
 * Disposes an imperatively created GPU resource (geometry, texture, material) when it is
 * replaced or when the scene unmounts. Pair it with a `useMemo` that creates it.
 */
export function useDisposeOnUnmount(resource: Disposable) {
  useEffect(() => () => resource.dispose(), [resource])
}

/** One studio material per mount, disposed with the scene. */
export function useMaterial<M extends Material>(create: () => M): M {
  const [material] = useState(create)
  useDisposeOnUnmount(material)
  return material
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

export const MAX_DPR = 1.75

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

/** Momentum decay per 60 Hz frame: a flick settles in about 0.4 s. */
const FRICTION = 0.86

/**
 * Orbit around a target: drag to rotate, wheel or pinch to zoom, arrows rotate,
 * plus and minus zoom. Every change invalidates one frame. `focus` moves the
 * target (selection), eased over 380 ms unless reduced motion is requested.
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
  const velocity = useRef({ theta: 0, phi: 0 })
  const dragging = useRef(false)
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
    const pointers = new Map<number, { x: number; y: number }>()
    let pinch = 0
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
    const spread = () => {
      const [a, b] = [...pointers.values()]
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
    }
    const down = (event: PointerEvent) => {
      velocity.current = { theta: 0, phi: 0 }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      pinch = spread()
      dragging.current = true
      element.setPointerCapture(event.pointerId)
    }
    const move = (event: PointerEvent) => {
      const last = pointers.get(event.pointerId)
      if (!last) return
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (pointers.size === 2) {
        const next = spread()
        if (pinch > 0 && next > 0) zoom(pinch / next)
        pinch = next
        return
      }
      const dTheta = (event.clientX - last.x) * 0.008
      // On touch, vertical motion belongs to the page (touch-action pan-y).
      const dPhi = event.pointerType === 'touch' ? 0 : (event.clientY - last.y) * 0.006
      velocity.current = { theta: dTheta, phi: dPhi }
      rotate(dTheta, dPhi)
    }
    const up = (event: PointerEvent) => {
      pointers.delete(event.pointerId)
      pinch = 0
      dragging.current = pointers.size > 0
      if (reducedMotion) velocity.current = { theta: 0, phi: 0 }
      else invalidate()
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
  }, [gl, regress, minDistance, maxDistance, apply, invalidate, reducedMotion])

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

  useFrame((state, delta) => {
    const move = tween.current
    if (move) {
      if (move.start < 0) move.start = state.clock.elapsedTime
      const t = Math.min(1, (state.clock.elapsedTime - move.start) / 0.38)
      const eased = 1 - (1 - t) ** 3
      target.current.lerpVectors(move.from, move.to, eased)
      spherical.current.radius = move.r0 + (move.r1 - move.r0) * eased
      apply()
      if (t >= 1) tween.current = null
    }
    // Momentum after a released drag, frame-rate independent; stops below a hair.
    const v = velocity.current
    if (Math.abs(v.theta) + Math.abs(v.phi) > 1e-4 && !dragging.current) {
      const decay = FRICTION ** (delta * 60)
      v.theta *= decay
      v.phi *= decay
      const s = spherical.current
      s.theta -= v.theta
      s.phi = Math.max(0.15, Math.min(Math.PI / 2 - 0.02, s.phi - v.phi))
      apply()
    }
  })
  return null
}

/* ------------------------------------------------------------------ Labels */

export type SceneLabel = {
  id: string
  position: readonly [number, number, number]
  text: string
  /** strong: brass tick and full ivory (the selection); muted: smaller, dimmer context. */
  tone?: 'strong' | 'normal' | 'muted'
}

const labelLayer = css({
  position: 'absolute',
  inset: '0',
  pointerEvents: 'none',
  overflow: 'hidden',
})
const labelClass = css({
  position: 'absolute',
  top: '0',
  left: '0',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '1.5',
  px: '2',
  py: '0.5',
  rounded: 'control',
  whiteSpace: 'nowrap',
  fontSize: '12px',
  lineHeight: '1.3',
  fontVariantNumeric: 'tabular-nums',
  // Hidden until the projector has placed it (inline opacity, never owned by React).
  opacity: 0,
  willChange: 'transform',
  transitionProperty: 'opacity',
  transitionDuration: 'fast',
  '&[data-tone=strong]': { fontWeight: 'medium', fontSize: '13px' },
  '&[data-tone=muted]': { fontSize: '11px' },
})

/** Projects every label after each rendered frame and writes its transform. */
function LabelProjector({
  labels,
  nodes,
}: {
  labels: readonly SceneLabel[]
  nodes: RefObject<Map<string, HTMLElement>>
}) {
  const size = useThree(state => state.size)
  const point = useMemo(() => new Vector3(), [])
  useFrame(({ camera }) => {
    // useFrame runs before gl.render, which is where three refreshes the view matrix:
    // without this, the frame right after an orbit change projects with the old camera.
    camera.updateMatrixWorld()
    for (const label of labels) {
      const node = nodes.current?.get(label.id)
      if (!node) continue
      point.set(label.position[0], label.position[1], label.position[2]).project(camera)
      const hidden = point.z > 1 || Math.abs(point.x) > 1.05 || Math.abs(point.y) > 1.05
      node.style.opacity = hidden ? '0' : '1'
      const x = ((point.x + 1) / 2) * size.width
      const y = ((1 - point.y) / 2) * size.height
      node.style.transform = `translate(-50%, -120%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
    }
  })
  return null
}

function LabelLayer({
  labels,
  nodes,
  requestFrame,
}: {
  labels: readonly SceneLabel[]
  nodes: RefObject<Map<string, HTMLElement>>
  requestFrame: RefObject<() => void>
}) {
  const layer = useRef<HTMLDivElement>(null)
  // Rebuilt from the DOM after every commit (no per-label ref callbacks to drift), then
  // one frame is requested so new or changed labels are placed at once.
  useLayoutEffect(() => {
    const map = nodes.current
    if (!map || !layer.current) return
    map.clear()
    for (const node of layer.current.querySelectorAll<HTMLElement>('[data-label-id]'))
      map.set(node.dataset.labelId ?? '', node)
    requestFrame.current?.()
  })
  return (
    <div ref={layer} className={labelLayer} aria-hidden="true">
      {labels.map(label => (
        <span
          key={label.id}
          data-label-id={label.id}
          className={labelClass}
          data-tone={label.tone ?? 'normal'}
          style={{
            color: label.tone === 'muted' ? SCENE.bone : SCENE.ivory,
            background: `${SCENE.obsidian}cc`,
            boxShadow: label.tone === 'strong' ? `inset 0 0 0 1px ${SCENE.brass}` : 'none',
          }}
        >
          {label.tone === 'strong' ? (
            <span style={{ width: 6, height: 6, borderRadius: 99, background: SCENE.brass }} />
          ) : null}
          {label.text}
        </span>
      ))}
    </div>
  )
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
  labels = [],
}: {
  label: string
  children: ReactNode
  reducedMotion: boolean
  camera: { distance: number; theta: number; phi: number; target?: [number, number, number] }
  focus?: OrbitFocus | null
  minDistance?: number
  maxDistance?: number
  labels?: readonly SceneLabel[]
}) {
  const nodes = useRef(new Map<string, HTMLElement>())
  const requestFrame = useRef<() => void>(() => undefined)
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Canvas
        frameloop="demand"
        dpr={[1, MAX_DPR]}
        performance={{ min: 0.5, debounce: 250 }}
        gl={{ antialias: true, powerPreference: 'low-power', alpha: false }}
        camera={{ fov: 34, near: 0.1, far: 200 }}
        aria-label={label}
        role="img"
        tabIndex={0}
        style={{ touchAction: 'pan-y', outline: 'none' }}
        onCreated={({ gl, scene, invalidate }) => {
          scene.background = null
          scene.environmentIntensity = 0.55
          requestFrame.current = () => invalidate()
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
        {/* Studio: warm key from above left, cool rim from behind, ivory sky bounce. */}
        <hemisphereLight args={[SCENE.ivory, SCENE.obsidian, 0.35]} />
        <directionalLight position={[-5, 9, 6]} intensity={1.5} color="#fff2dc" />
        <directionalLight position={[6, 4, -8]} intensity={0.9} color="#b9c8e6" />
        <directionalLight position={[4, 2, 7]} intensity={0.25} color={SCENE.bone} />
        <Orbit
          initial={camera}
          focus={focus}
          reducedMotion={reducedMotion}
          minDistance={minDistance}
          maxDistance={maxDistance}
        />
        {labels.length > 0 ? <LabelProjector labels={labels} nodes={nodes} /> : null}
        {children}
      </Canvas>
      {labels.length > 0 ? (
        <LabelLayer labels={labels} nodes={nodes} requestFrame={requestFrame} />
      ) : null}
    </div>
  )
}
