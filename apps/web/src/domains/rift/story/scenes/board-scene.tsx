import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { useStoryStore } from '@/domains/shared/story/store'
import {
  type BoardOfficial,
  type BoardRecord,
  boardDuels,
  boardPage,
  championRows,
  healthRows,
  officialTiles,
  profileRows,
  roleRows,
  tickerItems,
  weekdayBars,
} from '../content/board'
import { formatNumber } from '../format'
import { championAt } from '../kit'
import type { RiftStoryStore } from '../story-state'
import { DotRows, LevelSlider, RankedRows, RecentGames, Weekdays } from './bars'
import { ChampionCards } from './champion-cards'
import { RollingNumber, RuledTitle, Tiles } from './parts'
import { SpellList } from './spell-list'
import { frame, poster } from './styles'
import { Ticker } from './ticker'

const layout = css({
  gridTemplateColumns: '21.5rem minmax(0, 1fr) 21.5rem',
  gridTemplateRows: '100%',
  '@media (max-width: 1120px)': { gridTemplateColumns: '16.5rem minmax(0, 1fr) 16.5rem' },
  '@media (max-width: 900px)': { gridTemplateColumns: '14rem minmax(0, 1fr) 14rem' },
  '[data-mode=static] &': {
    bg: '#f5f4ef',
    minH: 'auto',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gridTemplateRows: 'auto',
    alignItems: 'start',
    gap: '10',
  },
  '@media (max-aspect-ratio: 4/5)': {
    gridTemplateColumns: 'minmax(0, 1fr)',
    gridTemplateRows: 'auto 1fr auto',
    '[data-mode=static] &': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
})
const column = css({
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  gap: '12px',
  minH: '0',
})
const leftColumn = css({
  '@media (max-aspect-ratio: 4/5)': {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    alignItems: 'start',
  },
})
/** The chapter plate floats over the top of this column. */
const rightColumn = css({
  gridColumn: '3',
  pt: '3.75rem',
  '[data-mode=static] &': { gridColumn: 'auto', pt: '0', gap: '8' },
  '@media (max-aspect-ratio: 4/5)': {
    gridColumn: '1',
    pt: '0',
    justifyContent: 'flex-end',
    pb: '14px',
  },
})
const cards = css({
  gridColumn: '2',
  gridRow: '1',
  alignSelf: 'end',
  justifySelf: 'center',
  '[data-mode=static] &': { gridColumn: '1 / -1', gridRow: 'auto' },
  '@media (max-aspect-ratio: 4/5)': { gridColumn: '1', gridRow: '3' },
})
const bigFigure = css({
  display: 'flex',
  fontSize: 'clamp(54px, 5.6vw, 88px)',
  lineHeight: '0.82',
  fontStretch: '62%',
  letterSpacing: '-0.02em',
  fontVariantNumeric: 'tabular-nums',
  '@media (max-aspect-ratio: 4/5)': { fontSize: '50px' },
})
const caption = css({
  mt: '9px',
  fontSize: '14px',
  lineHeight: '1.42',
  fontWeight: '700',
  '@media (max-aspect-ratio: 4/5)': { maxW: 'none', fontSize: '13px' },
})
/** Only the essential fits beside the globe on a phone, and on a short screen. */
const roomy = css({
  '@media (max-aspect-ratio: 4/5), (max-height: 520px)': {
    '[data-mode=staged] &': { display: 'none' },
  },
})
const tall = css({
  '@media (max-height: 800px)': { '[data-mode=staged] &': { display: 'none' } },
})
const phoneRows = css({
  '@media (max-aspect-ratio: 4/5)': {
    '& > li:nth-child(n + 5)': { '[data-mode=staged] &': { display: 'none' } },
  },
  '@media (max-aspect-ratio: 4/5) and (max-height: 740px), (max-height: 520px)': {
    '& > li:nth-child(n + 3)': { '[data-mode=staged] &': { display: 'none' } },
  },
})

function RecordColumn({ page }: { readonly page: BoardRecord }) {
  return (
    <>
      <h2>
        <span className={cx(poster, bigFigure)}>
          <RollingNumber>{page.games}</RollingNumber>
        </span>
        <span className={cx(caption, css({ display: 'block' }))}>{page.caption}</span>
      </h2>
      <Tiles figures={page.tiles} className={roomy} />
      <div className={roomy}>
        <RuledTitle note="gagnées en couleur">
          {page.recent.length > 1 ? `Les ${page.recent.length} dernières` : 'La dernière'}
        </RuledTitle>
        <RecentGames games={page.recent} color={page.recentTone?.accent} />
      </div>
    </>
  )
}

function OfficialColumn({
  page: { champion, note },
  store,
}: {
  readonly page: BoardOfficial
  readonly store: RiftStoryStore
}) {
  const level = useStoryStore(store, state => state.level)
  return (
    <>
      <h2>
        <span className={cx(poster, bigFigure)}>
          <RollingNumber>{formatNumber(champion.healthAt(level), 0)}</RollingNumber>
        </span>
        <span className={cx(caption, css({ display: 'block' }))}>
          points de vie de {champion.name} au niveau {level}. {note}
        </span>
      </h2>
      <Tiles figures={officialTiles(champion, level)} className={roomy} />
      <div className={roomy}>
        <RuledTitle note="glisse pour monter">Niveau {level}</RuledTitle>
        <LevelSlider
          champion={champion}
          level={level}
          onChange={next => store.set({ level: next })}
        />
      </div>
    </>
  )
}

function RecordDetails({
  story,
  pick,
}: {
  readonly story: RiftStoryDto
  readonly pick: number | null
}) {
  const roles = roleRows(story)
  const duels = boardDuels(story, pick)
  const isOfficial = pick !== null && !story.signature[pick]?.record
  return (
    <>
      <div className={roomy}>
        <RuledTitle note="victoires">Ta semaine</RuledTitle>
        <Weekdays days={weekdayBars(story)} />
      </div>
      <div>
        <RuledTitle note="gagnées">Tes champions</RuledTitle>
        <RankedRows rows={championRows(story)} className={phoneRows} />
      </div>
      {roles.length > 0 ? (
        <div className={roomy}>
          <RuledTitle note="victoires sur dix">Tes postes</RuledTitle>
          <DotRows rows={roles} />
        </div>
      ) : null}
      {isOfficial ? (
        <div className={cx(roomy, tall)}>
          <SpellList champion={championAt(pick)} />
        </div>
      ) : duels.length > 0 ? (
        <div className={cx(roomy, tall)}>
          <RuledTitle note="gagnées">Face à toi</RuledTitle>
          <DotRows rows={duels} />
        </div>
      ) : null}
    </>
  )
}

function OfficialDetails({
  store,
  pick,
}: {
  readonly store: RiftStoryStore
  readonly pick: number
}) {
  const level = useStoryStore(store, state => state.level)
  const champion = championAt(pick)
  return (
    <>
      <div>
        <RuledTitle note={`niveau ${level}`}>Points de vie</RuledTitle>
        <RankedRows rows={healthRows(level)} className={phoneRows} />
      </div>
      <div className={roomy}>
        <RuledTitle note="sur dix">Profil de {champion.name}</RuledTitle>
        <DotRows rows={profileRows(champion)} />
      </div>
      <div className={roomy}>
        <SpellList champion={champion} />
      </div>
    </>
  )
}

/** Everything follows the card picked under the globe. */
export function BoardScene({
  story,
  store,
}: {
  readonly story: RiftStoryDto
  readonly store: RiftStoryStore
}) {
  const pick = useStoryStore(store, state => state.pick)
  const page = boardPage(story, pick)
  return (
    <div className={cx(frame, layout)}>
      <div className={cx(column, leftColumn)}>
        {page.kind === 'record' ? (
          <RecordColumn page={page} />
        ) : (
          <OfficialColumn page={page} store={store} />
        )}
        <Ticker items={tickerItems(story)} className={roomy} />
      </div>
      <div className={cx(column, rightColumn)}>
        {story.record ? (
          <RecordDetails story={story} pick={pick} />
        ) : (
          <OfficialDetails store={store} pick={pick ?? 0} />
        )}
      </div>
      <ChampionCards store={store} canClear={story.record !== null} className={cards} />
    </div>
  )
}
