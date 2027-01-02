import { css } from '@finance-os/styled-system/css'

/** Shapes and type shared by the scenes: paper cut-outs, poster letters, dotted rules. */

/** Full-page grid of a scene, clear of the shell bars in both modes. */
export const frame = css({
  display: 'grid',
  minH: '100svh',
  px: 'var(--gutter)',
  pt: 'var(--story-top)',
  pb: 'var(--story-bottom)',
  '[data-mode=staged] &': { position: 'absolute', inset: '0' },
  '[data-mode=static] &': { position: 'relative', py: '16' },
})

export const poster = css({
  fontFamily: '"Anybody Variable", Impact, sans-serif',
  fontWeight: '900',
})

/** Display titles of the scenes. */
export const headline = css({
  fontFamily: '"Anybody Variable", Impact, sans-serif',
  fontWeight: '900',
  fontSize: 'clamp(2.375rem, 4.4vw, 4.25rem)',
  lineHeight: '0.9',
  fontStretch: '85%',
  letterSpacing: '-0.03em',
  textWrap: 'balance',
  '&[data-size=small]': { fontSize: 'clamp(2rem, 3.1vw, 3rem)' },
  '@media (max-aspect-ratio: 4/5)': {
    fontSize: '1.875rem',
    '&[data-size=small]': { fontSize: '1.4375rem' },
  },
})

/** On a phone the chapter plate floats at the right of the title. */
export const besidePlate = css({
  '@media (max-aspect-ratio: 4/5)': { '[data-mode=staged] &': { pr: '11.5rem' } },
})

/** Left out on a phone lying on its side, where only the essential fits. */
export const notLow = css({
  '@media (max-height: 520px)': { '[data-mode=staged] &': { display: 'none' } },
})

/** Controls take the pointer back from the stage behind them. */
export const live = css({ pointerEvents: 'auto' })

/** Drawn inside: a cut-out shape would clip an outline around it. */
export const focusRing = css({
  _focusVisible: { outline: '3px solid currentColor', outlineOffset: '-5px' },
})

/** Needs the engine: a page without WebGL does not promise it. */
export const engineOnly = css({ '[data-mode=static] &': { display: 'none' } })

/** Panels of a scene slide in one after the other, `--order` first to last. */
export const arriving = css({
  '[data-mode=staged] &': {
    transitionProperty: 'translate, opacity',
    transitionDuration: 'signature',
    transitionTimingFunction: 'outExpo',
    transitionDelay: 'calc(var(--order, 0) * 70ms + 60ms)',
  },
  '[data-mode=staged] [data-story-section]:not([data-live]) &': {
    translate: '60px 0',
    opacity: '0',
  },
})
