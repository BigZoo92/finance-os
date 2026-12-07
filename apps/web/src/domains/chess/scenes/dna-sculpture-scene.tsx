/**
 * C-07 Chess DNA sculpture: a nonagonal obsidian plinth carrying nine ivory
 * sectors around a polished brass core. Mapping (also in the visible legend):
 * angle = dimension, radius = value (0 to 100), height = evidence (log of n),
 * brass ring = 50, brass wire = comparison window, missing = low open notch.
 * Selecting a sector (pointer here, buttons in the legend) opens its metric.
 */
import { useMemo, useState } from 'react'
import { CylinderGeometry, EdgesGeometry } from 'three'
import { SCENE } from '../palette'
import { ChessCanvas, useDisposeOnUnmount } from './kit'
import { DNA_CORE, type DnaFacet, dnaRadius } from './models'
import type { SceneCommonProps } from './stage'

function GhostSector({ facet }: { facet: DnaFacet }) {
  const radius = facet.ghostRadius ?? 0
  const edges = useMemo(() => {
    const solid = new CylinderGeometry(
      radius,
      radius,
      facet.height,
      12,
      1,
      false,
      facet.start,
      facet.length
    )
    const lines = new EdgesGeometry(solid, 20)
    solid.dispose()
    return lines
  }, [radius, facet.height, facet.start, facet.length])
  useDisposeOnUnmount(edges)
  return (
    <lineSegments geometry={edges} position={[0, facet.height / 2 + 0.004, 0]}>
      <lineBasicMaterial color={SCENE.brassPale} transparent opacity={0.7} />
    </lineSegments>
  )
}

function Sector({
  facet,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  facet: DnaFacet
  selected: boolean
  hovered: boolean
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
}) {
  const missing = facet.radius === null
  const radius = facet.radius ?? DNA_CORE * 1.9
  const height = missing ? 0.06 : facet.height
  return (
    <mesh
      position={[0, height / 2, 0]}
      onClick={event => {
        event.stopPropagation()
        onSelect(facet.id)
      }}
      onPointerOver={event => {
        event.stopPropagation()
        onHover(facet.id)
      }}
      onPointerOut={() => onHover(null)}
    >
      <cylinderGeometry args={[radius, radius, height, 32, 1, false, facet.start, facet.length]} />
      {missing ? (
        <meshStandardMaterial color={SCENE.metal} wireframe transparent opacity={0.45} />
      ) : (
        <meshStandardMaterial
          color={selected ? SCENE.brass : SCENE.ivory}
          metalness={selected ? 0.95 : 0.05}
          roughness={selected ? 0.22 : 0.42}
          emissive={hovered && !selected ? SCENE.brassDeep : '#000000'}
          emissiveIntensity={0.35}
        />
      )}
    </mesh>
  )
}

export default function DnaSculptureScene({
  facets,
  selectedId,
  onSelect,
  showGhost,
  reducedMotion,
}: SceneCommonProps & {
  facets: readonly DnaFacet[]
  selectedId: string | null
  onSelect: (id: string) => void
  showGhost: boolean
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const ring50 = dnaRadius(50) ?? 1
  const ring100 = dnaRadius(100) ?? 2
  return (
    <ChessCanvas
      label="Sculpture ADN : neuf secteurs, rayon égal à la valeur, hauteur égale à l’échantillon, fil de laiton égal à la période comparée. Le tableau donne les valeurs."
      reducedMotion={reducedMotion}
      camera={{ distance: 8.4, theta: 0.65, phi: 0.95, target: [0, 0.45, 0] }}
      minDistance={4}
      maxDistance={16}
    >
      <mesh position={[0, -0.14, 0]}>
        <cylinderGeometry args={[ring100 + 0.35, ring100 + 0.45, 0.28, 9]} />
        <meshStandardMaterial color={SCENE.obsidian} metalness={0.35} roughness={0.38} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}>
        <torusGeometry args={[ring50, 0.014, 8, 160]} />
        <meshStandardMaterial color={SCENE.brass} metalness={1} roughness={0.25} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
        <torusGeometry args={[ring100, 0.006, 6, 160]} />
        <meshStandardMaterial color={SCENE.graphite} metalness={0.6} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.95, 0]}>
        <cylinderGeometry args={[DNA_CORE * 0.42, DNA_CORE * 0.5, 1.9, 48]} />
        <meshStandardMaterial color={SCENE.brass} metalness={1} roughness={0.2} />
      </mesh>
      {facets.map(facet => (
        <Sector
          key={facet.id}
          facet={facet}
          selected={facet.id === selectedId}
          hovered={facet.id === hovered}
          onSelect={onSelect}
          onHover={setHovered}
        />
      ))}
      {showGhost
        ? facets
            .filter(f => f.ghostRadius !== null)
            .map(facet => <GhostSector key={`ghost-${facet.id}`} facet={facet} />)
        : null}
    </ChessCanvas>
  )
}
