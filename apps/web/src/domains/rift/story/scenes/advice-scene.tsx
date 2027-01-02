import { css, cx } from '@finance-os/styled-system/css'
import type { AdviceCard } from '../content/advice'
import { DATA_DRAGON_VERSION } from '../kit'
import { toneStyle } from '../palette'
import { besidePlate, frame, headline, notLow, poster } from './styles'

const layout = css({
  color: '#fff',
  gridTemplateColumns: '100%',
  gridTemplateRows: 'auto 1fr auto',
  gap: '3svh',
  '[data-mode=static] &': { bg: '#110f1a', gridTemplateRows: 'auto', alignContent: 'center' },
})
const list = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(4, 1fr)',
  gap: '12px',
  alignItems: 'end',
  alignContent: 'end',
  perspective: '1400px',
  minH: '0',
  '@media (max-width: 1080px)': { gridTemplateColumns: '1fr 1fr' },
  '@media (max-height: 520px)': { gridTemplateColumns: 'repeat(4, 1fr)' },
  '@media (max-aspect-ratio: 4/5)': {
    display: 'flex',
    alignItems: 'stretch',
    mx: 'calc(var(--gutter) * -1)',
    px: 'var(--gutter)',
    overflowX: 'auto',
    scrollSnapType: 'x mandatory',
    scrollPaddingInline: 'var(--gutter)',
    pointerEvents: 'auto',
    touchAction: 'pan-x pan-y',
    scrollbarWidth: 'none',
  },
})
const card = css({
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  gap: '16px',
  h: 'min(46svh, 25rem)',
  px: '18px',
  pt: '18px',
  pb: '16px',
  bg: 'var(--tone)',
  color: 'var(--tone-ink)',
  clipPath:
    'polygon(0 0, calc(100% - 34px) 0, 100% 34px, 100% 100%, 22px 100%, 0 calc(100% - 22px))',
  '& p': { mt: '10px', fontSize: '15px', lineHeight: '1.38', fontWeight: '500' },
  '@media (max-width: 1080px)': { h: '27svh' },
  '@media (max-height: 520px)': { h: '32svh' },
  '@media (max-aspect-ratio: 4/5)': { flex: '0 0 78%', h: 'auto', scrollSnapAlign: 'start' },
  '[data-mode=static] &': { h: 'auto', minH: '20rem' },
})
const badge = css({ fontSize: '15px', lineHeight: '1.42', fontStretch: '110%', pr: '24px' })
const figure = css({
  mt: '14px',
  fontSize: 'clamp(48px, 8svh, 74px)',
  lineHeight: '0.8',
  fontStretch: '60%',
  whiteSpace: 'nowrap',
})
const icon = css({
  display: 'block',
  mt: '14px',
  w: '76px',
  h: '76px',
  clipPath: 'polygon(0 0, 76% 0, 100% 24%, 100% 100%, 0 100%)',
})
const title = css({
  fontSize: 'clamp(24px, 2.3vw, 36px)',
  lineHeight: '0.93',
  fontStretch: '82%',
  letterSpacing: '-0.02em',
  textWrap: 'balance',
  '@media (max-height: 520px)': { fontSize: '17px' },
})
const small = css({
  maxW: '62rem',
  fontSize: '12px',
  lineHeight: '1.4',
  color: '#c9c6d2',
  '@media (max-aspect-ratio: 4/5)': { fontSize: '11px', lineHeight: '1.3' },
})

export function AdviceScene({
  heading,
  cards,
  notice,
}: {
  readonly heading: string
  readonly cards: readonly AdviceCard[]
  readonly notice: string
}) {
  return (
    <div className={cx(frame, layout)}>
      <h2 className={cx(headline, besidePlate)}>{heading}</h2>
      <ul className={list} data-hook="advice">
        {cards.map(item => (
          <li key={item.key} className={card} style={toneStyle(item.tone)}>
            <div>
              <div className={cx(poster, badge)}>{item.badge}</div>
              {item.figure === null ? null : (
                <div className={cx(poster, figure, notLow)}>{item.figure}</div>
              )}
              {item.icon === null ? null : (
                <img alt="" src={item.icon} className={cx(icon, notLow)} />
              )}
            </div>
            <div>
              <h3 className={cx(poster, title)}>{item.title}</h3>
              <p className={notLow}>{item.text}</p>
            </div>
          </li>
        ))}
      </ul>
      <small className={small}>
        {notice} Illustrations, carte et données des champions : Data Dragon {DATA_DRAGON_VERSION}.
      </small>
    </div>
  )
}
