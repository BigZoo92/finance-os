import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { useStoryStore } from '@/domains/shared/story/store'
import { CHAMPIONS } from '../kit'
import { championScene, RIFT_SCENES } from '../story-scenes'
import type { RiftStoryStore } from '../story-state'
import { focusRing, frame, live, poster } from './styles'

/**
 * RIFT, one letter per champion. The engine prints the letters in the box measured here. Until
 * it is ready, and without WebGL, the same letters are cut out of the splashes in CSS.
 */

const WORD = ['R', 'I', 'F', 'T'] as const

const layout = css({
  gridTemplateRows: '1fr auto',
  gap: '5svh',
  '[data-mode=static] &': { pt: 'calc(var(--story-top) + 2rem)' },
})
/** The four letters say it to the eye. */
const title = css({ srOnly: true })
const word = css({
  display: 'flex',
  minH: '0',
  mt: '3.75rem',
  '[data-mode=static] &': { alignSelf: 'center' },
  // The stretched letters of a phone need the height their box does not count.
  '@media (max-aspect-ratio: 4/5)': { '[data-mode=static] &': { h: '62vw' } },
})
const letter = css({
  position: 'relative',
  flex: '1 1 0',
  minW: '0',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
})
const name = css({
  position: 'absolute',
  left: '0',
  bottom: 'calc(100% + 0.5rem)',
  fontSize: 'clamp(18px, 2vw, 30px)',
  lineHeight: '1',
  fontStretch: '125%',
  opacity: '0',
  translate: '0 12px',
  transitionProperty: 'opacity, translate',
  transitionDuration: 'normal',
  transitionTimingFunction: 'outQuart',
  '[data-front] > &': { opacity: '1', translate: 'none' },
  '[data-mode=static] &': { opacity: '1', translate: 'none' },
  // The chapter plate already stands there.
  '@media (max-aspect-ratio: 4/5)': { '[data-mode=staged] &': { display: 'none' } },
})
const glyph = css({
  fontSize: 'min(26vw, 70svh)',
  lineHeight: '0.8',
  fontStretch: '100%',
  color: 'transparent',
  backgroundClip: 'text',
  backgroundSize: 'cover',
  '[data-mode=staged][data-ready=true] &': { display: 'none' },
  '@media (max-aspect-ratio: 4/5)': { fontSize: '34vw', fontStretch: '60%', scale: '1 2.2' },
})
const foot = css({ maxW: '29rem', fontSize: '19px', textWrap: 'balance', lineHeight: '1.42' })
const origin = css({ mt: '2', fontSize: '14px', color: '#5d5b61' })

export function CoverScene({
  store,
  sentence,
  source,
  provenance,
}: {
  readonly store: RiftStoryStore
  readonly sentence: string
  readonly source: string | null
  readonly provenance: RiftStoryDto['provenance']
}) {
  const front = useStoryStore(store, state => state.letter)
  return (
    <div className={cx(frame, layout)}>
      <h1 className={title} data-snapshot="skip">
        Rift
      </h1>
      <div className={word} data-hook="letters">
        {CHAMPIONS.map((champion, index) => {
          const skin = champion.skins[0]
          const scene = championScene(index)
          return (
            <a
              key={champion.key}
              href={`#${RIFT_SCENES[scene]?.id ?? ''}`}
              data-scene={scene}
              aria-label={`Ouvrir ${champion.name}`}
              className={cx(letter, live, focusRing)}
              {...(index === front ? { 'data-front': '' } : {})}
            >
              <span className={cx(poster, name)}>{champion.name}</span>
              <span
                aria-hidden="true"
                data-snapshot="skip"
                className={cx(poster, glyph)}
                style={{
                  backgroundImage: `url(${skin?.thumb ?? ''})`,
                  backgroundPosition: `${(skin?.focus[0] ?? 0.5) * 100}% 50%`,
                }}
              >
                {WORD[index]}
              </span>
            </a>
          )
        })}
      </div>
      <div>
        <p className={foot}>{sentence}</p>
        {source === null ? null : (
          <p className={origin} data-provenance={provenance}>
            {source}
          </p>
        )}
      </div>
    </div>
  )
}
