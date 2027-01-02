import { css, cx } from '@finance-os/styled-system/css'
import {
  ENDING_LABELS,
  formatCount,
  formatPercent,
  opponentLabel,
  plural,
  type StoryCalendar,
} from '../model/format'
import { turnaroundReplay } from '../model/replays'
import type { Turnaround, TurnaroundKind } from '../model/types'
import { MarkSlider } from '../parts/mark-slider'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import { pieceImage } from '../piece-images'
import {
  atFoot,
  atHead,
  atLeft,
  bodyText,
  caption,
  fadeIn,
  figure,
  pill,
  screenReaderOnly,
  smallText,
  staticOnly,
} from '../styles'
import { type SectionProps, useStoryValue } from '../use-story'

/** Games that changed hands: bronze for the saved ones, dark for the lost ones. */

const pair = css({
  display: 'flex',
  flexDirection: { base: 'column', md: 'row' },
  gap: { base: '4', md: 'clamp(20px, 3.4vw, 56px)' },
  maxW: 'none',
  left: { base: 'var(--gutter)', md: 'auto' },
  right: { base: 'auto', md: 'var(--gutter)' },
  '& button': {
    textAlign: 'left',
    cursor: 'pointer',
    transitionProperty: 'opacity',
    transitionDuration: 'normal',
    '&[data-off]': { opacity: '0.65' },
    '&:first-child b': { color: '#f0ab62' },
    '&[aria-pressed=true] span': { textDecoration: 'underline', textUnderlineOffset: '4px' },
  },
  '& b': { fontSize: { base: '64px', md: 'clamp(72px, 11vw, 176px)' }, lineHeight: '0.78' },
  '& span': {
    display: 'block',
    mt: '0.9em',
    maxW: { base: '7.5rem', md: '9.5rem' },
    fontSize: { base: '14px', md: '15px' },
    lineHeight: '1.3',
  },
})
const streaks = css({
  maxW: '21rem',
  hideBelow: 'md',
  '& > div': {
    display: 'flex',
    alignItems: 'center',
    gap: '2.5',
    mt: '1.5',
    fontSize: '14px',
    fontWeight: '600',
  },
  '& i': { flexShrink: '0', h: '3', bg: 'currentColor' },
  '[data-mode=static] &': { display: 'block' },
})
const standIn = css({ h: '16rem', w: 'auto' })
const latest = css({
  flexWrap: 'wrap',
  gap: '2',
  '[data-mode=static] &': { display: 'flex!' },
})

const KINDS = [
  { kind: 'comeback', caption: ['sauvée, coulée en bronze', 'sauvées, coulées en bronze'] },
  { kind: 'collapse', caption: ['gagnante, perdue', 'gagnantes, perdues'] },
] as const satisfies readonly { kind: TurnaroundKind; caption: readonly [string, string] }[]

const LATEST = 6

export const describeTurnaround = (
  { kind, balance, game }: Turnaround,
  calendar: StoryCalendar
) => {
  const points = plural(Math.abs(balance), 'point')
  return {
    title: kind === 'comeback' ? 'Sauvée' : 'Perdue',
    line: `${calendar.dayOr(game.playedAt)}, ${opponentLabel(game.opponentRating)}`,
    turn:
      kind === 'comeback' ? `Gagnée malgré ${points} de retard` : `Perdue avec ${points} d’avance`,
  }
}

const monthsOf = (turnarounds: readonly Turnaround[], calendar: StoryCalendar) => {
  const first = turnarounds[0]?.game.playedAt
  const last = turnarounds.at(-1)?.game.playedAt
  if (!first || !last) return ''
  const from = calendar.month(first)
  const to = calendar.month(last)
  if (from === to) return ' '
  const elided = /^[aeiou]/.test(from) ? `d’${from}` : `de ${from}`
  return ` Du socle à la croix, ${elided} à ${to}. `
}

export function CracksSection({ scene, story, calendar, store }: SectionProps) {
  const chosen = useStoryValue(store, 'turnaroundKind')
  const pick = useStoryValue(store, 'turnaroundPick')
  const { turnarounds, streaks: scores } = story
  const total = turnarounds.length
  const current = turnarounds[pick ?? 0]
  const bars = [
    { label: 'après une victoire', score: scores.afterWins[1]?.score ?? null },
    { label: 'après une défaite', score: scores.afterLosses[1]?.score ?? null },
    { label: 'après deux défaites ou plus', score: scores.afterLosses[2]?.score ?? null },
  ].flatMap(({ label, score }) => (score === null ? [] : [{ label, score }]))
  const text = (turnaround: Turnaround, index: number) => {
    const { title, line, turn } = describeTurnaround(turnaround, calendar)
    return `Fissure ${index + 1} sur ${total}. ${title}, ${line}. ${turn}.`
  }

  return (
    <SceneSheet scene={scene}>
      <div className={cx(caption, atLeft, atHead)} data-quiet="">
        <SceneTitle>Ce qui casse, ce qui se répare</SceneTitle>
        <p className={cx(bodyText, fadeIn)}>
          {formatCount(total)} {total > 1 ? 'parties ont' : 'partie a'} changé de camp malgré cinq
          points de matériel d’écart.
          {monthsOf(turnarounds, calendar)}
          Fais tourner le roi, ouvre une fissure.
        </p>
      </div>
      <img alt="" src={pieceImage('white', 'k')} className={cx(staticOnly, standIn)} />
      <div className={cx(caption, atFoot, pair, fadeIn)} role="group" aria-label="Fissures">
        {KINDS.map(({ kind, caption: [one, many] }) => {
          const count = turnarounds.filter(item => item.kind === kind).length
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={chosen === kind}
              data-off={(chosen !== null && chosen !== kind) || undefined}
              onClick={() => store.set({ turnaroundKind: chosen === kind ? null : kind })}
            >
              <b className={figure}>{count}</b>
              <span>{count > 1 ? many : one}</span>
            </button>
          )
        })}
      </div>
      {bars.length > 0 && (
        <div className={cx(caption, atLeft, atFoot, streaks, fadeIn)} data-quiet="">
          <p className={smallText}>Dans une même session, tes points…</p>
          {bars.map(({ label, score }) => (
            <div key={label}>
              <i style={{ width: `${score * 150}px` }} />
              {formatPercent(score)} {label}
            </div>
          ))}
        </div>
      )}
      {current && (
        <MarkSlider
          label="Fissures du roi"
          count={total}
          value={pick ?? 0}
          text={text(current, pick ?? 0)}
          onPick={turnaroundPick => store.set({ turnaroundPick })}
          onOpen={() => store.set({ replay: turnaroundReplay(current, calendar) })}
        />
      )}
      <div className={cx(staticOnly, latest)}>
        {turnarounds.slice(-LATEST).map(turnaround => (
          <button
            key={turnaround.game.gameId}
            type="button"
            className={pill}
            onClick={() => store.set({ replay: turnaroundReplay(turnaround, calendar) })}
          >
            {describeTurnaround(turnaround, calendar).title},{' '}
            {calendar.dayOr(turnaround.game.playedAt)}, {ENDING_LABELS[turnaround.game.ending]}
          </button>
        ))}
      </div>
      <ol className={screenReaderOnly} data-snapshot="skip" aria-label="Parties renversées">
        {turnarounds.map((turnaround, index) => (
          <li key={turnaround.game.gameId}>{text(turnaround, index)}</li>
        ))}
      </ol>
    </SceneSheet>
  )
}
