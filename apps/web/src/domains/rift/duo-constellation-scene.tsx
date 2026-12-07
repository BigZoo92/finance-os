/**
 * L-22 Duo Constellation (lazy chunk): two player stars, champion satellites and
 * one luminous link per champion pair. Rendered on demand through the RIFT//OS
 * scene kit; links are tubes of a straight curve, disposed with the scene.
 */
import { useEffect, useMemo } from 'react'
import { LineCurve3, TubeGeometry, Vector3 } from 'three'
import type { DuoLink, DuoSatellite } from './duo-model'
import { DUO_STAR_X } from './duo-model'
import type { SceneCommonProps } from './scenes/scene-frame'
import { SceneCanvas, usePalette } from './scenes/scene-kit'

function PairLink({
  link,
  color,
  selected,
  onSelect,
}: {
  link: DuoLink
  color: string
  selected: boolean
  onSelect: (id: string) => void
}) {
  const geometry = useMemo(
    () =>
      new TubeGeometry(
        new LineCurve3(new Vector3(...link.from), new Vector3(...link.to)),
        1,
        selected ? link.width * 1.8 : link.width,
        6,
        false
      ),
    [link, selected]
  )
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh
      geometry={geometry}
      onClick={event => {
        event.stopPropagation()
        onSelect(link.id)
      }}
    >
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={0.25 + link.winRate * 0.9}
        transparent
        opacity={selected ? 1 : 0.35 + link.winRate * 0.5}
      />
    </mesh>
  )
}

export default function DuoConstellationScene({
  satellites,
  links,
  bridgeGames,
  selectedId,
  onSelect,
}: SceneCommonProps & {
  satellites: readonly DuoSatellite[]
  links: readonly DuoLink[]
  bridgeGames: number
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { ref, palette } = usePalette()
  const bridge = useMemo(
    () =>
      new TubeGeometry(
        new LineCurve3(new Vector3(-DUO_STAR_X, 0, 0), new Vector3(DUO_STAR_X, 0, 0)),
        1,
        0.02 + Math.min(0.08, bridgeGames / 600),
        8,
        false
      ),
    [bridgeGames]
  )
  useEffect(() => () => bridge.dispose(), [bridge])
  return (
    <div ref={ref} style={{ width: '100%', height: '100%' }}>
      <SceneCanvas
        label="Constellation duo : deux étoiles, une par joueur, satellites par champion, liens par paire. Le tableau donne les valeurs."
        zoom={8}
      >
        <mesh geometry={bridge}>
          <meshStandardMaterial color={palette.muted} transparent opacity={0.45} />
        </mesh>
        {[-DUO_STAR_X, DUO_STAR_X].map(x => (
          <mesh key={x} position={[x, 0, 0]}>
            <sphereGeometry args={[0.32, 32, 24]} />
            <meshStandardMaterial
              color={palette.accent}
              emissive={palette.accent}
              emissiveIntensity={0.6}
            />
          </mesh>
        ))}
        {satellites.map(sat => (
          <mesh key={`${sat.side}-${sat.championId}`} position={sat.position}>
            <sphereGeometry args={[sat.size, 20, 14]} />
            <meshStandardMaterial
              color={
                sat.side === 'own'
                  ? palette.foreground
                  : (palette.categorical[1] ?? palette.foreground)
              }
            />
          </mesh>
        ))}
        {links.map(link => (
          <PairLink
            key={link.id}
            link={link}
            color={palette.accent}
            selected={link.id === selectedId}
            onSelect={onSelect}
          />
        ))}
      </SceneCanvas>
    </div>
  )
}
