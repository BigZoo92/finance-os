import { css, cx } from '@finance-os/styled-system/css'
import { formatCount } from '../model/format'
import { SceneSheet } from '../parts/scene-sheet'
import { pieceImage } from '../piece-images'
import {
  atHead,
  atLeft,
  bodyText,
  caption,
  fadeIn,
  monument,
  screenReaderOnly,
  staticOnly,
  strong,
} from '../styles'
import type { SectionProps } from '../use-story'

/** « RO », and the marble king for the I. */

const letters = css({
  left: 'var(--gutter)',
  top: { base: 'calc(var(--head) + 4.5rem)', md: 'auto' },
  bottom: { md: '9svh' },
  fontSize: { base: '58vw', md: 'min(104svh, 54vw)' },
})
const word = css({
  '[data-mode=static] &': { display: 'flex', alignItems: 'flex-end', gap: '4' },
})
const standIn = css({ h: 'min(20rem, 40vw)', w: 'auto' })

function Provenance({ story, calendar }: Pick<SectionProps, 'story' | 'calendar'>) {
  const { games, span, provenance } = story
  if (games === 0) {
    return (
      <p className={bodyText} data-provenance={provenance}>
        {provenance === 'showcase'
          ? 'Parties de démonstration'
          : 'Aucune partie pour l’instant. Le marbre attend ton premier coup.'}
      </p>
    )
  }
  const count = (
    <>
      <b className={strong}>{formatCount(games)}</b> {games > 1 ? 'parties' : 'partie'}
    </>
  )
  if (provenance === 'showcase') {
    return (
      <>
        <p className={bodyText}>{count}</p>
        <p className={bodyText} data-provenance={provenance}>
          Parties de démonstration
        </p>
      </>
    )
  }
  return (
    <p className={bodyText} data-provenance={provenance}>
      {count}
      {span ? `, ${calendar.range(span.from, span.to)}` : ''}
    </p>
  )
}

export function KingSection({ scene, story, calendar }: SectionProps) {
  return (
    <SceneSheet scene={scene} first>
      <div className={cx(caption, atLeft, atHead, fadeIn)} data-quiet="">
        <h1 className={screenReaderOnly} data-snapshot="skip">
          Le roi
        </h1>
        <Provenance story={story} calendar={calendar} />
      </div>
      <div className={word} aria-hidden="true">
        <div className={cx(monument, letters)} data-monument="king" data-snapshot="skip">
          RO
        </div>
        <img alt="" src={pieceImage('white', 'k')} className={cx(staticOnly, standIn)} />
      </div>
    </SceneSheet>
  )
}
