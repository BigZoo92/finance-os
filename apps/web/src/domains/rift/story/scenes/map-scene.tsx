import {
  RIFT_STORY_EVENT_KINDS,
  type RiftStoryDto,
  type RiftStoryEventKind,
} from '@finance-os/rift/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { useStoryStore } from '@/domains/shared/story/store'
import { EVENT_NAMES, goldPage, type MapPage, mapPage } from '../content/map'
import { CHAMPIONS, MAP_URL } from '../kit'
import { EVENT_COLORS } from '../palette'
import type { RiftStoryStore } from '../story-state'
import { GoldPanel, MinutePanel, ReachPanel } from './map-panels'
import { Chip, ReadAloud } from './parts'
import { besidePlate, frame, headline, notLow } from './styles'

const layout = css({
  color: '#fff',
  gridTemplateColumns: '21rem minmax(0, 1fr) 20rem',
  gridTemplateRows: '100%',
  gap: '0 1.5rem',
  '@media (max-width: 1200px)': { gridTemplateColumns: '16rem minmax(0, 1fr) 16rem' },
  '[data-mode=static] &': { bg: '#14112a', gridTemplateRows: 'auto' },
  '@media (max-aspect-ratio: 4/5)': {
    gridTemplateColumns: 'minmax(0, 1fr)',
    gridTemplateRows: 'auto minmax(0, 1fr) auto',
    gap: '12px',
  },
})
const text = css({
  mt: '1rem',
  fontSize: '16px',
  lineHeight: '1.42',
  fontWeight: '500',
  '@media (max-aspect-ratio: 4/5)': { mt: '0.5rem', fontSize: '14px', lineHeight: '1.35' },
})
/** A tablet sets the title on one line: the text meets the plate too. */
const tabletWords = css({
  '@media (max-aspect-ratio: 4/5) and (min-width: 600px)': {
    '[data-mode=staged] &': { pr: '14.5rem' },
  },
})
const chips = css({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '6px',
  mt: '14px',
  '@media (max-aspect-ratio: 4/5)': { mt: '8px', gap: '4px' },
})
const board = css({
  position: 'relative',
  alignSelf: 'center',
  justifySelf: 'center',
  w: 'min(100%, 76svh)',
  aspectRatio: '1',
  '& img': { display: 'block', w: 'full', h: 'full', opacity: '0.62' },
  '& canvas': { position: 'absolute', inset: '0', w: 'full', h: 'full' },
  '@media (max-aspect-ratio: 4/5)': { w: 'auto', h: 'full', maxW: '100%' },
  '[data-mode=static] &': { w: 'full', h: 'auto' },
})
const side = css({
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'flex-end',
  gap: '9px',
  '@media (max-aspect-ratio: 4/5)': { gap: '6px' },
})
function Filters({ store, page }: { readonly store: RiftStoryStore; readonly page: MapPage }) {
  const kinds = useStoryStore(store, state => state.eventKinds)
  const champion = useStoryStore(store, state => state.mapChampion)
  const toggle = (kind: RiftStoryEventKind) =>
    store.set({
      eventKinds: RIFT_STORY_EVENT_KINDS.filter(item =>
        item === kind ? !kinds.includes(item) : kinds.includes(item)
      ),
    })
  /** Another champion tells its games from the first minute. */
  const choose = (id: number | null) =>
    store.set({ mapChampion: id, minute: 0, isMinuteRunning: true })
  return (
    <>
      <div className={chips} role="group" aria-label="Événements">
        {RIFT_STORY_EVENT_KINDS.map(kind => (
          <Chip
            key={kind}
            color={EVENT_COLORS[kind]}
            isPressed={kinds.includes(kind)}
            onClick={() => toggle(kind)}
          >
            {EVENT_NAMES[kind]}
          </Chip>
        ))}
      </div>
      {page.champions.length > 1 ? (
        <div className={cx(chips, notLow)} role="group" aria-label="Champion">
          <Chip isPressed={champion === null} onClick={() => choose(null)}>
            Tous
          </Chip>
          {page.champions.map(({ id, name, color }) => (
            <Chip key={id} color={color} isPressed={champion === id} onClick={() => choose(id)}>
              {name}
            </Chip>
          ))}
        </div>
      ) : null}
    </>
  )
}

const hoverOnly = css({ '@media (pointer: coarse)': { display: 'none' } })
const touchOnly = css({ '@media (pointer: fine)': { display: 'none' } })

function FightWords({ store, page }: { readonly store: RiftStoryStore; readonly page: MapPage }) {
  return (
    <div>
      <h2 className={cx(headline, besidePlate)} data-size="small">
        {page.title}
      </h2>
      <p className={cx(text, tabletWords, notLow)}>
        {page.text} <span className={hoverOnly}>Survole la carte pour compter.</span>
        <span className={touchOnly}>Touche la carte pour compter.</span>
      </p>
      <Filters store={store} page={page} />
      <ReadAloud>
        {page.zones.length > 0
          ? `Morts avant la quatorzième minute. ${page.zones.join(', ')}.`
          : 'Aucune mort avant la quatorzième minute.'}
      </ReadAloud>
    </div>
  )
}

function ReachWords({ store }: { readonly store: RiftStoryStore }) {
  const champion = useStoryStore(store, state => state.reachChampion)
  return (
    <div>
      <h2 className={cx(headline, besidePlate)} data-size="small">
        Tes parties n’ont pas encore parlé
      </h2>
      <p className={text}>
        Tes éliminations et tes morts se poseront ici dès que tes parties seront lues. D’ici là, la
        carte montre jusqu’où portent les sorts officiels.
      </p>
      <div className={chips} role="group" aria-label="Champion">
        {CHAMPIONS.map(({ key, name, index, tone }) => (
          <Chip
            key={key}
            color={tone.accent}
            isPressed={champion === index}
            onClick={() => store.set({ reachChampion: index })}
          >
            {name}
          </Chip>
        ))}
      </div>
    </div>
  )
}

export function MapScene({
  story,
  store,
}: {
  readonly story: RiftStoryDto
  readonly store: RiftStoryStore
}) {
  const page = mapPage(story)
  const gold = page ? goldPage(story) : null
  return (
    <div className={cx(frame, layout)}>
      {page ? <FightWords store={store} page={page} /> : <ReachWords store={store} />}
      <div className={board}>
        <img alt="Carte de la Faille de l’invocateur" src={MAP_URL} />
        <canvas data-hook="map" aria-hidden="true" />
      </div>
      <div className={side}>
        {page ? <MinutePanel store={store} last={page.lastMinute} /> : <ReachPanel store={store} />}
        {gold ? <GoldPanel story={story} store={store} gold={gold} /> : null}
      </div>
    </div>
  )
}
