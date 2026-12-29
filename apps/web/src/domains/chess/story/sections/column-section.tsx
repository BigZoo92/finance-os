import { css, cx } from '@finance-os/styled-system/css'
import {
  capitalize,
  formatCount,
  OUTCOME_LABELS,
  opponentLabel,
  plural,
  timeClassRating,
} from '../model/format'
import { ratingReplay } from '../model/replays'
import { MarkSlider } from '../parts/mark-slider'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import {
  atHead,
  atLeft,
  bodyText,
  caption,
  fadeIn,
  monument,
  pill,
  screenReaderOnly,
  staticOnly,
  strong,
} from '../styles'
import { type SectionProps, useStoryValue } from '../use-story'

/** The rating, turned on a lathe. */

const elo = css({
  left: 'var(--gutter)',
  bottom: { base: 'calc(var(--foot) + 0.5rem)', md: '9svh' },
  fontSize: { base: '31vw', md: 'min(60svh, 33vw)' },
})
const record = css({
  top: { base: '40svh', md: 'calc(var(--head) + 13.5rem)' },
  maxW: { base: '40vw', md: '17rem' },
  fontSize: '15px',
})
const button = css({ mt: '3' })
const curve = css({ w: 'full', maxW: '60rem', h: 'auto' })

/** The column unrolled, for the static page. */
function RatingCurve({ ratings }: { readonly ratings: readonly number[] }) {
  const low = Math.min(...ratings)
  const range = Math.max(1, Math.max(...ratings) - low)
  const last = Math.max(1, ratings.length - 1)
  const points = ratings
    .map(
      (rating, index) =>
        `${((index / last) * 960).toFixed(1)},${(290 - ((rating - low) / range) * 280).toFixed(1)}`
    )
    .join(' ')
  return (
    <svg viewBox="0 0 960 300" className={cx(staticOnly, curve)} aria-hidden="true">
      <polyline
        points={points}
        fill="none"
        stroke="#160a07"
        strokeWidth={3}
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ColumnSection({ scene, story, calendar, store }: SectionProps) {
  const index = useStoryValue(store, 'ratingGame')
  const { rating } = story
  if (!rating) return null
  const { ratings, playedAt, outcomes, opponentRatings } = rating
  const total = ratings.length
  const highest = Math.max(...ratings)
  const current = ratings[index] ?? 0
  const date = playedAt[index]
  const outcome = outcomes[index]
  const open = () => store.set({ replay: ratingReplay(rating, index, calendar) })

  const months = new Map<string, number>()
  playedAt.forEach((iso, at) => {
    const value = ratings[at]
    if (value !== undefined) months.set(calendar.monthYear(iso), value)
  })

  return (
    <SceneSheet scene={scene}>
      <div className={cx(caption, atLeft, atHead)}>
        <SceneTitle key={date ? calendar.month(date) : ''}>
          {date ? capitalize(calendar.month(date)) : 'La colonne'}
        </SceneTitle>
        <p className={cx(bodyText, fadeIn)}>
          {timeClassRating(rating.timeClass)}, tourné au tour. Une strie par partie, le rayon donne
          l’Elo. Parcours la colonne pour retrouver une partie.
        </p>
      </div>
      <RatingCurve ratings={ratings} />
      <div
        className={cx(monument, elo)}
        data-monument="column"
        data-snapshot="skip"
        aria-hidden="true"
      >
        {current}
      </div>
      <div className={cx(caption, atLeft, record, fadeIn)}>
        <p>
          <b className={strong}>{calendar.dayOr(date ?? null)}</b>
          <br />
          {outcome ? OUTCOME_LABELS[outcome] : ''} {opponentLabel(opponentRatings[index] ?? null)}
          <br />
          Partie {formatCount(index + 1)} sur {formatCount(total)}
        </p>
        {current === highest && (
          <p>
            <b className={strong}>Ton sommet.</b>
          </p>
        )}
        <button type="button" className={cx(pill, button)} onClick={open}>
          Voir la partie
        </button>
      </div>
      <MarkSlider
        label="Parties de la colonne"
        count={total}
        value={index}
        text={`Partie ${formatCount(index + 1)}, ${calendar.dayOr(date ?? null)}, ${current} Elo.`}
        onPick={ratingPick => store.set({ ratingPick })}
        onOpen={open}
      />
      <ol
        className={screenReaderOnly}
        data-snapshot="skip"
        aria-label="Elo à la fin de chaque mois"
      >
        {[...months].map(([month, value]) => (
          <li key={month}>
            {month}, {value} Elo
          </li>
        ))}
        <li>
          Au plus haut, {highest} Elo sur {plural(total, 'partie')}
        </li>
      </ol>
    </SceneSheet>
  )
}
