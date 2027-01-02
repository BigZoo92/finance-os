import { css } from '@finance-os/styled-system/css'
import { squareName } from '../model/board'
import { OUTCOME_LABELS, opponentLabel, plural } from '../model/format'
import { mateCount, mateSquare } from '../model/mates'
import { describeTurnaround } from '../sections/cracks-section'
import { type SectionProps, useStoryValue } from '../use-story'

/** What travels with the pointer. The engine moves both plates, React only fills them. */

const plate = css({
  position: 'absolute',
  left: '0',
  top: '0',
  zIndex: '4',
  display: 'grid',
  placeItems: 'center',
  boxSize: '92px',
  m: '-46px',
  borderRadius: 'full',
  bg: '#fff',
  color: '#2b36b8',
  fontSize: '14px',
  fontWeight: '600',
  lineHeight: '1.15',
  textAlign: 'center',
  pointerEvents: 'none',
  scale: '0',
  transitionProperty: 'scale',
  transitionDuration: 'enter',
  transitionTimingFunction: 'outExpo',
  '&[data-shown]': { scale: '1' },
  '[data-mode=static] &': { display: 'none' },
})
const card = css({
  position: 'absolute',
  left: '0',
  top: '0',
  zIndex: '5',
  w: 'max-content',
  maxW: '15rem',
  px: '3.5',
  py: '3',
  bg: '#fff',
  color: '#160a07',
  fontSize: '14px',
  lineHeight: '1.35',
  pointerEvents: 'none',
  opacity: '0',
  transitionProperty: 'opacity',
  transitionDuration: 'fast',
  '&[data-shown]': { opacity: '1' },
  '& b': {
    display: 'block',
    mb: '1',
    fontFamily: 'var(--display)',
    fontVariationSettings: '"opsz" 60',
    fontWeight: '560',
    fontSize: '27px',
    lineHeight: '1',
  },
  '[data-mode=static] &': { display: 'none' },
})

type Tip = { readonly title: string; readonly lines: readonly string[] }

const useTip = ({ story, calendar, store }: Omit<SectionProps, 'scene'>): Tip | null => {
  const kind = useStoryValue(store, 'tip')
  const index = useStoryValue(store, 'tipIndex')
  const side = useStoryValue(store, 'mateSide')
  const piece = useStoryValue(store, 'matePiece')
  if (kind === 'session') {
    const game = story.longestSession[index]
    if (!game) return null
    const time = game.playedAt ? `${calendar.clock(game.playedAt)}, ` : ''
    return {
      title: OUTCOME_LABELS[game.outcome],
      lines: [
        `${time}${opponentLabel(game.opponentRating)}`,
        `${game.opening}, ${plural(game.moves, 'coup')}`,
      ],
    }
  }
  if (kind === 'square') {
    const square = squareName(index)
    const count = mateCount(mateSquare(story, side, square), piece)
    return { title: square, lines: [count === 0 ? 'Aucun mat' : plural(count, 'mat')] }
  }
  if (kind === 'turnaround') {
    const turnaround = story.turnarounds[index]
    if (!turnaround) return null
    const { title, line, turn } = describeTurnaround(turnaround, calendar)
    return { title, lines: [line, turn] }
  }
  return null
}

export function PointerOverlays(props: Omit<SectionProps, 'scene'>) {
  const invitation = useStoryValue(props.store, 'invitation')
  const tip = useTip(props)
  return (
    <>
      <div
        className={plate}
        data-invitation=""
        data-shown={invitation ? '' : undefined}
        aria-hidden="true"
      >
        {invitation}
      </div>
      <div className={card} data-tip="" data-shown={tip ? '' : undefined} aria-hidden="true">
        {tip && (
          <>
            <b>{tip.title}</b>
            {tip.lines.map(line => (
              <div key={line}>{line}</div>
            ))}
          </>
        )}
      </div>
    </>
  )
}
