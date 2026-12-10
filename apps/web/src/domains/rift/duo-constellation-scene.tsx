/**
 * L-22 Duo Constellation (lazy chunk). Question: with which champion pairs do we win together?
 * Two player stars (rim-lit, with an atmospheric halo), one satellite per champion played
 * together (size = games), one link per champion pair (width = games). Only a pair with at
 * least 10 games is lit by its win rate; a smaller pair stays a pale thread, so a 3-game
 * 100 % never shines. Links are tubes of a straight curve, disposed with the scene.
 */
import { championName } from '@finance-os/rift/static'
import { useEffect, useMemo } from 'react'
import { LineCurve3, TubeGeometry, Vector3 } from 'three'
import { enoughSample } from './components/primitives'
import type { DuoLink, DuoSatellite } from './duo-model'
import { DUO_STAR_X } from './duo-model'
import { fmtPct } from './format'
import type { SceneCommonProps } from './scenes/scene-frame'
import {
  haloMaterial,
  rimMaterial,
  type SceneLabel,
  SceneCanvas,
  type ScenePalette,
  useDisposal,
  usePalette,
} from './scenes/scene-kit'

function PairLink({
  link,
  palette,
  selected,
  onSelect,
}: {
  link: DuoLink
  palette: ScenePalette
  selected: boolean
  onSelect: (id: string) => void
}) {
  const lit = enoughSample(link.games)
  const geometry = useMemo(
    () =>
      new TubeGeometry(
        new LineCurve3(new Vector3(...link.from), new Vector3(...link.to)),
        1,
        selected ? link.width * 1.8 : link.width,
        8,
        false
      ),
    [link, selected]
  )
  useEffect(() => () => geometry.dispose(), [geometry])
  const color = lit ? palette.accent : palette.muted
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
        emissiveIntensity={lit ? 0.2 + link.winRate * 1.1 : 0.05}
        transparent
        opacity={selected ? 1 : lit ? 0.45 + link.winRate * 0.45 : 0.28}
        depthWrite={false}
      />
    </mesh>
  )
}

export default function DuoConstellationScene({
  satellites,
  links,
  bridgeGames,
  partnerLabel,
  selectedId,
  onSelect,
  resetKey,
}: SceneCommonProps & {
  satellites: readonly DuoSatellite[]
  links: readonly DuoLink[]
  bridgeGames: number
  partnerLabel: string
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { ref, palette } = usePalette()
  const bridge = useMemo(
    () =>
      new TubeGeometry(
        new LineCurve3(new Vector3(-DUO_STAR_X, 0, 0), new Vector3(DUO_STAR_X, 0, 0)),
        1,
        0.02 + Math.min(0.06, bridgeGames / 800),
        8,
        false
      ),
    [bridgeGames]
  )
  useEffect(() => () => bridge.dispose(), [bridge])
  const star = useDisposal(
    useMemo(
      () =>
        rimMaterial({
          color: palette.accent,
          rim: palette.foreground,
          roughness: 0.25,
          rimStrength: 1.2,
        }),
      [palette.accent, palette.foreground]
    )
  )
  const halo = useDisposal(
    useMemo(
      () => haloMaterial(palette.accent, palette.dark ? 0.85 : 0.5, palette.dark),
      [palette.accent, palette.dark]
    )
  )
  const ownMoon = useDisposal(
    useMemo(
      () => rimMaterial({ color: palette.foreground, rim: palette.accent }),
      [palette.foreground, palette.accent]
    )
  )
  const partnerMoon = useDisposal(
    useMemo(
      () => rimMaterial({ color: palette.muted, rim: palette.accent }),
      [palette.muted, palette.accent]
    )
  )
  const selected = links.find(link => link.id === selectedId) ?? null
  const labels: SceneLabel[] = [
    { id: 'own', position: [-DUO_STAR_X, 0.5, 0], text: 'Vous', tone: 'accent' },
    { id: 'partner', position: [DUO_STAR_X, 0.5, 0], text: partnerLabel, tone: 'accent' },
    ...satellites.map(sat => ({
      id: `${sat.side}-${sat.championId}`,
      position: [sat.position[0], sat.position[1] + sat.size, sat.position[2]] as [
        number,
        number,
        number,
      ],
      text: championName(sat.championId),
      tone: 'muted' as const,
    })),
    ...(selected
      ? [
          {
            id: 'selected',
            position: [
              (selected.from[0] + selected.to[0]) / 2,
              (selected.from[1] + selected.to[1]) / 2,
              (selected.from[2] + selected.to[2]) / 2,
            ] as [number, number, number],
            text: `${selected.games} parties`,
            value: enoughSample(selected.games)
              ? fmtPct(selected.winRate)
              : 'échantillon insuffisant',
            tone: 'accent' as const,
          },
        ]
      : []),
  ]
  return (
    <div ref={ref} style={{ width: '100%', height: '100%' }}>
      <SceneCanvas
        label="Constellation duo : deux étoiles, une par joueur, satellites par champion, liens par paire. Le tableau donne les valeurs."
        radius={DUO_STAR_X + 1.7}
        resetKey={resetKey}
        labels={labels}
        palette={palette}
        tilt={[0.35, 0]}
      >
        <mesh geometry={bridge}>
          <meshStandardMaterial
            color={palette.muted}
            transparent
            opacity={0.4}
            depthWrite={false}
          />
        </mesh>
        {[-DUO_STAR_X, DUO_STAR_X].map(x => (
          <group key={x} position={[x, 0, 0]}>
            <mesh material={star}>
              <sphereGeometry args={[0.3, 32, 20]} />
            </mesh>
            <mesh material={halo}>
              <sphereGeometry args={[0.62, 24, 16]} />
            </mesh>
          </group>
        ))}
        {satellites.map(sat => (
          <mesh
            key={`${sat.side}-${sat.championId}`}
            position={sat.position}
            material={sat.side === 'own' ? ownMoon : partnerMoon}
          >
            <sphereGeometry args={[sat.size, 16, 12]} />
          </mesh>
        ))}
        {links.map(link => (
          <PairLink
            key={link.id}
            link={link}
            palette={palette}
            selected={link.id === selectedId}
            onSelect={onSelect}
          />
        ))}
      </SceneCanvas>
    </div>
  )
}
