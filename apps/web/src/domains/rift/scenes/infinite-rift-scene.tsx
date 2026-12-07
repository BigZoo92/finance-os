/**
 * Infinite Rift: the sections as rooms on a ring. Arrow keys rotate the ring,
 * Enter opens the room in front, click opens any room. Rendering on demand.
 */
import type { SceneCommonProps } from './scene-frame'
import { SceneCanvas, usePalette } from './scene-kit'

export type Room = { id: string; label: string; weight: number }

function Ring({
  rooms,
  accent,
  muted,
  active,
  onOpen,
}: {
  rooms: Room[]
  accent: string
  muted: string
  active: number
  onOpen: (id: string) => void
}) {
  return (
    <group>
      {rooms.map((room, index) => {
        const angle = (index / rooms.length) * Math.PI * 2
        const height = 0.5 + room.weight * 1.2
        const isActive = index === active
        return (
          <mesh
            key={room.id}
            position={[Math.sin(angle) * 2.4, height / 2 - 0.8, Math.cos(angle) * 2.4]}
            onClick={event => {
              event.stopPropagation()
              onOpen(room.id)
            }}
          >
            <boxGeometry args={[0.55, height, 0.55]} />
            <meshStandardMaterial
              color={isActive ? accent : muted}
              transparent
              opacity={isActive ? 0.95 : 0.55}
            />
          </mesh>
        )
      })}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.81, 0]}>
        <ringGeometry args={[2.0, 2.8, 64]} />
        <meshBasicMaterial color={muted} transparent opacity={0.15} />
      </mesh>
    </group>
  )
}

export default function InfiniteRiftScene({
  rooms,
  active,
  onOpen,
}: SceneCommonProps & { rooms: Room[]; active: number; onOpen: (id: string) => void }) {
  const { ref, palette } = usePalette()
  return (
    <div ref={ref} style={{ width: '100%', height: '100%' }}>
      <SceneCanvas
        label="Anneau des salles RIFT//OS, la hauteur d'une salle suit son volume de données"
        zoom={7}
      >
        <Ring
          rooms={rooms}
          accent={palette.accent}
          muted={palette.muted}
          active={active}
          onOpen={onOpen}
        />
      </SceneCanvas>
    </div>
  )
}
