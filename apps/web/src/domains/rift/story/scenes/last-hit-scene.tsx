import { css, cx } from '@finance-os/styled-system/css'
import { useStoryStore } from '@/domains/shared/story/store'
import { formatCount, formatNumber, pluralize } from '../format'
import type { RiftStoryStore } from '../story-state'
import { ReadAloud, RollingNumber } from './parts'
import { focusRing, frame, headline, live, notLow, poster } from './styles'

const layout = css({
  gridTemplateColumns: '1fr auto',
  gridTemplateRows: 'auto 1fr auto',
  '[data-mode=static] &': { bg: '#c5e6d2' },
})
const lane = css({ position: 'absolute', inset: '0', w: 'full', h: 'full', pointerEvents: 'none' })
const words = css({
  position: 'relative',
  maxW: '21rem',
  '& p': { mt: '1.25rem', fontSize: '16px', lineHeight: '1.42' },
  '@media (max-aspect-ratio: 4/5)': {
    gridColumn: '1 / -1',
    maxW: 'none',
    '& h2': { maxW: '10rem' },
    '& p': { mt: '1rem' },
  },
})
const score = css({
  position: 'relative',
  justifySelf: 'end',
  pt: '3.75rem',
  maxW: '18rem',
  textAlign: 'right',
  '[data-mode=static] &': { pt: '0' },
  '@media (max-height: 520px)': { pt: '2.75rem', '& p': { mt: '0' } },
  '@media (max-aspect-ratio: 4/5)': { gridColumn: '2', gridRow: '3', pt: '0', maxW: '12rem' },
})
const figure = css({
  display: 'flex',
  justifyContent: 'flex-end',
  fontSize: 'clamp(90px, min(13vw, 20svh), 210px)',
  lineHeight: '0.82',
  fontStretch: '62%',
  letterSpacing: '-0.02em',
  fontVariantNumeric: 'tabular-nums',
  '@media (max-aspect-ratio: 4/5), (max-height: 520px)': { fontSize: '72px' },
})
const caption = css({ mt: '9px', fontSize: '14px', lineHeight: '1.42', fontWeight: '700' })
const actions = css({ gridRow: '3', gridColumn: '1', alignSelf: 'end', position: 'relative' })
const play = css({
  px: '26px',
  py: '20px',
  bg: '#0b0a0c',
  color: '#fff',
  fontSize: '24px',
  '@media (max-height: 520px)': { py: '13px' },
  lineHeight: '1',
  fontStretch: '90%',
  cursor: 'pointer',
  clipPath: 'polygon(0 0, 100% 0, 100% 62%, calc(100% - 18px) 100%, 0 100%)',
  transitionProperty: 'translate, background-color',
  transitionDuration: 'normal',
  transitionTimingFunction: 'outQuart',
  _hover: { translate: '0 -4px', bg: '#3340d9' },
  // While a game runs, only a keyboard reaches the button.
  '&[data-quiet]:not(:focus-visible)': { opacity: '0', pointerEvents: 'none' },
})

const result = (
  { seen, gold }: { readonly seen: number; readonly gold: number },
  csPerMin: number | null
) => {
  const usual =
    csPerMin === null ? '' : ` En partie, tu en prends ${formatNumber(csPerMin)} par minute.`
  return `sur ${seen}, ${formatNumber(gold, 0)} ${pluralize(gold, 'pièce')} d’or.${usual}`
}

/** A strike button takes the place of the start button while the game runs. */
function GameButton({ store }: { readonly store: RiftStoryStore }) {
  const game = useStoryStore(store, state => state.game)
  const isPlaying = game === 'playing'
  const press = () => {
    const { playRequests, strikeRequests } = store.get()
    store.set(
      isPlaying ? { strikeRequests: strikeRequests + 1 } : { playRequests: playRequests + 1 }
    )
  }
  return (
    <button
      type="button"
      className={cx(poster, play, live, focusRing)}
      onClick={press}
      {...(isPlaying ? { 'data-quiet': '' } : {})}
    >
      {isPlaying ? 'Frapper' : game === 'over' ? 'Rejouer' : 'Jouer'}
    </button>
  )
}

export function LastHitScene({
  store,
  csPerMin,
}: {
  readonly store: RiftStoryStore
  /** Average of the player's own games, null without any. */
  readonly csPerMin: number | null
}) {
  const hits = useStoryStore(store, state => state.hits)
  const seen = useStoryStore(store, state => state.seen)
  const gold = useStoryStore(store, state => state.gold)
  const isOver = useStoryStore(store, state => state.game === 'over')
  return (
    <div className={cx(frame, layout)}>
      <canvas data-hook="lane" className={lane} aria-hidden="true" />
      <div className={words}>
        <h2 className={headline}>Dernier coup</h2>
        <p className={notLow}>
          Frappe un sbire quand sa barre passe au vert. Trente secondes, tu prends l’or ou tu le
          perds.
        </p>
      </div>
      <div className={score}>
        <div className={cx(poster, figure)}>
          <RollingNumber>{String(hits)}</RollingNumber>
        </div>
        <p className={caption}>
          {pluralize(hits, 'sbire')} {isOver ? result({ seen, gold }, csPerMin) : null}
        </p>
      </div>
      <div className={actions}>
        <GameButton store={store} />
      </div>
      <div role="status">
        <ReadAloud>
          {isOver
            ? `Partie finie. ${formatCount(hits, 'sbire')} ${result({ seen, gold }, null)}`
            : ''}
        </ReadAloud>
      </div>
    </div>
  )
}
