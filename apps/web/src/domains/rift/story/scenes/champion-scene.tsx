import { css, cx } from '@finance-os/styled-system/css'
import { useStoryStore } from '@/domains/shared/story/store'
import type { ChampionPage } from '../content/champion'
import type { Champion } from '../kit'
import { toneStyle } from '../palette'
import type { RiftStoryStore } from '../story-state'
import { ChampionName } from './champion-names'
import { ChampionPanels } from './champion-panels'
import { focusRing, frame, live } from './styles'

const layout = css({
  // Keeps the splash above the paper of the stage.
  isolation: 'isolate',
  gridTemplateColumns: '1fr 20rem',
  gridTemplateRows: 'auto 1fr',
  '@media (max-width: 1080px)': { gridTemplateColumns: '1fr 17rem' },
  '@media (max-aspect-ratio: 4/5)': {
    gridTemplateColumns: '1fr',
    gridTemplateRows: 'auto 1fr auto',
  },
})
/** Splash of the page without WebGL. */
const backdrop = css({
  position: 'absolute',
  inset: '0',
  zIndex: '-1',
  bg: '#0b0a0c',
  '[data-mode=staged] &': { display: 'none' },
  '& img': { w: 'full', h: 'full', objectFit: 'cover', opacity: '0.85' },
})
const wardrobe = css({
  position: 'relative',
  zIndex: '1',
  gridColumn: '1',
  gridRow: '1',
  justifySelf: 'start',
})
const skins = css({ display: 'flex', gap: '6px' })
const skin = css({
  color: '#fff',
  w: '62px',
  aspectRatio: '3 / 4',
  opacity: '0.75',
  cursor: 'pointer',
  clipPath: 'polygon(0 0, 76% 0, 100% 16%, 100% 100%, 0 100%)',
  transitionProperty: 'opacity',
  transitionDuration: 'normal',
  transitionTimingFunction: 'outQuart',
  _hover: { opacity: '1' },
  '&[aria-pressed=true]': { opacity: '1', borderBottom: '7px solid var(--tone)' },
  '& img': { display: 'block', w: 'full', h: 'full', objectFit: 'cover' },
  '@media (max-aspect-ratio: 4/5)': { w: '46px' },
})
const skinName = css({
  display: 'inline-block',
  mt: '8px',
  px: '10px',
  py: '5px',
  bg: '#0b0a0c',
  color: '#fff',
  fontSize: '14px',
  lineHeight: '1.42',
  fontWeight: '700',
})

function Wardrobe({
  champion,
  store,
}: {
  readonly champion: Champion
  readonly store: RiftStoryStore
}) {
  const chosen = useStoryStore(store, state => state.skins[champion.index] ?? 0)
  const choose = (index: number) =>
    store.set({
      skins: store.get().skins.map((skin, at) => (at === champion.index ? index : skin)),
    })
  return (
    <div className={wardrobe}>
      <div className={skins} role="group" aria-label={`Tenues de ${champion.name}`}>
        {champion.skins.map(({ name, thumb }, index) => (
          <button
            key={name}
            type="button"
            aria-pressed={index === chosen}
            aria-label={name}
            className={cx(skin, live, focusRing)}
            onClick={() => choose(index)}
          >
            <img alt="" src={thumb} />
          </button>
        ))}
      </div>
      <p className={skinName}>{champion.skins[chosen]?.name}</p>
    </div>
  )
}

/** One champion: the splash belongs to the engine, everything readable is here. */
export function ChampionScene({
  champion,
  page,
  store,
}: {
  readonly champion: Champion
  readonly page: ChampionPage
  readonly store: RiftStoryStore
}) {
  const chosen = useStoryStore(store, state => state.skins[champion.index] ?? 0)
  return (
    <div className={cx(frame, layout)} style={toneStyle(champion.tone)}>
      <div className={backdrop}>
        <img
          alt=""
          loading="lazy"
          src={champion.skins[chosen]?.splash}
          style={{
            objectPosition: `${(champion.skins[chosen]?.focus[0] ?? 0.5) * 100}% ${(champion.skins[chosen]?.focus[1] ?? 0.5) * 100}%`,
          }}
        />
      </div>
      <ChampionName champion={champion} marks={page.record?.recent ?? []} store={store} />
      <Wardrobe champion={champion} store={store} />
      <ChampionPanels champion={champion} page={page} store={store} />
    </div>
  )
}
