/**
 * C-11 Tilt Landscape: one column per game on a session grid. Columns rise above
 * the sea level of expected performance or sink below it; colour is decision
 * quality; ember slabs are fault lines (a big accuracy drop inside a session).
 * A single instanced mesh draws the terrain; picking uses the instance id.
 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import { BoxGeometry, Color, EdgesGeometry, type InstancedMesh, Object3D } from 'three'
import { SCENE } from '../palette'
import { ChessCanvas, useDisposeOnUnmount } from './kit'
import { LANDSCAPE_CELL, type LandscapeColumn } from './models'
import type { SceneCommonProps } from './stage'

const FOOT = LANDSCAPE_CELL * 0.84
const MIN_HEIGHT = 0.035

const columnHeight = (column: LandscapeColumn) => Math.max(MIN_HEIGHT, Math.abs(column.elevation))
const columnY = (column: LandscapeColumn) =>
  column.elevation >= 0 ? columnHeight(column) / 2 : -columnHeight(column) / 2

function Terrain({
  columns,
  onSelect,
}: {
  columns: readonly LandscapeColumn[]
  onSelect: (gameId: string) => void
}) {
  const mesh = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    const target = mesh.current
    if (!target) return
    const dummy = new Object3D()
    const color = new Color()
    columns.forEach((column, index) => {
      dummy.position.set(column.x, columnY(column), column.z)
      dummy.scale.set(FOOT, columnHeight(column), FOOT)
      dummy.updateMatrix()
      target.setMatrixAt(index, dummy.matrix)
      target.setColorAt(index, color.set(column.known ? column.color : SCENE.graphite))
    })
    target.instanceMatrix.needsUpdate = true
    if (target.instanceColor) target.instanceColor.needsUpdate = true
    target.computeBoundingSphere()
  }, [columns])
  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, columns.length]}
      onClick={event => {
        event.stopPropagation()
        const column = event.instanceId === undefined ? undefined : columns[event.instanceId]
        if (column) onSelect(column.gameId)
      }}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial metalness={0.35} roughness={0.45} />
    </instancedMesh>
  )
}

function Selection({ column }: { column: LandscapeColumn }) {
  const edges = useMemo(() => {
    const box = new BoxGeometry(FOOT * 1.12, columnHeight(column) + 0.06, FOOT * 1.12)
    const lines = new EdgesGeometry(box)
    box.dispose()
    return lines
  }, [column])
  useDisposeOnUnmount(edges)
  return (
    <lineSegments geometry={edges} position={[column.x, columnY(column), column.z]}>
      <lineBasicMaterial color={SCENE.brass} />
    </lineSegments>
  )
}

export default function TiltLandscapeScene({
  columns,
  faults,
  size,
  selectedGameId,
  onSelect,
  reducedMotion,
}: SceneCommonProps & {
  columns: readonly LandscapeColumn[]
  faults: readonly { gameId: string; x: number; z: number; drop: number }[]
  size: { x: number; z: number }
  selectedGameId: string | null
  onSelect: (gameId: string) => void
}) {
  const selected = columns.find(c => c.gameId === selectedGameId) ?? null
  const top = (gameId: string) => {
    const column = columns.find(c => c.gameId === gameId)
    return column ? Math.max(0, column.elevation) + 0.05 : 0.05
  }
  return (
    <ChessCanvas
      label="Paysage du tilt : une colonne par partie, sessions de gauche à droite. Hauteur selon la performance ajustée au classement, teinte selon la précision, failles en cuivre. Le tableau donne les valeurs."
      reducedMotion={reducedMotion}
      camera={{ distance: Math.max(9, size.x * 0.95), theta: 0.25, phi: 0.95 }}
      minDistance={3}
      maxDistance={30}
    >
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[size.x + 0.4, size.z + 0.4]} />
        <meshStandardMaterial
          color={SCENE.graphite}
          transparent
          opacity={0.35}
          depthWrite={false}
        />
      </mesh>
      <Terrain key={columns.length} columns={columns} onSelect={onSelect} />
      {faults.map(fault => (
        <mesh key={fault.gameId} position={[fault.x, top(fault.gameId), fault.z]}>
          <boxGeometry args={[FOOT * 1.15, 0.03, 0.035]} />
          <meshStandardMaterial
            color={SCENE.ember}
            emissive={SCENE.ember}
            emissiveIntensity={0.4}
          />
        </mesh>
      ))}
      {selected ? <Selection column={selected} /> : null}
    </ChessCanvas>
  )
}
