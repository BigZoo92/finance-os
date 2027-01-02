import { css, cx } from '@finance-os/styled-system/css'
import type { GameMark } from '../content/games'
import type { Champion } from '../kit'
import { INK } from '../palette'
import { ReadAloud } from './parts'
import { live } from './styles'

/** The last games, each drawn with the champion's own gesture: struck, sewn or dripping. */

const BOX = { width: 300, height: 64, middle: 32 } as const
/** Few games keep the spacing of twelve. */
const MIN_SLOTS = 12
const SECOND = 'var(--tone-second)'

const wrapper = css({ position: 'relative' })
const drawing = css({ display: 'block', w: 'full' })
const hitAreas = css({ position: 'absolute', inset: '0', display: 'flex' })

interface PlacedGame extends GameMark {
  readonly x: number
  readonly y: number
}

const place = (games: readonly GameMark[]): readonly PlacedGame[] => {
  const slot = BOX.width / Math.max(games.length, MIN_SLOTS)
  return games.map((game, index) => {
    const reach = 6 + Math.min(20, game.takedowns * 1.3)
    return {
      ...game,
      x: (index + 0.5) * slot,
      y: game.win ? BOX.middle - reach : BOX.middle + reach,
    }
  })
}

function Strike({ x, y, win }: PlacedGame) {
  return (
    <path
      d={`M${x - 2.4} ${BOX.middle}L${x + 2.4} ${y}`}
      stroke={win ? SECOND : INK}
      strokeWidth="4"
    />
  )
}

function Stitch({ x, y, win }: PlacedGame) {
  return (
    <path
      d={`M${x - 3} ${y - 3}l6 6m0 -6l-6 6`}
      stroke={win ? SECOND : INK}
      strokeWidth="2.2"
      fill="none"
    />
  )
}

function Drop({ x, y, win, kills }: PlacedGame) {
  const color = win ? SECOND : INK
  return (
    <>
      <circle cx={x} cy={y} r={1.8 + Math.min(4, kills * 0.32)} fill={color} />
      <path d={`M${x} ${BOX.middle}L${x} ${y}`} stroke={color} strokeWidth="1.4" />
    </>
  )
}

const MARKS = { jax: Strike, gwen: Stitch, qiyana: Drop, twitch: Drop } as const

export function GameStrip({
  champion,
  games,
}: {
  readonly champion: Champion
  readonly games: readonly GameMark[]
}) {
  const placed = place(games)
  const Mark = MARKS[champion.key]
  const slots = Math.max(games.length, MIN_SLOTS)
  return (
    <div className={wrapper}>
      <svg aria-hidden="true" viewBox={`0 0 ${BOX.width} ${BOX.height}`} className={drawing}>
        <path d={`M0 ${BOX.middle}H${BOX.width}`} stroke="#0b0a0c44" strokeWidth="1" />
        {champion.key === 'gwen' ? (
          <path
            d={`M${placed.map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`}
            fill="none"
            stroke={SECOND}
            strokeWidth="1.2"
            strokeDasharray="5 3"
          />
        ) : null}
        {placed.map(game => (
          <Mark key={game.id} {...game} />
        ))}
      </svg>
      <ol className={cx(hitAreas, live)}>
        {games.map(({ id, label }) => (
          <li key={id} data-tip={label} style={{ width: `${100 / slots}%` }}>
            <ReadAloud>{label}</ReadAloud>
          </li>
        ))}
      </ol>
    </div>
  )
}
