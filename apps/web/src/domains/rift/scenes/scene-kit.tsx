/**
 * RIFT//OS observatory kit, imported only from lazily loaded scene modules.
 *
 * - Rendering is on demand (frameloop "demand"): a frame is drawn after an interaction or a
 *   data change, never in an ambient loop. DPR is clamped to 1.5.
 * - Materials: physically lit `MeshStandardMaterial` extended through `onBeforeCompile` with a
 *   fresnel rim and a per-instance emphasis attribute (hover, selection, filter), plus two small
 *   shaders: a fresnel shell (reference surfaces such as a median) and a back-face halo
 *   (atmospheric glow around luminous bodies). A seeded starfield is one draw call.
 * - Labels are HTML anchored to 3D points: projected on every rendered frame and written to the
 *   element's transform directly (no React state per frame).
 * - Every material and geometry created here is disposed on unmount.
 * Source: https://r3f.docs.pmnd.rs/advanced/scaling-performance#on-demand-rendering
 */
import { css } from '@finance-os/styled-system/css'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import {
  type MutableRefObject,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  FrontSide,
  type Group,
  MeshStandardMaterial,
  NormalBlending,
  ShaderMaterial,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from 'three'

export type ScenePalette = {
  dark: boolean
  accent: string
  foreground: string
  muted: string
  positive: string
  negative: string
  surface: string
  /** Scene ground: deep night blue in dark, pale chart paper in light. */
  sky: string
  categorical: string[]
}

const FALLBACK: ScenePalette = {
  dark: true,
  accent: '#8ea4ff',
  foreground: '#f6f1e6',
  muted: '#a89e8b',
  positive: '#36a6b8',
  negative: '#e8775f',
  surface: '#2c2720',
  sky: '#0b1024',
  categorical: ['#8ea4ff', '#6fb5aa', '#dccba6', '#4cbb82', '#d9a441', '#e0685a'],
}

/** Resolve Panda color variables on the scene's own element (it inherits [data-domain] and .dark). */
export const readPalette = (element: Element | null): ScenePalette => {
  if (!element || typeof getComputedStyle === 'undefined') return FALLBACK
  const style = getComputedStyle(element)
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  const dark = document.documentElement.classList.contains('dark')
  return {
    dark,
    accent: read('--colors-domain-accent', FALLBACK.accent),
    foreground: read('--colors-foreground', FALLBACK.foreground),
    muted: read('--colors-muted-foreground', FALLBACK.muted),
    positive: read('--colors-positive', FALLBACK.positive),
    negative: read('--colors-negative', FALLBACK.negative),
    surface: read('--colors-surface-1', FALLBACK.surface),
    // The stage paints the sky with CSS; the scene only needs it to fade dimmed bodies into it.
    sky: dark ? '#0b1024' : '#eef1fb',
    categorical: [1, 2, 3, 4, 5, 6].map((index, position) =>
      read(`--colors-chart-${index}`, FALLBACK.categorical[position] ?? FALLBACK.accent)
    ),
  }
}

/** Palette of the scene element, refreshed when the theme class on <html> changes. */
export function usePalette() {
  const ref = useRef<HTMLDivElement>(null)
  const [palette, setPalette] = useState<ScenePalette>(FALLBACK)
  useEffect(() => {
    const update = () => setPalette(readPalette(ref.current))
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return { ref, palette }
}

/** Dispose a memoised three.js resource when it is replaced or the scene unmounts. */
export function useDisposal<T extends { dispose: () => void }>(value: T) {
  useEffect(() => () => value.dispose(), [value])
  return value
}

/* ------------------------------------------------------------------ materials */

export type RimOptions = {
  color: string
  rim: string
  rimPower?: number
  rimStrength?: number
  roughness?: number
  metalness?: number
  opacity?: number
  /** Read the per-instance `aEmphasis` attribute: -1 dimmed, 0 rest, 1 hovered or selected. */
  emphasis?: boolean
  /** Color dimmed bodies fade toward (the sky). */
  fade?: string
}

/**
 * Lit standard material with a fresnel rim. With `emphasis`, an instanced mesh carrying an
 * `aEmphasis` attribute brightens hovered or selected instances and fades filtered-out ones.
 */
export function rimMaterial({
  color,
  rim,
  rimPower = 2.4,
  rimStrength = 0.9,
  roughness = 0.42,
  metalness = 0.08,
  opacity = 1,
  emphasis = false,
  fade = FALLBACK.sky,
}: RimOptions) {
  const material = new MeshStandardMaterial({
    color,
    roughness,
    metalness,
    transparent: opacity < 1,
    opacity,
  })
  const uniforms = {
    uRimColor: { value: new Color(rim) },
    uRimPower: { value: rimPower },
    uRimStrength: { value: rimStrength },
    uFade: { value: new Color(fade) },
  }
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms)
    if (emphasis) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute float aEmphasis;\nvarying float vEmphasis;'
        )
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEmphasis = aEmphasis;')
    }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uRimColor;
uniform float uRimPower;
uniform float uRimStrength;
uniform vec3 uFade;
${emphasis ? 'varying float vEmphasis;' : 'const float vEmphasis = 0.0;'}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (vEmphasis < -0.5) diffuseColor.rgb = mix(diffuseColor.rgb, uFade, 0.78);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float rimFactor = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), uRimPower);
float lit = vEmphasis > 0.5 ? 1.0 : 0.0;
float dim = vEmphasis < -0.5 ? 0.15 : 1.0;
vec3 rimTint = mix(uRimColor, diffuseColor.rgb, 0.55);
totalEmissiveRadiance += rimTint * rimFactor * uRimStrength * dim * (1.0 + 1.6 * lit);
totalEmissiveRadiance += diffuseColor.rgb * 0.45 * lit;`
      )
  }
  material.customProgramCacheKey = () => `rift-rim-${emphasis ? 'e' : 'p'}`
  return material
}

const SHELL_VERTEX = /* glsl */ `
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`

/**
 * Reference surface: transparent at the centre, bright along its silhouette (fresnel), so a
 * median or a threshold reads as a boundary without hiding what is inside it.
 */
export function shellMaterial(color: string, strength = 0.55, additive = true) {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uStrength: { value: strength } },
    vertexShader: SHELL_VERTEX,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  float facing = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  float edge = pow(1.0 - facing, 3.0);
  gl_FragColor = vec4(uColor, (0.04 + edge) * uStrength);
}`,
    transparent: true,
    depthWrite: false,
    side: FrontSide,
    blending: additive ? AdditiveBlending : NormalBlending,
  })
}

/** Atmospheric halo: a back-face shell around a luminous body, glowing out from its edge. */
export function haloMaterial(color: string, strength = 0.8, additive = true) {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uStrength: { value: strength } },
    vertexShader: SHELL_VERTEX,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  float d = clamp(-dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
  gl_FragColor = vec4(uColor, pow(d, 2.6) * uStrength);
}`,
    transparent: true,
    depthWrite: false,
    side: BackSide,
    blending: additive ? AdditiveBlending : NormalBlending,
  })
}

/* ------------------------------------------------------------------ sky */

const FOV = 40

const seeded = (seed: number) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** A seeded field of faint stars on a far sphere: depth cue when the scene turns, one draw call. */
function Starfield({ color, dark }: { color: string; dark: boolean }) {
  const { gl } = useThree()
  const geometry = useDisposal(
    useMemo(() => {
      const random = seeded(7)
      const count = 420
      const positions: number[] = []
      const sizes: number[] = []
      for (let index = 0; index < count; index++) {
        const u = random() * 2 - 1
        const theta = random() * Math.PI * 2
        const r = 28 + random() * 6
        const s = Math.sqrt(1 - u * u)
        positions.push(Math.cos(theta) * s * r, u * r, Math.sin(theta) * s * r)
        sizes.push(0.6 + random() ** 3 * 2.2)
      }
      const built = new BufferGeometry()
      built.setAttribute('position', new Float32BufferAttribute(positions, 3))
      built.setAttribute('aSize', new Float32BufferAttribute(sizes, 1))
      return built
    }, [])
  )
  const material = useDisposal(
    useMemo(
      () =>
        new ShaderMaterial({
          uniforms: {
            uColor: { value: new Color(color) },
            uPixelRatio: { value: gl.getPixelRatio() },
            uAlpha: { value: dark ? 0.55 : 0.28 },
          },
          vertexShader: /* glsl */ `
attribute float aSize;
uniform float uPixelRatio;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPixelRatio;
}`,
          fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(uColor, (1.0 - d * 2.0) * uAlpha);
}`,
          transparent: true,
          depthWrite: false,
        }),
      [color, dark, gl]
    )
  )
  return <points geometry={geometry} material={material} />
}

/* ------------------------------------------------------------------ camera */

/**
 * Drag to rotate, pinch (or the wheel once focused) to zoom, arrow keys to rotate, +/- to zoom,
 * 0 to recentre. Every change calls `invalidate()` once: no continuous rendering, and keyboard
 * changes are instant (no tween on a repeated action).
 */
function Orbit({
  children,
  radius,
  resetKey,
  tilt,
}: {
  children: ReactNode
  radius: number
  resetKey: number
  tilt: [number, number]
}) {
  const group = useRef<Group>(null)
  const { gl, camera, invalidate } = useThree()
  // Fit the data sphere in the narrower of the two fields of view (a phone stage is portrait).
  const aspect = useThree(state => state.size.width / Math.max(1, state.size.height))
  const half = ((FOV / 2) * Math.PI) / 180
  const distance = radius / Math.sin(Math.min(half, Math.atan(Math.tan(half) * aspect))) + 0.4
  const reset = useCallback(() => {
    camera.position.set(0, 0, distance)
    camera.lookAt(0, 0, 0)
    group.current?.rotation.set(tilt[0], tilt[1], 0)
    invalidate()
  }, [camera, distance, invalidate, tilt])
  // A new resetKey (the Recadrer button) puts the camera back.
  useEffect(() => {
    if (resetKey >= 0) reset()
  }, [reset, resetKey])
  useEffect(() => {
    const element = gl.domElement
    let dragging = false
    let lastX = 0
    let lastY = 0
    const rotate = (dx: number, dy: number) => {
      if (!group.current) return
      group.current.rotation.y += dx
      group.current.rotation.x = Math.max(-1.25, Math.min(1.25, group.current.rotation.x + dy))
      invalidate()
    }
    const zoom = (factor: number) => {
      camera.position.z = Math.max(
        distance * 0.35,
        Math.min(distance * 2.4, camera.position.z * factor)
      )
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
      else if (event.key === '0') reset()
      else return
      event.preventDefault()
    }
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', up)
    element.addEventListener('pointercancel', up)
    element.addEventListener('wheel', wheel, { passive: false })
    keyTarget.addEventListener('keydown', key)
    return () => {
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', up)
      element.removeEventListener('pointercancel', up)
      element.removeEventListener('wheel', wheel)
      keyTarget.removeEventListener('keydown', key)
    }
  }, [gl, camera, invalidate, distance, reset])
  return <group ref={group}>{children}</group>
}

/* ------------------------------------------------------------------ labels */

export type SceneLabel = {
  id: string
  position: readonly [number, number, number]
  text: string
  /** Secondary line in mono (a value). */
  value?: string
  tone?: 'accent' | 'strong' | 'muted'
}

type LabelElements = MutableRefObject<Map<string, HTMLElement>>

const sizes = new WeakMap<HTMLElement, { key: string; width: number; height: number }>()
const TONE_RANK = { accent: 0, strong: 1, muted: 2 } as const
const scratch = new Vector3()
const centre = new Vector3()

/** Projects every anchored label on each rendered frame (demand mode: only when something moved). */
function LabelProjector({
  labels,
  elements,
}: {
  labels: readonly SceneLabel[]
  elements: LabelElements
}) {
  const anchor = useRef<Group>(null)
  const current = useRef(labels)
  const { invalidate } = useThree()
  // A new label mounts its element after the frame that announced it: draw once more.
  useEffect(() => {
    current.current = labels
    invalidate()
  }, [labels, invalidate])
  useFrame(({ camera, size }) => {
    const group = anchor.current
    if (!group) return
    group.updateWorldMatrix(true, false)
    centre.set(0, 0, 0).applyMatrix4(group.matrixWorld)
    const centreDistance = camera.position.distanceTo(centre)
    // Accent labels (hovered, selected, the subject) are placed first; a later label that would
    // overlap one already placed is hidden for this frame instead of stacking on it.
    const placed: { left: number; right: number; top: number; bottom: number }[] = []
    // Read every chip size before any transform is written: no style recalculation per label.
    for (const label of current.current) {
      const element = elements.current.get(label.id)
      const chip = element?.firstElementChild as HTMLElement | null | undefined
      const key = `${label.text}|${label.value ?? ''}`
      if (chip && sizes.get(chip)?.key !== key)
        sizes.set(chip, { key, width: chip.offsetWidth, height: chip.offsetHeight })
    }
    const ordered = [...current.current].sort(
      (a, b) => TONE_RANK[a.tone ?? 'strong'] - TONE_RANK[b.tone ?? 'strong']
    )
    for (const label of ordered) {
      const element = elements.current.get(label.id)
      if (!element) continue
      scratch
        .set(label.position[0], label.position[1], label.position[2])
        .applyMatrix4(group.matrixWorld)
      const depth = camera.position.distanceTo(scratch) - centreDistance
      scratch.project(camera)
      const x = ((scratch.x + 1) / 2) * size.width
      const y = ((1 - scratch.y) / 2) * size.height
      element.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
      const chip = element.firstElementChild as HTMLElement | null
      const measured = chip ? sizes.get(chip) : undefined
      const width = measured?.width ?? 0
      const height = measured?.height ?? 0
      const box = {
        left: x - width / 2,
        right: x + width / 2,
        top: y - height - 10,
        bottom: y - 10,
      }
      const collides = placed.some(
        other =>
          box.left < other.right + 4 &&
          box.right > other.left - 4 &&
          box.top < other.bottom + 2 &&
          box.bottom > other.top - 2
      )
      // Far labels recede but stay readable; anything behind the camera disappears.
      const visible = scratch.z <= 1 && !collides
      if (visible) placed.push(box)
      element.style.opacity = visible ? (depth > 0.4 ? '0.6' : '1') : '0'
    }
  })
  return <group ref={anchor} />
}

const labelLayer = css({
  position: 'absolute',
  inset: '0',
  pointerEvents: 'none',
  overflow: 'hidden',
})
const labelChip = css({
  position: 'absolute',
  left: '0',
  top: '0',
  willChange: 'transform',
  transitionProperty: 'opacity',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  '& > span': {
    display: 'inline-grid',
    transform: 'translate(-50%, calc(-100% - 10px))',
    px: '1.5',
    py: '0.5',
    rounded: 'control',
    bg: 'surface.0/85',
    borderWidth: '1px',
    borderColor: 'border',
    color: 'foreground',
    textStyle: 'xs',
    whiteSpace: 'nowrap',
    textAlign: 'center',
    boxShadow: 'floating',
  },
  '&[data-tone=accent] > span': { borderColor: 'domain.accent/70' },
  '&[data-tone=muted] > span': { color: 'muted.foreground', bg: 'surface.0/70' },
  '& b': { fontFamily: 'mono', fontWeight: 'medium', fontVariantNumeric: 'tabular-nums' },
})

/** HTML layer of anchored labels (decorative: the 2D view and the tables carry the values). */
function LabelLayer({
  labels,
  elements,
}: {
  labels: readonly SceneLabel[]
  elements: LabelElements
}) {
  return (
    <div className={labelLayer} aria-hidden="true">
      {labels.map(label => (
        <div
          key={label.id}
          className={labelChip}
          data-tone={label.tone ?? 'strong'}
          ref={node => {
            if (node) elements.current.set(label.id, node)
            else elements.current.delete(label.id)
          }}
          style={{ transform: 'translate3d(-999px, -999px, 0)' }}
        >
          <span>
            {label.text}
            {label.value ? <b>{label.value}</b> : null}
          </span>
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ canvas */

export function SceneCanvas({
  label,
  children,
  radius,
  resetKey = 0,
  labels = [],
  palette,
  tilt = [0.42, -0.55],
}: {
  label: string
  children: ReactNode
  /** Radius of the data's bounding sphere: the camera frames it whole on any aspect. */
  radius: number
  resetKey?: number
  labels?: readonly SceneLabel[]
  palette: ScenePalette
  tilt?: [number, number]
}) {
  const elements = useRef(new Map<string, HTMLElement>())
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Canvas
        frameloop="demand"
        dpr={[1, 1.5]}
        performance={{ min: 0.5 }}
        gl={{ antialias: true, powerPreference: 'low-power', alpha: true }}
        camera={{ fov: FOV, near: 0.1, far: 120, position: [0, 0, radius * 3] }}
        aria-label={`${label}. Glisser ou flèches pour tourner, plus et moins pour zoomer, 0 pour recadrer.`}
        role="img"
        tabIndex={0}
        // Vertical swipes scroll the page, horizontal drags rotate (never trap the page).
        style={{ touchAction: 'pan-y', outlineOffset: '-2px' }}
      >
        <hemisphereLight args={[palette.accent, palette.sky, palette.dark ? 0.55 : 0.9]} />
        <directionalLight position={[4, 6, 5]} intensity={palette.dark ? 1.25 : 1.6} />
        {/* Cool back light: separates bodies from the night sky. */}
        <directionalLight position={[-5, -2, -6]} intensity={0.7} color={palette.accent} />
        <Orbit radius={radius} resetKey={resetKey} tilt={tilt}>
          <Starfield color={palette.dark ? '#dfe5ff' : '#3d4a80'} dark={palette.dark} />
          {children}
          <LabelProjector labels={labels} elements={elements} />
        </Orbit>
      </Canvas>
      <LabelLayer labels={labels} elements={elements} />
    </div>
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
