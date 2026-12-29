import { css, cx } from '@finance-os/styled-system/css'
import { useStoryStore } from '@/domains/shared/story/store'
import type { GameMark } from '../content/games'
import type { Champion } from '../kit'
import type { RiftStoryStore } from '../story-state'
import { ReadAloud } from './parts'
import { poster } from './styles'

/** Each name is set the way the champion fights: struck, cut in slices, or turning on a ring. */

const area = css({
  gridColumn: '1',
  gridRow: '2',
  position: 'relative',
  minH: '0',
  '[data-mode=static] &': { minH: '16rem' },
})
const name = css({
  position: 'absolute',
  left: '0',
  bottom: '0',
  lineHeight: '0.74',
  letterSpacing: '-0.035em',
  whiteSpace: 'nowrap',
  textTransform: 'uppercase',
  transformOrigin: '0 100%',
  color: 'var(--tone)',
  '&[data-champion=jax]': { fontSize: 'min(80svh, 28vw)' },
  '&[data-champion=twitch], &[data-champion=qiyana]': { fontSize: '14vw' },
  '@media (max-aspect-ratio: 4/5)': {
    bottom: '14px',
    '&[data-champion=jax]': { fontSize: '31vw' },
    '&[data-champion=twitch], &[data-champion=qiyana]': { fontSize: '15.5vw' },
  },
})
/** The ring says the name: the title is only read aloud, or printed without WebGL. */
const ringHeading = css({ '[data-mode=staged] &': { srOnly: true } })
const slices = css({
  position: 'absolute',
  left: '0',
  top: '38%',
  w: 'full',
  h: '1em',
  mt: '-8vw',
  fontSize: '20vw',
  lineHeight: '0.74',
  letterSpacing: '-0.035em',
  color: '#fff',
  '@media (max-aspect-ratio: 4/5)': { top: 'auto', mt: '0', bottom: '-0.12em' },
  '& > span': { position: 'absolute', left: '0', top: '0', whiteSpace: 'nowrap' },
  '& > span:nth-child(1)': {
    clipPath: 'polygon(-5% -20%, 105% -20%, 105% 22%, -5% 40%)',
  },
  '& > span:nth-child(2)': { clipPath: 'polygon(-5% 40%, 105% 22%, 105% 62%, -5% 76%)' },
  '& > span:nth-child(3)': { clipPath: 'polygon(-5% 76%, 105% 62%, 105% 130%, -5% 130%)' },
})
const overlay = css({
  position: 'absolute',
  inset: '0',
  w: 'full',
  h: 'full',
  overflow: 'visible',
  '[data-mode=static] &': { display: 'none' },
})

function PosterName({ champion }: { readonly champion: Champion }) {
  return (
    <div className={area}>
      <h2 className={cx(poster, name)} data-hook="name" data-champion={champion.key}>
        {champion.name}
      </h2>
    </div>
  )
}

function SlicedName({ champion }: { readonly champion: Champion }) {
  return (
    <>
      <div className={area}>
        <h2>
          <ReadAloud>{champion.name}</ReadAloud>
        </h2>
        <div className={cx(poster, slices)} data-hook="slices" aria-hidden="true">
          {['top', 'middle', 'bottom'].map(slice => (
            <span key={slice}>{champion.name.toUpperCase()}</span>
          ))}
        </div>
      </div>
      <svg className={overlay} aria-hidden="true" data-snapshot="skip">
        <line
          data-hook="guide"
          visibility="hidden"
          stroke="#fff"
          strokeWidth="3"
          strokeDasharray="14 10"
        />
      </svg>
    </>
  )
}

/** Colors of the river, the brush and the wall. */
export const ELEMENTS = [
  { name: 'Rivière', color: '#7fd4ff' },
  { name: 'Buisson', color: '#9be07a' },
  { name: 'Mur', color: '#e9a26b' },
] as const

/** The engine scales these units on the lens, whose radius is 1000. */
const RING = { words: 1230, type: 332, games: 930, stroke: 25 } as const
const WORDS_PATH = `M${-RING.words} 0A${RING.words} ${RING.words} 0 1 1 ${RING.words} 0A${RING.words} ${RING.words} 0 1 1 ${-RING.words} 0`
const WORDS_LENGTH = Math.round(RING.words * Math.PI * 2 * 0.985)

const gameTick = ({ takedowns }: GameMark, index: number, total: number) => {
  const angle = (index / total) * Math.PI * 2 - Math.PI / 2
  const end = RING.games - 40 - Math.min(230, takedowns * 13)
  const point = (radius: number) =>
    `${(Math.cos(angle) * radius).toFixed(1)} ${(Math.sin(angle) * radius).toFixed(1)}`
  return `M${point(RING.games)}L${point(end)}`
}

function RingName({
  champion,
  marks,
  store,
}: {
  readonly champion: Champion
  readonly marks: readonly GameMark[]
  readonly store: RiftStoryStore
}) {
  const element = useStoryStore(store, state => state.element)
  const word = champion.name.toUpperCase()
  return (
    <>
      <div className={area}>
        <h2
          className={cx(poster, name, ringHeading)}
          data-champion={champion.key}
          data-snapshot="skip"
        >
          {champion.name}
        </h2>
      </div>
      <svg className={overlay} aria-hidden="true">
        <path id="rift-ring" d={WORDS_PATH} fill="none" />
        <g data-hook="ring-words" data-snapshot="skip">
          <text
            className={poster}
            fontSize={RING.type}
            fontStretch="150%"
            fill={element === 0 ? champion.tone.accent : ELEMENTS[element]?.color}
          >
            <textPath href="#rift-ring" textLength={WORDS_LENGTH}>
              {`${word} ${word} ${word} `}
            </textPath>
          </text>
        </g>
        <g data-hook="ring-games">
          {marks.map((mark, index) => (
            <path
              key={mark.id}
              d={gameTick(mark, index, marks.length)}
              stroke={mark.win ? champion.tone.accent : '#fff'}
              strokeOpacity={mark.win ? 1 : 0.55}
              strokeWidth={RING.stroke}
            />
          ))}
        </g>
      </svg>
    </>
  )
}

export function ChampionName({
  champion,
  marks,
  store,
}: {
  readonly champion: Champion
  readonly marks: readonly GameMark[]
  readonly store: RiftStoryStore
}) {
  if (champion.key === 'gwen') return <SlicedName champion={champion} />
  if (champion.key === 'qiyana') {
    return <RingName champion={champion} marks={marks} store={store} />
  }
  return <PosterName champion={champion} />
}
