/**
 * Infinite Rift: the sections as planets on one orbit around the observatory. Every planet has
 * the same size (no fake measure): only the selected one is lit, haloed and raised. Arrow keys
 * rotate the scene, the page buttons choose the room, click opens any room. Rendering on demand.
 */
import { useMemo } from 'react'
import type { SceneCommonProps } from './scene-frame'
import {
  haloMaterial,
  rimMaterial,
  type SceneLabel,
  SceneCanvas,
  shellMaterial,
  useDisposal,
  usePalette,
} from './scene-kit'

export type Room = { id: string; label: string }

const ORBIT = 2.5

export default function InfiniteRiftScene({
  rooms,
  active,
  onOpen,
  resetKey,
}: SceneCommonProps & { rooms: Room[]; active: number; onOpen: (id: string) => void }) {
  const { ref, palette } = usePalette()
  const lit = useDisposal(
    useMemo(
      () =>
        rimMaterial({
          color: palette.accent,
          rim: palette.foreground,
          rimStrength: 1.2,
          roughness: 0.25,
        }),
      [palette.accent, palette.foreground]
    )
  )
  const idle = useDisposal(
    useMemo(
      () => rimMaterial({ color: palette.muted, rim: palette.accent, rimStrength: 0.7 }),
      [palette.muted, palette.accent]
    )
  )
  const halo = useDisposal(
    useMemo(
      () => haloMaterial(palette.accent, palette.dark ? 0.9 : 0.55, palette.dark),
      [palette.accent, palette.dark]
    )
  )
  const core = useDisposal(
    useMemo(
      () => shellMaterial(palette.accent, palette.dark ? 0.9 : 1.2, palette.dark),
      [palette.accent, palette.dark]
    )
  )
  const placed = useMemo(
    () =>
      rooms.map((room, index) => {
        const angle = (index / rooms.length) * Math.PI * 2
        return { room, x: Math.sin(angle) * ORBIT, z: Math.cos(angle) * ORBIT }
      }),
    [rooms]
  )
  const labels: SceneLabel[] = placed.map(({ room, x, z }, index) => ({
    id: room.id,
    position: [x, index === active ? 0.62 : 0.32, z],
    text: room.label,
    tone: index === active ? 'accent' : 'muted',
  }))
  return (
    <div ref={ref} style={{ width: '100%', height: '100%' }}>
      <SceneCanvas
        label="Anneau des salles RIFT//OS : une planète par section, la salle choisie est éclairée"
        radius={ORBIT + 0.6}
        resetKey={resetKey}
        labels={labels}
        palette={palette}
        tilt={[0.5, 0]}
      >
        <mesh material={core}>
          <sphereGeometry args={[0.7, 48, 32]} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[ORBIT, 0.008, 6, 160]} />
          <meshBasicMaterial color={palette.muted} transparent opacity={0.5} depthWrite={false} />
        </mesh>
        {placed.map(({ room, x, z }, index) => {
          const isActive = index === active
          return (
            <group key={room.id} position={[x, isActive ? 0.25 : 0, z]}>
              <mesh
                material={isActive ? lit : idle}
                onClick={event => {
                  event.stopPropagation()
                  onOpen(room.id)
                }}
              >
                <sphereGeometry args={[0.2, 32, 20]} />
              </mesh>
              {isActive ? (
                <mesh material={halo}>
                  <sphereGeometry args={[0.46, 24, 16]} />
                </mesh>
              ) : null}
            </group>
          )
        })}
      </SceneCanvas>
    </div>
  )
}
