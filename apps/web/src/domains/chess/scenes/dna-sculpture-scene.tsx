/**
 * C-07 Chess DNA sculpture. Question: what is my playing profile, and where am I
 * strong or weak? A nonagonal obsidian plinth carries nine ivory sectors around a
 * polished brass core. Mapping (also in the legend): angle = dimension, radius =
 * value (0 to 100), height = evidence (log of n), brass ring = 50, brass wire =
 * comparison window, missing = low open notch. Every sector is named in place; the
 * selected one turns to brass. Selecting a sector (pointer here, buttons in the
 * panel) opens its metric.
 */
import { useMemo, useState } from 'react'
import { CylinderGeometry, EdgesGeometry } from 'three'
import { SCENE } from '../palette'
import { ChessCanvas, type SceneLabel, useDisposeOnUnmount, useMaterial } from './kit'
import { brass, ivory, obsidian } from './materials'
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

const mid = (facet: DnaFacet) => facet.start + facet.length / 2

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
  const ivoryMat = useMaterial(ivory)
  const hoverMat = useMaterial(() => {
    const m = ivory()
    m.emissive.set(SCENE.brassDeep)
    m.emissiveIntensity = 0.4
    return m
  })
  const brassMat = useMaterial(brass)
  const stone = useMaterial(obsidian)
  const ring50 = dnaRadius(50) ?? 1
  const ring100 = dnaRadius(100) ?? 2
  const labels = useMemo<SceneLabel[]>(
    () =>
      facets.map(facet => {
        const a = mid(facet)
        const r = Math.max(facet.radius ?? DNA_CORE * 1.9, ring50) + 0.32
        const value = facet.value === null ? 'n.d.' : String(Math.round(facet.value))
        return {
          id: facet.id,
          position: [
            Math.sin(a) * r,
            (facet.radius === null ? 0.06 : facet.height) + 0.12,
            Math.cos(a) * r,
          ],
          text: `${facet.label} ${value}`,
          tone: facet.id === selectedId ? 'strong' : facet.id === hovered ? 'normal' : 'muted',
        }
      }),
    [facets, selectedId, hovered, ring50]
  )
  return (
    <ChessCanvas
      label="Sculpture ADN : neuf secteurs nommés, rayon égal à la valeur, hauteur égale au nombre de parties, fil de laiton égal à la période comparée. Le panneau donne les valeurs."
      reducedMotion={reducedMotion}
      camera={{ distance: 9.4, theta: 0.65, phi: 0.92, target: [0, 0.45, 0] }}
      minDistance={4}
      maxDistance={16}
      labels={labels}
    >
      <mesh position={[0, -0.14, 0]} material={stone}>
        <cylinderGeometry args={[ring100 + 0.35, ring100 + 0.45, 0.28, 9]} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.012, 0]} material={brassMat}>
        <torusGeometry args={[ring50, 0.016, 10, 180]} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
        <torusGeometry args={[ring100, 0.006, 6, 160]} />
        <meshStandardMaterial color={SCENE.graphite} metalness={0.6} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.95, 0]} material={brassMat}>
        <cylinderGeometry args={[DNA_CORE * 0.42, DNA_CORE * 0.5, 1.9, 48]} />
      </mesh>
      {facets.map(facet => {
        const missing = facet.radius === null
        const radius = facet.radius ?? DNA_CORE * 1.9
        const height = missing ? 0.06 : facet.height
        const geometry = (
          <cylinderGeometry
            args={[radius, radius, height, 40, 1, false, facet.start, facet.length]}
          />
        )
        const events = {
          onClick: (event: { stopPropagation: () => void }) => {
            event.stopPropagation()
            onSelect(facet.id)
          },
          onPointerOver: (event: { stopPropagation: () => void }) => {
            event.stopPropagation()
            setHovered(facet.id)
          },
          onPointerOut: () => setHovered(null),
        }
        return missing ? (
          <mesh key={facet.id} position={[0, height / 2, 0]} {...events}>
            {geometry}
            <meshStandardMaterial color={SCENE.metal} wireframe transparent opacity={0.45} />
          </mesh>
        ) : (
          <mesh
            key={facet.id}
            position={[0, height / 2, 0]}
            material={
              facet.id === selectedId ? brassMat : facet.id === hovered ? hoverMat : ivoryMat
            }
            {...events}
          >
            {geometry}
          </mesh>
        )
      })}
      {showGhost
        ? facets
            .filter(f => f.ghostRadius !== null)
            .map(facet => <GhostSector key={`ghost-${facet.id}`} facet={facet} />)
        : null}
    </ChessCanvas>
  )
}
