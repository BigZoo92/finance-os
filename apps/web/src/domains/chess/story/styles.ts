import { css } from '@finance-os/styled-system/css'

/**
 * Shared styles of « Marbre ». Everything is placed over the canvas in the staged story and
 * falls back to a normal flow in `[data-mode=static]`.
 */

/** Root of the story: type, plates and the paper seen before the first frame. */
export const storyRoot = css({
  '--display': '"Imbue Variable", "Times New Roman", serif',
  '--text': '"Instrument Sans Variable", system-ui, sans-serif',
  '--ink': '#160a07',
  '--pink': '#fb9cf0',
  '--cobalt': '#5465f0',
  '--bronze': '#d98a3d',
  '--story-plate': '#fff',
  '--story-plate-ink': '#160a07',
  '--gutter': { base: '1rem', lg: '2rem' },
  // Below the chapter plate on a phone, beside it on a wide screen.
  '--head': { base: 'calc(var(--story-top) + 3.25rem)', lg: 'var(--story-top)' },
  '--foot': { base: 'var(--story-bottom)', lg: '3.25rem' },
  color: 'var(--ink)',
  colorScheme: 'light',
  fontFamily: 'var(--text)',
  fontWeight: '500',
  fontSize: 'md',
  lineHeight: '1.45',
  touchAction: 'pan-y',
  '&[data-mode=staged]': {
    backgroundImage: 'radial-gradient(circle at 64% 50%, #5465f0 12%, #fb9cf0 72%)',
  },
  '& :focus-visible': { outline: '2px solid currentColor', outlineOffset: '3px' },
})

export const canvasFrame = css({
  position: 'absolute',
  inset: '0',
  '[data-mode=static] &': { display: 'none' },
})

/** Sheet of a scene: covers the stage, or becomes a printed page of its own. */
export const sheet = css({
  color: 'var(--ink-of-page)',
  '[data-mode=staged] &': { position: 'absolute', inset: '0' },
  '[data-mode=static] &': {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: '8',
    minH: '100svh',
    px: 'var(--gutter)',
    py: '7rem',
    bg: 'var(--paper-of-page)',
  },
})

export const fadeIn = css({
  '[data-story-section][data-live] &': {
    animation: 'fadeIn',
    animationDuration: 'signature',
    animationTimingFunction: 'outQuart',
    animationFillMode: 'both',
  },
  _motionReduce: { animation: 'none!' },
})

/** Block of text laid over the canvas. Its place comes from the scene. */
export const caption = css({
  position: 'absolute',
  maxW: { base: '86vw', md: '25rem' },
  pointerEvents: 'none',
  '& :is(button, a, input)': { pointerEvents: 'auto' },
  '[data-mode=static] &': {
    position: 'static',
    transform: 'none',
    w: 'full',
    maxW: '40rem',
    h: 'auto',
  },
})
export const atLeft = css({ left: 'var(--gutter)' })
export const atRight = css({ right: 'var(--gutter)' })
export const atHead = css({ top: 'var(--head)' })
export const atFoot = css({ bottom: 'var(--foot)' })

export const bodyText = css({
  fontSize: { base: '15px', lg: 'clamp(15px, 1.12vw, 17px)' },
  textWrap: 'pretty',
  maxW: { md: '23rem' },
})
/** On a phone the marble runs behind the text: it gets a strip of its own paper. */
export const phoneStrip = css({
  bg: { base: 'var(--paper-of-page)', md: 'transparent' },
  w: { base: 'fit-content', md: 'auto' },
})
export const smallText = css({ fontSize: '14px', lineHeight: '1.4' })
export const strong = css({ fontWeight: '700' })

/** Large serif figure. */
export const figure = css({
  display: 'block',
  fontFamily: 'var(--display)',
  fontWeight: '560',
  fontVariationSettings: '"opsz" 100',
  fontVariantNumeric: 'lining-nums tabular-nums',
  lineHeight: '0.8',
  letterSpacing: '-0.03em',
})

export const displayTitle = css({
  fontFamily: 'var(--display)',
  fontWeight: '560',
  fontVariationSettings: '"opsz" 100',
  fontVariantNumeric: 'lining-nums',
  textWrap: 'balance',
})

export const pill = css({
  display: 'inline-flex',
  alignItems: 'center',
  minH: '11',
  px: '3.5',
  py: '2.5',
  bg: '#fff',
  color: '#160a07',
  fontWeight: '600',
  fontSize: '14px',
  lineHeight: '1.3',
  textAlign: 'left',
  cursor: 'pointer',
  transitionProperty: 'background-color, color',
  transitionDuration: 'fast',
  _hover: { bg: '#160a07', color: '#fff' },
})

/** Two-way switch: the pressed side is filled. */
export const segments = css({
  display: 'inline-flex',
  mt: '4',
  borderWidth: '1.5px',
  borderStyle: 'solid',
  borderColor: 'currentColor',
  '& button': {
    minH: '11',
    px: '3',
    fontWeight: '600',
    fontSize: '14px',
    cursor: 'pointer',
    _disabled: { opacity: '0.45', cursor: 'not-allowed' },
    '&[aria-pressed=true]': { bg: 'var(--ink-of-page)', color: 'var(--segment-ink)' },
  },
})

export const screenReaderOnly = css({ srOnly: true })

/** Drawing that replaces the marble on the static page. */
export const staticOnly = css({
  display: 'none',
  '[data-mode=static] &': { display: 'block' },
})
/** Control that only makes sense with the canvas. */
export const stagedOnly = css({ '[data-mode=static] &': { display: 'none!' } })

/** Place of the monumental type. The engine reads the box, then draws the letters itself. */
export const monument = css({
  position: 'absolute',
  fontFamily: 'var(--display)',
  fontWeight: '560',
  fontVariationSettings: '"opsz" 100',
  fontVariantNumeric: 'lining-nums',
  lineHeight: '0.74',
  letterSpacing: '-0.035em',
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
  '[data-ready=true] &': { visibility: 'hidden' },
  '[data-mode=static] &': {
    position: 'static',
    transform: 'none',
    fontSize: 'min(24rem, 44vw)',
    pb: '0.08em',
  },
})
