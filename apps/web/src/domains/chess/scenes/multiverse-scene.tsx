/**
 * C-12 Multiverse: the critical position as a board on the table and, floating
 * above it, one board per precomputed engine continuation (Stockfish deep pass,
 * never a live engine). A brass column beside each board is its expected score
 * for the side to move. In practice mode the floating boards stay face down
 * until the viewer commits to a move.
 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import { Color, type Group, type InstancedMesh, Object3D, Vector3 } from 'three'
import { SCENE } from '../palette'
import { ChessCanvas, type SceneLabel, useMaterial } from './kit'
import { lacquer } from './materials'
import { boardTokens, type BranchView } from './models'
import type { SceneCommonProps } from './stage'

function BoardMesh({ fen, flipped }: { fen: string; flipped: boolean }) {
  const squares = useRef<InstancedMesh>(null)
  const pieces = useRef<InstancedMesh>(null)
  const squareMat = useMaterial(() => lacquer(0.55))
  const pieceMat = useMaterial(() => lacquer(0.3))
  const tokens = useMemo(() => boardTokens(fen, flipped), [fen, flipped])
  useLayoutEffect(() => {
    const dummy = new Object3D()
    const color = new Color()
    const sq = squares.current
    if (sq) {
      tokens.squares.forEach((square, index) => {
        dummy.position.set(square.x, 0, square.z)
        dummy.scale.set(1, 1, 1)
        dummy.updateMatrix()
        sq.setMatrixAt(index, dummy.matrix)
        sq.setColorAt(index, color.set(square.dark ? '#8a7350' : '#e6dcc6'))
      })
      sq.instanceMatrix.needsUpdate = true
      if (sq.instanceColor) sq.instanceColor.needsUpdate = true
    }
    const pc = pieces.current
    if (pc) {
      tokens.pieces.forEach((piece, index) => {
        dummy.position.set(piece.x, 0.06 + piece.height / 2, piece.z)
        dummy.scale.set(1, piece.height, 1)
        dummy.updateMatrix()
        pc.setMatrixAt(index, dummy.matrix)
        pc.setColorAt(index, color.set(piece.white ? SCENE.ivory : SCENE.obsidian))
      })
      pc.count = tokens.pieces.length
      pc.instanceMatrix.needsUpdate = true
      if (pc.instanceColor) pc.instanceColor.needsUpdate = true
    }
  }, [tokens])
  return (
    <group>
      <instancedMesh ref={squares} args={[undefined, squareMat, 64]}>
        <boxGeometry args={[1, 0.12, 1]} />
      </instancedMesh>
      <instancedMesh ref={pieces} args={[undefined, pieceMat, 32]}>
        <cylinderGeometry args={[0.24, 0.33, 1, 24]} />
      </instancedMesh>
    </group>
  )
}

function FloatingBoard({
  branch,
  revealed,
  selected,
  flipped,
  onSelect,
}: {
  branch: BranchView
  revealed: boolean
  selected: boolean
  flipped: boolean
  onSelect: (rank: number) => void
}) {
  const group = useRef<Group>(null)
  // Each floating board faces the table centre so it reads from the default view.
  useLayoutEffect(() => {
    group.current?.lookAt(new Vector3(0, branch.position[1] - 1.2, 2.6))
  }, [branch.position])
  const scale = 0.34
  return (
    <group
      ref={group}
      position={branch.position}
      onClick={event => {
        event.stopPropagation()
        onSelect(branch.rank)
      }}
    >
      <group rotation={[Math.PI / 2.4, 0, 0]} scale={scale}>
        {revealed && branch.fenAfter ? (
          <BoardMesh fen={branch.fenAfter} flipped={flipped} />
        ) : (
          <mesh>
            <boxGeometry args={[8, 0.18, 8]} />
            <meshStandardMaterial color={SCENE.basalt} metalness={0.4} roughness={0.35} />
          </mesh>
        )}
        <mesh position={[0, -0.12, 0]}>
          <boxGeometry args={[8.5, 0.08, 8.5]} />
          <meshStandardMaterial
            color={selected ? SCENE.brass : SCENE.graphite}
            metalness={selected ? 1 : 0.5}
            roughness={0.25}
          />
        </mesh>
      </group>
      {revealed ? (
        <mesh position={[1.75, -1.4 + branch.expectedScore * 1.4, 0]}>
          <boxGeometry args={[0.12, branch.expectedScore * 2.8 + 0.02, 0.12]} />
          <meshStandardMaterial
            color={branch.isPlayed ? SCENE.ivory : SCENE.brass}
            metalness={0.9}
            roughness={0.25}
          />
        </mesh>
      ) : null}
    </group>
  )
}

export default function MultiverseScene({
  rootFen,
  flipped,
  branches,
  revealed,
  selectedRank,
  onSelect,
  reducedMotion,
}: SceneCommonProps & {
  rootFen: string
  flipped: boolean
  branches: readonly BranchView[]
  revealed: boolean
  selectedRank: number | null
  onSelect: (rank: number) => void
}) {
  // Each floating board is named in place: its move and expected score once revealed,
  // a neutral mark while practice mode hides the engine's answer.
  const labels = useMemo<SceneLabel[]>(
    () => [
      { id: 'root', position: [0, 0.35, 2.6], text: 'Position critique', tone: 'muted' },
      ...branches.map((branch): SceneLabel => ({
        id: `branch-${branch.rank}`,
        position: [branch.position[0], branch.position[1] - 1.55, branch.position[2]] as const,
        text: revealed
          ? `${branch.isPlayed ? 'Joué ' : ''}${branch.firstSan}  ${Math.round(branch.expectedScore * 100)} %`
          : 'Coup caché',
        tone: revealed && branch.rank === selectedRank ? 'strong' : 'normal',
      })),
    ],
    [branches, revealed, selectedRank]
  )
  return (
    <ChessCanvas
      label="Multivers : la position critique sur la table, une planche flottante par continuation moteur, chacune nommée par son coup et son espérance. La liste donne les coups et les écarts."
      reducedMotion={reducedMotion}
      camera={{ distance: 13.5, theta: 0, phi: 1.02, target: [0, 1.2, 0] }}
      minDistance={5}
      maxDistance={24}
      labels={labels}
    >
      <group scale={0.42} position={[0, 0, 0.6]}>
        <BoardMesh fen={rootFen} flipped={flipped} />
        <mesh position={[0, -0.12, 0]}>
          <boxGeometry args={[8.6, 0.1, 8.6]} />
          <meshStandardMaterial color={SCENE.obsidian} metalness={0.35} roughness={0.35} />
        </mesh>
      </group>
      {branches.map(branch => (
        <FloatingBoard
          key={`${rootFen}-${branch.rank}`}
          branch={branch}
          revealed={revealed}
          selected={revealed && branch.rank === selectedRank}
          flipped={flipped}
          onSelect={onSelect}
        />
      ))}
    </ChessCanvas>
  )
}
