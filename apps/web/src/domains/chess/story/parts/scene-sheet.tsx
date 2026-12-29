import { css, cx } from '@finance-os/styled-system/css'
import type { CSSProperties, ReactNode } from 'react'
import { StorySection } from '@/domains/shared/story/story-stage'
import { PAGES } from '../model/pages'
import type { ChessScene } from '../model/scenes'
import { displayTitle, sheet } from '../styles'

/** One scene over the canvas, in the ink of its page. */
export function SceneSheet({
  scene,
  first = false,
  children,
}: {
  readonly scene: ChessScene
  readonly first?: boolean
  readonly children: ReactNode
}) {
  const { ink, paper } = PAGES[scene.key]
  const colors = {
    '--ink-of-page': ink,
    '--paper-of-page': paper,
    '--segment-ink': ink === '#ffffff' ? '#160a07' : '#ffffff',
  } as CSSProperties
  return (
    <StorySection scene={scene} first={first}>
      <div className={sheet} style={colors}>
        {children}
        {scene.closing && <p className={notice}>Ce site n’est pas affilié à Chess.com</p>}
      </div>
    </StorySection>
  )
}

const notice = css({
  position: 'absolute',
  insetX: '0',
  bottom: { base: 'calc(var(--foot) + 0.25rem)', lg: '1.25rem' },
  mx: 'auto',
  w: 'fit-content',
  px: '2.5',
  py: '0.5',
  bg: '#160a07',
  color: '#fff',
  fontSize: '13px',
  '[data-mode=static] &': { position: 'static', mx: '0' },
})

const title = css({
  mb: '0.35em',
  fontSize: { base: '35px', lg: 'clamp(34px, 4.3vw, 66px)' },
  lineHeight: '0.94',
  letterSpacing: '-0.015em',
})
const word = css({
  display: 'inline-block',
  overflow: 'clip',
  overflowClipMargin: '0.02em',
  pb: '0.14em',
  mb: '-0.14em',
  verticalAlign: 'top',
  '& > span': {
    display: 'inline-block',
    transform: 'translateY(112%) rotate(7deg)',
    transformOrigin: '0 100%',
  },
  '[data-story-section][data-live] &': {
    '& > span': {
      transform: 'none',
      transitionProperty: 'transform',
      transitionDuration: 'signature',
      transitionTimingFunction: 'outExpo',
      transitionDelay: 'calc(var(--word) * 55ms + 60ms)',
    },
  },
  '[data-mode=static] &': { '& > span': { transform: 'none' } },
  _motionReduce: { '& > span': { transform: 'none!', transition: 'none!' } },
})

/** Title of a scene: its words rise one after the other. */
export function SceneTitle({ children }: { readonly children: string }) {
  const words = children.split(' ')
  return (
    <h2 className={cx(displayTitle, title)} aria-label={children}>
      {words.map((text, index) => (
        <span key={index} aria-hidden="true">
          <span className={word}>
            <span style={{ '--word': index } as CSSProperties}>{text}</span>
          </span>{' '}
        </span>
      ))}
    </h2>
  )
}
