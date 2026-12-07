/**
 * Instanced point cloud used by the Champion galaxy (PCA of Champion DNA) and the
 * Data Nebula (games in a 3D metric space). One draw call for every point;
 * hover shows the label, Enter or click opens the linked page.
 * Source: https://r3f.docs.pmnd.rs/advanced/scaling-performance#instancing
 */
import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Color, type InstancedMesh, Object3D } from 'three'
import type { SceneCommonProps } from './scene-frame'
import { SceneCanvas, usePalette } from './scene-kit'

export type CloudPoint = {
  id: string
  label: string
  x: number
  y: number
  z: number
  size: number
  /** Index into the categorical palette, or 'positive' / 'negative' / 'accent'. */
  tone: number | 'positive' | 'negative' | 'accent' | 'muted'
  highlighted?: boolean
}

function Points({
  points,
  colors,
  onHover,
  onSelect,
}: {
  points: CloudPoint[]
  colors: string[]
  onHover: (point: CloudPoint | null) => void
  onSelect: (point: CloudPoint) => void
}) {
  const mesh = useRef<InstancedMesh>(null)
  const { invalidate } = useThree()
  const dummy = useMemo(() => new Object3D(), [])
  useLayoutEffect(() => {
    if (!mesh.current) return
    points.forEach((point, index) => {
      dummy.position.set(point.x, point.y, point.z)
      dummy.scale.setScalar(point.size * (point.highlighted ? 1.6 : 1))
      dummy.updateMatrix()
      mesh.current?.setMatrixAt(index, dummy.matrix)
      mesh.current?.setColorAt(index, new Color(colors[index] ?? '#999999'))
    })
    mesh.current.instanceMatrix.needsUpdate = true
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true
    invalidate()
  }, [points, colors, dummy, invalidate])
  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, points.length]}
      onPointerMove={event => {
        event.stopPropagation()
        onHover(event.instanceId === undefined ? null : (points[event.instanceId] ?? null))
      }}
      onPointerOut={() => onHover(null)}
      onClick={event => {
        if (event.instanceId !== undefined && points[event.instanceId])
          onSelect(points[event.instanceId] as CloudPoint)
      }}
    >
      <sphereGeometry args={[1, 16, 12]} />
      <meshStandardMaterial roughness={0.4} />
    </instancedMesh>
  )
}

function Axes({ color }: { color: string }) {
  // Thin cylinders instead of GL lines (consistent width on every GPU).
  const axes: { position: [number, number, number]; rotation: [number, number, number] }[] = [
    { position: [0.7, 0, 0], rotation: [0, 0, -Math.PI / 2] },
    { position: [0, 0.7, 0], rotation: [0, 0, 0] },
    { position: [0, 0, 0.7], rotation: [Math.PI / 2, 0, 0] },
  ]
  return (
    <group>
      {axes.map(axis => (
        <mesh key={axis.position.join(',')} position={axis.position} rotation={axis.rotation}>
          <cylinderGeometry args={[0.006, 0.006, 1.4, 6]} />
          <meshBasicMaterial color={color} transparent opacity={0.5} />
        </mesh>
      ))}
    </group>
  )
}

export default function PointCloudScene({
  points,
  label,
  onSelect,
}: SceneCommonProps & { points: CloudPoint[]; label: string; onSelect: (id: string) => void }) {
  const { ref, palette } = usePalette()
  const [hovered, setHovered] = useState<CloudPoint | null>(null)
  const colors = useMemo(
    () =>
      points.map(point =>
        point.tone === 'positive'
          ? palette.positive
          : point.tone === 'negative'
            ? palette.negative
            : point.tone === 'accent'
              ? palette.accent
              : point.tone === 'muted'
                ? palette.muted
                : (palette.categorical[point.tone % palette.categorical.length] ?? palette.accent)
      ),
    [points, palette]
  )
  useEffect(() => {
    document.body.style.cursor = hovered ? 'pointer' : ''
    return () => {
      document.body.style.cursor = ''
    }
  }, [hovered])
  return (
    <div ref={ref} style={{ width: '100%', height: '100%', position: 'relative' }}>
      <SceneCanvas label={label} zoom={3.6}>
        <Axes color={palette.muted} />
        <Points
          points={points}
          colors={colors}
          onHover={setHovered}
          onSelect={point => onSelect(point.id)}
        />
      </SceneCanvas>
      {hovered ? (
        <div
          role="status"
          style={{
            position: 'absolute',
            left: 12,
            bottom: 12,
            padding: '4px 8px',
            borderRadius: 6,
            background: palette.surface,
            color: palette.foreground,
            fontSize: 12,
            pointerEvents: 'none',
          }}
        >
          {hovered.label}
        </div>
      ) : null}
    </div>
  )
}
