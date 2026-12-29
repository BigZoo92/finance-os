import { css, cx } from '@finance-os/styled-system/css'
import { useStoryStore } from '@/domains/shared/story/store'
import { CHAMPIONS } from '../kit'
import { toneStyle } from '../palette'
import type { RiftStoryStore } from '../story-state'
import { focusRing, live, poster } from './styles'

const row = css({
  display: 'flex',
  gap: '7px',
  '@media (max-aspect-ratio: 4/5)': { w: 'full', justifyContent: 'center' },
})
const card = css({
  position: 'relative',
  color: '#fff',
  w: 'clamp(74px, 7.4vw, 112px)',
  aspectRatio: '3 / 4',
  cursor: 'pointer',
  clipPath: 'polygon(0 0, 78% 0, 100% 14%, 100% 100%, 16% 100%, 0 90%)',
  transformOrigin: '50% 100%',
  transitionProperty: 'transform',
  transitionDuration: 'enter',
  transitionTimingFunction: 'outQuart',
  _hover: { transform: 'translateY(-6%)' },
  '&[aria-pressed=true]': { transform: 'scale(1.18)', zIndex: '1', mx: '9px' },
  '& img': { display: 'block', w: 'full', h: 'full', objectFit: 'cover' },
  '@media (max-aspect-ratio: 4/5)': {
    w: 'min(19vw, 12svh)',
    '&[aria-pressed=true]': { transform: 'scale(1.08)', mx: '3px' },
  },
})
const label = css({
  position: 'absolute',
  insetX: '0',
  bottom: '0',
  pt: '6px',
  pb: '6px',
  pl: '18%',
  fontSize: '14px',
  lineHeight: '1',
  fontStretch: '90%',
  textAlign: 'left',
  bg: '#0b0a0c',
  color: '#fff',
  '[aria-pressed=true] > &': { bg: 'var(--tone)', color: 'var(--tone-ink)' },
})

export function ChampionCards({
  store,
  canClear,
  className,
}: {
  readonly store: RiftStoryStore
  /** A second press gives the whole record back, when there is one. */
  readonly canClear: boolean
  readonly className?: string
}) {
  const pick = useStoryStore(store, state => state.pick)
  return (
    <div className={cx(row, className)} role="group" aria-label="Champion du tableau">
      {CHAMPIONS.map(({ key, name, index, tone, skins }) => (
        <button
          key={key}
          type="button"
          aria-pressed={pick === index}
          className={cx(card, live, focusRing)}
          style={toneStyle(tone)}
          onClick={() => store.set({ pick: canClear && pick === index ? null : index })}
        >
          <img alt="" src={skins[0]?.thumb} />
          <span className={cx(poster, label)}>{name}</span>
        </button>
      ))}
    </div>
  )
}
