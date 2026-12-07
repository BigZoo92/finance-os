/**
 * Player DNA sculpture. Four arms (combat, economy, macro, adaptation) whose
 * length is the dimension score; the translucent shell is the population median
 * (score 50), so an arm that pierces it is above the reference. Arm opacity is
 * the confidence. The wireframe ghost is the comparison window (evolution).
 */
import { useMemo } from 'react'
import { Quaternion, Vector3 } from 'three'
import type { SceneCommonProps } from './scene-frame'
import { SceneCanvas, usePalette } from './scene-kit'

export type SculptureDimension = {
  id: string
  label: string
  score: number | null
  confidence: 'low' | 'medium' | 'high'
}

const DIRECTIONS: Record<string, [number, number, number]> = {
  combat: [1, 0.35, 0],
  economy: [0, 0.35, 1],
  macro: [-1, 0.35, 0],
  adaptation: [0, 0.35, -1],
}
const OPACITY = { low: 0.35, medium: 0.65, high: 0.95 } as const

const lengthOf = (score: number | null) => (score === null ? 0.4 : 0.4 + (score / 100) * 1.8)

function Arm({
  direction,
  length,
  color,
  opacity,
  wire,
}: {
  direction: [number, number, number]
  length: number
  color: string
  opacity: number
  wire?: boolean
}) {
  const { position, quaternion } = useMemo(() => {
    const unit = new Vector3(...direction).normalize()
    return {
      position: unit.clone().multiplyScalar(length / 2),
      quaternion: new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), unit),
    }
  }, [direction, length])
  return (
    <mesh position={position} quaternion={quaternion}>
      <cylinderGeometry args={[wire ? 0.18 : 0.06, wire ? 0.18 : 0.22, length, wire ? 8 : 24]} />
      <meshStandardMaterial
        color={color}
        transparent
        opacity={opacity}
        wireframe={wire ?? false}
        roughness={0.35}
        metalness={0.15}
      />
    </mesh>
  )
}

export default function DnaSculptureScene({
  dimensions,
  ghost,
}: SceneCommonProps & { dimensions: SculptureDimension[]; ghost: SculptureDimension[] | null }) {
  const { ref, palette } = usePalette()
  const median = lengthOf(50)
  return (
    <div ref={ref} style={{ width: '100%', height: '100%' }}>
      <SceneCanvas
        label="Sculpture ADN : quatre bras, longueur égale au score, coque égale à la médiane de la population"
        zoom={5.2}
      >
        <mesh>
          <sphereGeometry args={[median, 48, 32]} />
          <meshStandardMaterial
            color={palette.muted}
            transparent
            opacity={0.08}
            depthWrite={false}
          />
        </mesh>
        <mesh>
          <sphereGeometry args={[0.16, 24, 16]} />
          <meshStandardMaterial color={palette.foreground} />
        </mesh>
        {dimensions.map(dimension => (
          <Arm
            key={dimension.id}
            direction={DIRECTIONS[dimension.id] ?? [0, 1, 0]}
            length={lengthOf(dimension.score)}
            color={palette.accent}
            opacity={OPACITY[dimension.confidence]}
          />
        ))}
        {ghost?.map(dimension => (
          <Arm
            key={`ghost-${dimension.id}`}
            direction={DIRECTIONS[dimension.id] ?? [0, 1, 0]}
            length={lengthOf(dimension.score)}
            color={palette.muted}
            opacity={0.5}
            wire
          />
        ))}
      </SceneCanvas>
    </div>
  )
}
