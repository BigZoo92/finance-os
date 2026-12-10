/**
 * C-09 Opening Universe galaxy. Question: which opening lines earn or cost me points?
 * Level of detail keeps thousands of positions legible: the most played positions are
 * lit instanced nodes (one draw call, per-instance colour and `aHighlight` attribute,
 * fresnel rim), every other position is dust (one point each, one draw call), and only
 * lit nodes carry move edges. Family names are anchored labels; hover names a node;
 * a selection eases the orbit to it (instant under reduced motion).
 */
import { useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  type InstancedMesh,
  Object3D,
} from 'three'
import { SCENE } from '../palette'
import { ChessCanvas, type SceneLabel, useDisposeOnUnmount, useMaterial } from './kit'
import { instancedNodes } from './materials'
import type { GalaxyCluster, GalaxyEdge, GalaxyNode } from './models'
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
  selectedKey,
  highlighted,
  onSelect,
  onHover,
}: {
  nodes: readonly GalaxyNode[]
  selectedKey: string | null
  highlighted: ReadonlySet<string>
  onSelect: (key: string) => void
  onHover: (key: string | null) => void
}) {
  const mesh = useRef<InstancedMesh>(null)
  const material = useMaterial(instancedNodes)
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
    target.geometry.setAttribute(
      'aHighlight',
      new InstancedBufferAttribute(new Float32Array(nodes.length), 1)
    )
    target.instanceMatrix.needsUpdate = true
    if (target.instanceColor) target.instanceColor.needsUpdate = true
    target.computeBoundingSphere()
  }, [nodes])
  // Only the attribute changes on search or selection: no matrix rebuild, one frame.
  const invalidate = useThree(state => state.invalidate)
  useLayoutEffect(() => {
    const attribute = mesh.current?.geometry.getAttribute('aHighlight')
    if (!(attribute instanceof InstancedBufferAttribute)) return
    nodes.forEach((node, index) => {
      attribute.setX(index, node.key === selectedKey ? 2 : highlighted.has(node.key) ? 1 : 0)
    })
    attribute.needsUpdate = true
    invalidate()
  }, [nodes, selectedKey, highlighted, invalidate])
  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, material, nodes.length]}
      onClick={event => {
        event.stopPropagation()
        const node = event.instanceId === undefined ? undefined : nodes[event.instanceId]
        if (node) onSelect(node.key)
      }}
      onPointerMove={event => {
        event.stopPropagation()
        const node = event.instanceId === undefined ? undefined : nodes[event.instanceId]
        onHover(node?.key ?? null)
      }}
      onPointerOut={() => onHover(null)}
    >
      <sphereGeometry args={[1, 20, 14]} />
    </instancedMesh>
  )
}

function Dust({ nodes }: { nodes: readonly GalaxyNode[] }) {
  const geometry = useMemo(() => {
    const g = new BufferGeometry()
    const color = new Color()
    g.setAttribute(
      'position',
      new Float32BufferAttribute(
        nodes.flatMap(n => n.position),
        3
      )
    )
    g.setAttribute(
      'color',
      new Float32BufferAttribute(
        nodes.flatMap(n => color.set(n.color).toArray()),
        3
      )
    )
    return g
  }, [nodes])
  useDisposeOnUnmount(geometry)
  if (nodes.length === 0) return null
  return (
    <points geometry={geometry} raycast={() => null}>
      <pointsMaterial
        size={0.05}
        vertexColors
        transparent
        opacity={0.55}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  )
}

export default function OpeningGalaxyScene({
  nodes,
  dust,
  edges,
  clusters,
  selectedKey,
  highlighted,
  onSelect,
  reducedMotion,
}: SceneCommonProps & {
  nodes: readonly GalaxyNode[]
  dust: readonly GalaxyNode[]
  edges: readonly GalaxyEdge[]
  clusters: readonly GalaxyCluster[]
  selectedKey: string | null
  highlighted: readonly string[]
  onSelect: (key: string) => void
}) {
  const moves = useMemo(() => segments(edges.filter(e => !e.transposition)), [edges])
  const transpositions = useMemo(() => segments(edges.filter(e => e.transposition)), [edges])
  useDisposeOnUnmount(moves)
  useDisposeOnUnmount(transpositions)
  const [hovered, setHovered] = useState<string | null>(null)
  const lit = useMemo(() => new Set(highlighted), [highlighted])
  const selected = nodes.find(n => n.key === selectedKey) ?? null
  const focus = useMemo(
    () =>
      selected
        ? { target: selected.position, distance: 3.6 }
        : { target: [0, 0, 0] as [number, number, number], distance: 16 },
    [selected]
  )
  const labels = useMemo(() => {
    const list: SceneLabel[] = clusters.slice(0, 8).map(cluster => ({
      id: `family-${cluster.family}`,
      position: cluster.position,
      text: cluster.family,
      tone: 'muted',
    }))
    const hover = hovered === null ? null : nodes.find(n => n.key === hovered)
    for (const node of [selected, hover === selected ? null : hover]) {
      if (!node) continue
      const score =
        node.playerScore === null ? 'score n.d.' : `${Math.round(node.playerScore * 100)} %`
      list.push({
        id: `node-${node.key}`,
        position: [node.position[0], node.position[1] + node.size * 2.2, node.position[2]],
        text: `${node.line.split(' ').slice(-2).join(' ') || 'Départ'}  ${node.games} p.  ${score}`,
        tone: 'strong',
      })
    }
    return list
  }, [clusters, hovered, nodes, selected])
  return (
    <ChessCanvas
      label="Galaxie des ouvertures : chaque sphère est une position jouée, chaque bras une famille. Taille selon le nombre de parties, couleur selon le score. La recherche et le panneau donnent les valeurs."
      reducedMotion={reducedMotion}
      camera={{ distance: 16, theta: 0.4, phi: 0.95 }}
      focus={focus}
      minDistance={1.5}
      maxDistance={28}
      labels={labels}
    >
      <lineSegments geometry={moves}>
        <lineBasicMaterial color={SCENE.bone} transparent opacity={0.14} />
      </lineSegments>
      <lineSegments geometry={transpositions}>
        <lineBasicMaterial color={SCENE.brass} transparent opacity={0.85} />
      </lineSegments>
      <Dust nodes={dust} />
      {/* The instance count is fixed at creation: a new filter result gets a new mesh. */}
      <Stars
        key={nodes.length}
        nodes={nodes}
        selectedKey={selectedKey}
        highlighted={lit}
        onSelect={onSelect}
        onHover={key => setHovered(current => (current === key ? current : key))}
      />
    </ChessCanvas>
  )
}
