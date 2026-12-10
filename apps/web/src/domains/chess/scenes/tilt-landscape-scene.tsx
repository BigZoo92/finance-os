/**
 * C-11 Tilt Landscape. Question: where in my sessions does my play sink below what my
 * rating predicts? One continuous relief over the terrain field (time left to right,
 * rank in the session front to back): height = mean performance against expectation
 * (the brass sea level is "as expected"), albedo = mean accuracy on a bronze to pale
 * brass ramp, contour lines every 0.1, ember pins = accuracy collapses. At 1,221 games
 * the field merges consecutive sessions into at most 72 columns; one draw call for the
 * relief, one for the pins. Hover names a cell; a click opens it in the panel.
 */
import type { ThreeEvent } from '@react-three/fiber'
import { useMemo, useState } from 'react'
import {
  BoxGeometry,
  BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  type InstancedMesh,
  Object3D,
} from 'three'
import { SCENE } from '../palette'
import { ChessCanvas, type SceneLabel, useDisposeOnUnmount, useMaterial } from './kit'
import { obsidian, terrainMaterial } from './materials'
import { cellCaption, type TerrainCell } from './models'
import type { SceneCommonProps } from './stage'

export const TERRAIN_RELIEF = 1.1
const WIDTH = 8
const DEPTH_STEP = 0.62

type Field = { cols: number; rows: number; cells: readonly TerrainCell[] }

const layout = (field: Field) => {
  const cellW = Math.min(0.5, WIDTH / field.cols)
  const width = cellW * field.cols
  const depth = DEPTH_STEP * field.rows
  const at = (col: number, row: number) =>
    [(col + 0.5) * cellW - width / 2, (row + 0.5) * DEPTH_STEP - depth / 2] as const
  return { cellW, width, depth, at }
}

/** Single games can score plus or minus 1: the relief is clamped so one outlier never towers. */
const clampLevel = (value: number) => Math.max(-0.7, Math.min(0.7, value))
const heightOf = (cell: TerrainCell | undefined) =>
  cell?.performance == null ? -0.03 : clampLevel(cell.performance) * TERRAIN_RELIEF

/**
 * Surface height of a cell: its own mean, or for an empty cell the mean of its measured
 * neighbours, so the relief stays continuous. Empty cells keep the graphite colour.
 */
const surfaceHeight = (field: Field, col: number, row: number) => {
  const own = field.cells[row * field.cols + col]
  if (own?.performance != null) return heightOf(own)
  const around: number[] = []
  for (let dr = -1; dr <= 1; dr += 1)
    for (let dc = -1; dc <= 1; dc += 1) {
      const r = row + dr
      const c = col + dc
      if (r < 0 || c < 0 || r >= field.rows || c >= field.cols) continue
      const cell = field.cells[r * field.cols + c]
      if (cell?.performance != null) around.push(heightOf(cell))
    }
  return around.length === 0 ? -0.03 : around.reduce((s, v) => s + v, 0) / around.length
}

/** Relief geometry: one vertex per cell centre plus a skirt, so edges close on the plinth. */
const reliefGeometry = (field: Field) => {
  const { cellW, at } = layout(field)
  const cols = Math.max(2, field.cols)
  const positions: number[] = []
  const accuracy: number[] = []
  const level: number[] = []
  for (let row = 0; row < field.rows; row += 1) {
    for (let c = 0; c < cols; c += 1) {
      const col = Math.min(c, field.cols - 1)
      const cell = field.cells[row * field.cols + col]
      const [x, z] =
        field.cols === 1 ? [c === 0 ? -cellW / 2 : cellW / 2, at(0, row)[1]] : at(c, row)
      positions.push(x, surfaceHeight(field, col, row), z)
      accuracy.push(cell?.quality ?? -1)
      level.push(cell?.performance ?? 0)
    }
  }
  const index: number[] = []
  for (let row = 0; row < field.rows - 1; row += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      const a = row * cols + c
      const b = a + 1
      const d = a + cols
      const e = d + 1
      index.push(a, d, b, b, d, e)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aAccuracy', new Float32BufferAttribute(accuracy, 1))
  geometry.setAttribute('aLevel', new Float32BufferAttribute(level, 1))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

function Pins({ field }: { field: Field }) {
  const faulted = useMemo(() => field.cells.filter(cell => cell.faults > 0), [field])
  const { at } = layout(field)
  const material = useMaterial(() => {
    const m = obsidian()
    m.color.set(SCENE.ember)
    m.emissive.set(SCENE.ember)
    m.emissiveIntensity = 0.35
    return m
  })
  const ref = (mesh: InstancedMesh | null) => {
    if (!mesh) return
    const dummy = new Object3D()
    faulted.forEach((cell, index) => {
      const [x, z] = at(cell.col, cell.row)
      const lift = Math.max(0, heightOf(cell))
      dummy.position.set(x, lift + 0.16, z)
      dummy.scale.set(1, 1 + Math.min(3, cell.faults - 1) * 0.35, 1)
      dummy.updateMatrix()
      mesh.setMatrixAt(index, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }
  if (faulted.length === 0) return null
  return (
    <instancedMesh key={faulted.length} ref={ref} args={[undefined, material, faulted.length]}>
      <cylinderGeometry args={[0.035, 0.035, 0.3, 10]} />
    </instancedMesh>
  )
}

function CellOutline({ field, cell }: { field: Field; cell: TerrainCell }) {
  const { cellW, at } = layout(field)
  const h = Math.abs(heightOf(cell)) + 0.08
  const edges = useMemo(() => {
    const box = new BoxGeometry(cellW * 0.96, h, DEPTH_STEP * 0.96)
    const lines = new EdgesGeometry(box)
    box.dispose()
    return lines
  }, [cellW, h])
  useDisposeOnUnmount(edges)
  const [x, z] = at(cell.col, cell.row)
  const y = heightOf(cell) >= 0 ? h / 2 - 0.04 : -h / 2 + 0.04
  return (
    <lineSegments geometry={edges} position={[x, y, z]}>
      <lineBasicMaterial color={SCENE.brass} />
    </lineSegments>
  )
}

export default function TiltLandscapeScene({
  field,
  rowLabels,
  edgeDates,
  selected,
  onSelect,
  reducedMotion,
}: SceneCommonProps & {
  field: Field
  rowLabels: readonly string[]
  edgeDates: { from: string | null; to: string | null }
  selected: TerrainCell | null
  onSelect: (cell: TerrainCell) => void
}) {
  const geometry = useMemo(() => reliefGeometry(field), [field])
  useDisposeOnUnmount(geometry)
  const material = useMaterial(terrainMaterial)
  const rim = useMemo(() => {
    const box = new BoxGeometry(layout(field).width + 0.3, 0, layout(field).depth + 0.3)
    const lines = new EdgesGeometry(box)
    box.dispose()
    return lines
  }, [field])
  useDisposeOnUnmount(rim)
  const plinth = useMaterial(obsidian)
  const [hovered, setHovered] = useState<number | null>(null)
  const { width, depth, at, cellW } = layout(field)
  const pick = (event: ThreeEvent<PointerEvent | MouseEvent>) => {
    const col = Math.max(
      0,
      Math.min(field.cols - 1, Math.floor((event.point.x + width / 2) / cellW))
    )
    const row = Math.max(
      0,
      Math.min(field.rows - 1, Math.floor((event.point.z + depth / 2) / DEPTH_STEP))
    )
    return row * field.cols + col
  }
  const hoveredCell = hovered === null ? null : (field.cells[hovered] ?? null)
  const labels = useMemo(() => {
    const list: SceneLabel[] = [
      {
        id: 'start',
        position: [-width / 2, 0.05, depth / 2 + 0.35],
        text: edgeDates.from ?? 'Début',
        tone: 'muted',
      },
      {
        id: 'end',
        position: [width / 2, 0.05, depth / 2 + 0.35],
        text: edgeDates.to ?? 'Fin',
        tone: 'muted',
      },
      ...[0, field.rows - 1].map(row => ({
        id: `row-${row}`,
        position: [-width / 2 - 0.45, 0.02, at(0, row)[1]] as const,
        text: rowLabels[row] ?? '',
        tone: 'muted' as const,
      })),
    ]
    const focus = hoveredCell ?? selected
    if (focus && focus.n > 0) {
      const [x, z] = at(focus.col, focus.row)
      list.push({
        id: 'focus',
        position: [x, Math.max(0, heightOf(focus)) + 0.3, z],
        text: cellCaption(focus),
        tone: 'strong',
      })
    }
    return list
  }, [width, depth, at, edgeDates, rowLabels, field.rows, hoveredCell, selected])

  return (
    <ChessCanvas
      label="Paysage du tilt : relief des sessions dans le temps, hauteur selon la performance par rapport au classement, teinte selon la précision. Le panneau donne les valeurs."
      reducedMotion={reducedMotion}
      camera={{ distance: Math.max(10, width * 1.25), theta: 0.18, phi: 1.02 }}
      minDistance={3}
      maxDistance={30}
      labels={labels}
    >
      <mesh
        geometry={geometry}
        material={material}
        onPointerMove={event => {
          event.stopPropagation()
          const index = pick(event)
          if (index !== hovered) setHovered(index)
        }}
        onPointerOut={() => setHovered(null)}
        onClick={event => {
          event.stopPropagation()
          const cell = field.cells[pick(event)]
          if (cell && cell.n > 0) onSelect(cell)
        }}
      />
      {/* Sea level: what the rating predicts. Translucent so the troughs stay visible. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
        <planeGeometry args={[width + 0.3, depth + 0.3]} />
        <meshPhysicalMaterial
          color={SCENE.basalt}
          transparent
          opacity={0.42}
          roughness={0.15}
          metalness={0.2}
          depthWrite={false}
        />
      </mesh>
      <lineSegments geometry={rim} position={[0, 0.002, 0]}>
        <lineBasicMaterial color={SCENE.brass} transparent opacity={0.7} />
      </lineSegments>
      <mesh position={[0, -TERRAIN_RELIEF * 0.62, 0]} material={plinth}>
        <boxGeometry args={[width + 0.6, 0.14, depth + 0.6]} />
      </mesh>
      <Pins field={field} />
      {selected ? <CellOutline field={field} cell={selected} /> : null}
    </ChessCanvas>
  )
}
