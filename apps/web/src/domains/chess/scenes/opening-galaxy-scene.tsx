/**
 * C-09 Opening Universe galaxy. One instanced mesh draws every position (one draw
 * call); moves and transpositions are two line-segment buffers. Picking uses the
 * instance id. Selecting a position eases the orbit to it (instant under reduced
 * motion); the DOM panel lists its games.
 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import { BufferGeometry, Color, Float32BufferAttribute, type InstancedMesh, Object3D } from 'three'
import { SCENE } from '../palette'
import { ChessCanvas, useDisposeOnUnmount } from './kit'
import type { GalaxyEdge, GalaxyNode } from './models'
import type { SceneCommonProps } from './stage'

const segments = (edges: readonly GalaxyEdge[]) => {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      edges.flatMap(e => [...e.from, ...e.to]),
      3
    )
  )
  return geometry
}

function Stars({
  nodes,
  onSelect,
}: {
  nodes: readonly GalaxyNode[]
  onSelect: (key: string) => void
}) {
  const mesh = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    const target = mesh.current
    if (!target) return
    const dummy = new Object3D()
    const color = new Color()
    nodes.forEach((node, index) => {
      dummy.position.set(...node.position)
      dummy.scale.setScalar(node.size)
      dummy.updateMatrix()
      target.setMatrixAt(index, dummy.matrix)
      target.setColorAt(index, color.set(node.color))
    })
    target.instanceMatrix.needsUpdate = true
    if (target.instanceColor) target.instanceColor.needsUpdate = true
    target.computeBoundingSphere()
  }, [nodes])
  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, nodes.length]}
      onClick={event => {
        event.stopPropagation()
        const node = event.instanceId === undefined ? undefined : nodes[event.instanceId]
        if (node) onSelect(node.key)
      }}
    >
      <sphereGeometry args={[1, 18, 12]} />
      <meshStandardMaterial metalness={0.55} roughness={0.32} />
    </instancedMesh>
  )
}

function Marker({ node, strong }: { node: GalaxyNode; strong: boolean }) {
  return (
    <mesh position={node.position}>
      <sphereGeometry args={[node.size * (strong ? 1.9 : 1.55), 20, 14]} />
      <meshBasicMaterial color={SCENE.brass} wireframe transparent opacity={strong ? 0.9 : 0.45} />
    </mesh>
  )
}

export default function OpeningGalaxyScene({
  nodes,
  edges,
  selectedKey,
  highlighted,
  onSelect,
  reducedMotion,
}: SceneCommonProps & {
  nodes: readonly GalaxyNode[]
  edges: readonly GalaxyEdge[]
  selectedKey: string | null
  highlighted: readonly string[]
  onSelect: (key: string) => void
}) {
  const moves = useMemo(() => segments(edges.filter(e => !e.transposition)), [edges])
  const transpositions = useMemo(() => segments(edges.filter(e => e.transposition)), [edges])
  useDisposeOnUnmount(moves)
  useDisposeOnUnmount(transpositions)
  const selected = nodes.find(n => n.key === selectedKey) ?? null
  const marks = useMemo(
    () => nodes.filter(n => highlighted.includes(n.key) && n.key !== selectedKey),
    [nodes, highlighted, selectedKey]
  )
  const focus = useMemo(
    () =>
      selected
        ? { target: selected.position, distance: 3.4 }
        : { target: [0, 0, 0] as [number, number, number], distance: 13 },
    [selected]
  )
  return (
    <ChessCanvas
      label="Galaxie des ouvertures : chaque sphère est une position, chaque bras une famille. Taille selon la fréquence, couleur selon le score. Le tableau et la recherche donnent les valeurs."
      reducedMotion={reducedMotion}
      camera={{ distance: 13, theta: 0.4, phi: 0.9 }}
      focus={focus}
      minDistance={1.5}
      maxDistance={26}
    >
      <lineSegments geometry={moves}>
        <lineBasicMaterial color={SCENE.bone} transparent opacity={0.16} />
      </lineSegments>
      <lineSegments geometry={transpositions}>
        <lineBasicMaterial color={SCENE.brass} transparent opacity={0.85} />
      </lineSegments>
      {/* The instance count is fixed at creation: a new filter result gets a new mesh. */}
      <Stars key={nodes.length} nodes={nodes} onSelect={onSelect} />
      {marks.map(node => (
        <Marker key={node.key} node={node} strong={false} />
      ))}
      {selected ? <Marker node={selected} strong /> : null}
    </ChessCanvas>
  )
}
