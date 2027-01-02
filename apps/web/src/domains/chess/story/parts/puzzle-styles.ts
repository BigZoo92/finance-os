import { css } from '@finance-os/styled-system/css'

/** Tilted board that lands in the middle of the page. */
export const puzzleFrame = css({
  '--dark-square': '#8d98f5',
  '--mark': '#e2a05c',
  position: 'absolute',
  left: '50%',
  top: { base: '52%', md: '54%' },
  w: { base: 'min(94vw, 48svh)', md: 'min(64svh, 42vw)' },
  p: { base: '6px', md: '14px' },
  bg: '#160a07',
  pointerEvents: 'auto',
  transform: 'translate(-50%, 60%) rotate(-19deg)',
  '[data-story-section][data-live] &': {
    transform: 'translate(-50%, -50%) rotate(-2.2deg)',
    transitionProperty: 'transform',
    transitionDuration: 'signature',
    transitionTimingFunction: 'outExpo',
    '&[data-solved]': {
      transform: 'translate(-50%, -50%) rotate(1.4deg) scale(1.03)',
    },
  },
  '[data-mode=static] &': {
    position: 'static',
    transform: 'none!',
    w: 'min(30rem, 100%)',
  },
  _motionReduce: { transition: 'none!' },
})

export const puzzlePanel = css({
  bottom: 'var(--foot)',
  left: { base: 'var(--gutter)', md: 'auto' },
  right: 'var(--gutter)',
  maxW: { base: 'none', md: '17rem' },
  '& > button, & > div': { mt: '3' },
})
