/**
 * Player DNA sculpture. Question: on which dimensions am I above the median?
 * Four arms on one plane (combat, economy, macro, adaptation): the length is the dimension
 * score, the fresnel shell and the bright ring are the population median (50), so a tip that
 * pierces the shell is above the reference and wears the accent. Faint rings mark 25 and 75.
 * A pale arm is a low-confidence score. The hollow ring on an arm is the compared window.
 */
import { useMemo } from 'react'
import { Quaternion, Vector3 } from 'three'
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

export type SculptureDimension = {
  id: string
  label: string
  score: number | null
  confidence: 'low' | 'medium' | 'high'
}

const ANGLE: Record<string, number> = { combat: 0, economy: 1, macro: 2, adaptation: 3 }
const OPACITY = { low: 0.4, medium: 0.75, high: 1 } as const
const UP = new Vector3(0, 1, 0)

export const armLength = (score: number) => 0.3 + (score / 100) * 1.9
const MEDIAN = armLength(50)

const directionOf = (id: string, index: number): Vector3 => {
  const angle = ((ANGLE[id] ?? index) / 4) * Math.PI * 2
  return new Vector3(Math.cos(angle), 0, Math.sin(angle))
}

function Arm({
  direction,
  length,
  color,
  rim,
  opacity,
  fade,
}: {
  direction: Vector3
  length: number
  color: string
  rim: string
  opacity: number
  fade: string
}) {
  const material = useDisposal(
    useMemo(
      () => rimMaterial({ color, rim, opacity, roughness: 0.3, metalness: 0.15, fade }),
      [color, rim, opacity, fade]
    )
  )
  const { position, quaternion } = useMemo(
    () => ({
      position: direction.clone().multiplyScalar(length / 2),
      quaternion: new Quaternion().setFromUnitVectors(UP, direction),
    }),
    [direction, length]
  )
  return (
    <mesh position={position} quaternion={quaternion} material={material}>
      <cylinderGeometry args={[0.035, 0.11, length, 28, 1]} />
    </mesh>
  )
}

function Ring({
  radius,
  color,
  opacity,
  width = 0.006,
}: {
  radius: number
  color: string
  opacity: number
  width?: number
}) {
  return (
    <mesh rotation={[Math.PI / 2, 0, 0]}>
      <torusGeometry args={[radius, width, 6, 128]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  )
}

export default function DnaSculptureScene({
  dimensions,
  ghost,
  resetKey,
}: SceneCommonProps & {
  dimensions: SculptureDimension[]
  ghost: SculptureDimension[] | null
}) {
  const { ref, palette } = usePalette()
  const additive = palette.dark
  const shell = useDisposal(
    useMemo(
      () => shellMaterial(palette.foreground, palette.dark ? 0.5 : 0.8, additive),
      [palette.foreground, palette.dark, additive]
    )
  )
  const halo = useDisposal(
    useMemo(
      () => haloMaterial(palette.accent, palette.dark ? 0.9 : 0.55, additive),
      [palette.accent, palette.dark, additive]
    )
  )
  const core = useDisposal(
    useMemo(
      () => rimMaterial({ color: palette.foreground, rim: palette.accent, roughness: 0.25 }),
      [palette.foreground, palette.accent]
    )
  )

  const arms = dimensions.map((dimension, index) => {
    const direction = directionOf(dimension.id, index)
    const length = dimension.score === null ? 0.3 : armLength(dimension.score)
    const above = dimension.score !== null && dimension.score >= 50
    return { dimension, direction, length, above }
  })
  const labels: SceneLabel[] = [
    ...arms.map(arm => ({
      id: arm.dimension.id,
      position: arm.direction
        .clone()
        .multiplyScalar(arm.length + 0.18)
        .toArray(),
      text: arm.dimension.label,
      value: arm.dimension.score === null ? 'n/d' : String(arm.dimension.score),
      tone: arm.above ? ('accent' as const) : ('muted' as const),
    })),
    {
      id: 'median',
      // On the ring between two arms, where no arm label can sit.
      position: [Math.cos(Math.PI / 4) * MEDIAN, 0, Math.sin(Math.PI / 4) * MEDIAN] as [
        number,
        number,
        number,
      ],
      text: 'Médiane 50',
      tone: 'muted' as const,
    },
  ]

  return (
    <div ref={ref} style={{ width: '100%', height: '100%' }}>
      <SceneCanvas
        label="Sculpture ADN : un bras par dimension, longueur égale au score, coque égale à la médiane de la population"
        radius={1.95}
        resetKey={resetKey}
        labels={labels}
        palette={palette}
        tilt={[0.62, -0.5]}
      >
        <mesh material={shell}>
          <sphereGeometry args={[MEDIAN, 64, 40]} />
        </mesh>
        <Ring radius={MEDIAN} color={palette.foreground} opacity={0.75} width={0.009} />
        <Ring radius={armLength(25)} color={palette.muted} opacity={0.35} />
        <Ring radius={armLength(75)} color={palette.muted} opacity={0.35} />
        <mesh material={core}>
          <sphereGeometry args={[0.15, 32, 20]} />
        </mesh>
        {arms.map(arm => {
          const tip = arm.direction.clone().multiplyScalar(arm.length)
          const color = arm.above ? palette.accent : palette.muted
          return (
            <group key={arm.dimension.id}>
              <Arm
                direction={arm.direction}
                length={arm.length}
                color={color}
                rim={palette.accent}
                opacity={OPACITY[arm.dimension.confidence]}
                fade={palette.sky}
              />
              <mesh position={tip}>
                <sphereGeometry args={[0.1, 24, 16]} />
                <meshStandardMaterial
                  color={color}
                  emissive={color}
                  emissiveIntensity={arm.above ? 0.55 : 0.1}
                  roughness={0.3}
                />
              </mesh>
              {arm.above ? (
                <mesh position={tip} material={halo}>
                  <sphereGeometry args={[0.26, 24, 16]} />
                </mesh>
              ) : null}
            </group>
          )
        })}
        {ghost?.map((dimension, index) => {
          if (dimension.score === null) return null
          const direction = directionOf(dimension.id, index)
          return (
            <mesh
              key={`ghost-${dimension.id}`}
              position={direction.clone().multiplyScalar(armLength(dimension.score))}
              quaternion={new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), direction)}
            >
              <torusGeometry args={[0.13, 0.012, 8, 40]} />
              <meshBasicMaterial color={palette.foreground} transparent opacity={0.85} />
            </mesh>
          )
        })}
      </SceneCanvas>
    </div>
  )
}
