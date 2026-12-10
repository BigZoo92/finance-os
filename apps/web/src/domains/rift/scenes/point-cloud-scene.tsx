/**
 * Instanced point cloud for the Champion galaxy (PCA of Champion DNA) and the Data Nebula
 * (games in a 3D metric space). One draw call for every body: per-instance colour from the
 * data, per-instance size from the data, and a per-instance `aEmphasis` attribute read by the
 * rim shader (hover and focus brighten, a filter fades the rest into the sky). Pinned points
 * and the hovered one carry labels anchored in 3D; click or Enter on a focused chip opens the
 * linked page. Source: https://r3f.docs.pmnd.rs/advanced/scaling-performance#instancing
 */
import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Color,
  InstancedBufferAttribute,
  type InstancedMesh,
  type Intersection,
  Matrix4,
  Object3D,
  Ray,
  type Raycaster,
  Sphere,
  Vector3,
} from 'three'
import type { SceneCommonProps } from './scene-frame'
import {
  rimMaterial,
  type SceneLabel,
  SceneCanvas,
  type ScenePalette,
  useDisposal,
  usePalette,
} from './scene-kit'

export type CloudTone = 'accent' | 'positive' | 'negative' | 'muted' | 'foreground'

export type CloudPoint = {
  id: string
  /** Short name shown on the anchored label. */
  name: string
  /** Full sentence for the hover label's value line. */
  detail?: string
  x: number
  y: number
  z: number
  size: number
  tone: CloudTone
  /** Filter group (legend toggles keep one group lit). */
  group?: string
  /** Always labelled (the bodies the question is about). */
  pinned?: boolean
}

const toneColor = (palette: ScenePalette, tone: CloudTone) =>
  tone === 'positive'
    ? palette.positive
    : tone === 'negative'
      ? palette.negative
      : tone === 'muted'
        ? palette.muted
        : tone === 'foreground'
          ? palette.foreground
          : palette.accent

/**
 * Analytic picking: one ray and sphere test per body instead of the default per-triangle test
 * on every instance (300 games times a few hundred triangles on each pointer move).
 */
const pickBodies = (points: readonly CloudPoint[]) => {
  const inverse = new Matrix4()
  const ray = new Ray()
  const sphere = new Sphere()
  const hit = new Vector3()
  return function raycast(this: InstancedMesh, raycaster: Raycaster, intersects: Intersection[]) {
    inverse.copy(this.matrixWorld).invert()
    ray.copy(raycaster.ray).applyMatrix4(inverse)
    points.forEach((point, index) => {
      sphere.center.set(point.x, point.y, point.z)
      // A touch-friendly hit area: never under 0.05 scene units, even for the smallest body.
      sphere.radius = Math.max(point.size * 1.3, 0.05)
      if (!ray.intersectSphere(sphere, hit)) return
      const world = hit.clone().applyMatrix4(this.matrixWorld)
      intersects.push({
        distance: world.distanceTo(raycaster.ray.origin),
        point: world,
        object: this,
        instanceId: index,
      })
    })
  }
}

function Bodies({
  points,
  palette,
  emphasis,
  onHover,
  onSelect,
}: {
  points: readonly CloudPoint[]
  palette: ScenePalette
  emphasis: Float32Array
  onHover: (index: number | null) => void
  onSelect: (point: CloudPoint) => void
}) {
  const mesh = useRef<InstancedMesh>(null)
  const { invalidate } = useThree()
  const material = useDisposal(
    useMemo(
      () =>
        rimMaterial({ color: '#ffffff', rim: palette.accent, emphasis: true, fade: palette.sky }),
      [palette.accent, palette.sky]
    )
  )
  const attribute = useRef<InstancedBufferAttribute | null>(null)
  useLayoutEffect(() => {
    const target = mesh.current
    if (!target) return
    const dummy = new Object3D()
    const color = new Color()
    points.forEach((point, index) => {
      dummy.position.set(point.x, point.y, point.z)
      dummy.scale.setScalar(point.size)
      dummy.updateMatrix()
      target.setMatrixAt(index, dummy.matrix)
      target.setColorAt(index, color.set(toneColor(palette, point.tone)))
    })
    attribute.current = new InstancedBufferAttribute(new Float32Array(points.length), 1)
    target.geometry.setAttribute('aEmphasis', attribute.current)
    target.instanceMatrix.needsUpdate = true
    if (target.instanceColor) target.instanceColor.needsUpdate = true
    target.computeBoundingSphere()
    target.raycast = pickBodies(points)
    invalidate()
  }, [points, palette, invalidate])
  useEffect(() => {
    const target = attribute.current
    if (!target || target.count !== emphasis.length) return
    target.array.set(emphasis)
    target.needsUpdate = true
    invalidate()
  }, [emphasis, invalidate])
  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, material, points.length]}
      onPointerMove={event => {
        event.stopPropagation()
        onHover(event.instanceId ?? null)
      }}
      onPointerOut={() => onHover(null)}
      onClick={event => {
        const point = event.instanceId === undefined ? undefined : points[event.instanceId]
        if (point) onSelect(point)
      }}
    >
      {/* Fewer facets when the bodies are many and small: the rim shader keeps them round. */}
      <sphereGeometry args={points.length > 150 ? [1, 12, 9] : [1, 20, 14]} />
    </instancedMesh>
  )
}

/** Three thin axes through the origin, from the negative end to an arrow tip on the positive end. */
function Axes({ color, extent }: { color: string; extent: number }) {
  const axes: { rotation: [number, number, number]; tip: [number, number, number] }[] = [
    { rotation: [0, 0, -Math.PI / 2], tip: [extent, 0, 0] },
    { rotation: [0, 0, 0], tip: [0, extent, 0] },
    { rotation: [Math.PI / 2, 0, 0], tip: [0, 0, extent] },
  ]
  return (
    <group>
      {axes.map(axis => (
        <group key={axis.tip.join(',')}>
          <mesh rotation={axis.rotation}>
            <cylinderGeometry args={[0.004, 0.004, extent * 2, 6]} />
            <meshBasicMaterial color={color} transparent opacity={0.45} depthWrite={false} />
          </mesh>
          <mesh position={axis.tip} rotation={axis.rotation}>
            <coneGeometry args={[0.025, 0.08, 10]} />
            <meshBasicMaterial color={color} transparent opacity={0.7} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

export default function PointCloudScene({
  points,
  label,
  axes,
  focusId = null,
  filter = null,
  onSelect,
  resetKey,
}: SceneCommonProps & {
  points: CloudPoint[]
  label: string
  /** Names of the positive ends of x, y and z. */
  axes?: readonly [string, string, string]
  focusId?: string | null
  filter?: string | null
  onSelect: (id: string) => void
}) {
  const { ref, palette } = usePalette()
  const [hovered, setHovered] = useState<number | null>(null)
  // Frame the bulk of the cloud (90th percentile distance), not the farthest outlier.
  const bulk = useMemo(() => {
    const distances = points
      .map(point => Math.hypot(point.x, point.y, point.z) + point.size)
      .sort((a, b) => a - b)
    return Math.min(1.6, Math.max(0.9, distances[Math.floor((distances.length - 1) * 0.9)] ?? 1))
  }, [points])
  const extent = Math.min(bulk, 1.25)
  // With named axes the frame keeps room for the label above the vertical arrow.
  const radius = axes ? Math.max(bulk, extent + 0.3) : bulk
  const focusIndex = focusId === null ? -1 : points.findIndex(point => point.id === focusId)
  const emphasis = useMemo(() => {
    const values = new Float32Array(points.length)
    points.forEach((point, index) => {
      if (filter !== null && point.group !== filter) values[index] = -1
      if (index === hovered || index === focusIndex) values[index] = 1
    })
    return values
  }, [points, filter, hovered, focusIndex])

  const labels = useMemo(() => {
    const list: SceneLabel[] = []
    points.forEach((point, index) => {
      const active = index === hovered || index === focusIndex
      if (!active && !point.pinned) return
      if (!active && filter !== null && point.group !== filter) return
      list.push({
        id: point.id,
        position: [point.x, point.y + point.size, point.z],
        text: point.name,
        ...(active && point.detail ? { value: point.detail } : {}),
        tone: active ? 'accent' : 'strong',
      })
    })
    if (axes) {
      const names = axes
      list.push(
        { id: 'axis-x', position: [extent + 0.12, 0, 0], text: names[0], tone: 'muted' },
        { id: 'axis-y', position: [0, extent + 0.12, 0], text: names[1], tone: 'muted' },
        { id: 'axis-z', position: [0, 0, extent + 0.12], text: names[2], tone: 'muted' }
      )
    }
    return list
  }, [points, hovered, focusIndex, filter, axes, extent])

  useEffect(() => {
    document.body.style.cursor = hovered === null ? '' : 'pointer'
    return () => {
      document.body.style.cursor = ''
    }
  }, [hovered])
  const hoveredPoint = hovered === null ? null : (points[hovered] ?? null)

  return (
    <div ref={ref} style={{ width: '100%', height: '100%', position: 'relative' }}>
      <SceneCanvas
        label={label}
        radius={radius}
        resetKey={resetKey}
        labels={labels}
        palette={palette}
      >
        <Axes color={palette.muted} extent={extent} />
        <Bodies
          points={points}
          palette={palette}
          emphasis={emphasis}
          onHover={setHovered}
          onSelect={point => onSelect(point.id)}
        />
      </SceneCanvas>
      <span
        role="status"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
        }}
      >
        {hoveredPoint
          ? `${hoveredPoint.name}${hoveredPoint.detail ? `, ${hoveredPoint.detail}` : ''}`
          : ''}
      </span>
    </div>
  )
}
