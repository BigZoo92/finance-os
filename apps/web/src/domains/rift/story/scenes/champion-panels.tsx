import { css, cx } from '@finance-os/styled-system/css'
import { type CSSProperties, useState } from 'react'
import { useStoryStore } from '@/domains/shared/story/store'
import { officialTiles } from '../content/board'
import type { CastBar, ChampionPage, Insight } from '../content/champion'
import { formatNumber } from '../format'
import type { Champion } from '../kit'
import type { RiftStoryStore } from '../story-state'
import { LevelSlider } from './bars'
import { ChampionPower, UltimateButton } from './champion-powers'
import { GameStrip } from './game-strip'
import { orderStyle, Panel, ReadAloud, RuledTitle, Tiles } from './parts'
import { arriving, focusRing, live, notLow, poster } from './styles'

const column = css({
  gridColumn: '2',
  gridRow: '1 / -1',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'flex-end',
  gap: '9px',
  minH: '0',
  pt: '3.5rem',
  '@media (max-aspect-ratio: 4/5)': { gridColumn: '1', gridRow: '3', pt: '0', gap: '6px' },
})
/** Panels a phone, or a short screen, leaves out: the figures stay on the board. */
const roomy = css({
  '@media (max-aspect-ratio: 4/5)': { '[data-mode=staged] &': { display: 'none' } },
})
const tallest = css({
  '@media (max-height: 940px)': { '[data-mode=staged] &': { display: 'none' } },
})
const tall = css({
  '@media (max-height: 840px)': { '[data-mode=staged] &': { display: 'none' } },
})
const compact = css({
  '@media (max-height: 800px)': { '[data-mode=staged] &': { display: 'none' } },
})
const notShort = css({
  '@media (max-height: 700px)': {
    '[data-mode=staged] &': { display: 'none' },
  },
})

const barRow = css({ display: 'flex', alignItems: 'flex-end', gap: '5px' })
const barCell = css({ flex: '1', fontSize: '19px', lineHeight: '1', fontStretch: '70%' })
const barFill = css({
  display: 'block',
  mt: '4px',
  h: 'calc(var(--share) * 52px)',
  bg: 'var(--tone-second)',
  '@media (max-aspect-ratio: 4/5)': { h: 'calc(var(--share) * 34px)' },
})

function Bars({
  bars,
}: {
  readonly bars: readonly { readonly key: string; readonly value: string; readonly share: number }[]
}) {
  return (
    <div className={barRow}>
      {bars.map(({ key, value, share }) => (
        <div key={key} className={cx(poster, barCell)}>
          {value}
          <span className={barFill} style={{ '--share': share.toFixed(3) } as CSSProperties} />
        </div>
      ))}
    </div>
  )
}

const icons = css({ display: 'flex', gap: '5px', mt: '5px', '& > *': { flex: '1' } })
const castIcon = css({ '& img': { display: 'block', w: '22px', h: '22px' } })

function CastsPanel({ casts }: { readonly casts: readonly CastBar[] }) {
  return (
    <Panel paper="white" order={1} className={notShort}>
      <RuledTitle note="par partie">Tes sorts</RuledTitle>
      <Bars bars={casts.map(({ spell, value, share }) => ({ key: spell, value, share }))} />
      <div className={icons}>
        {casts.map(({ spell, icon }) => (
          <span key={spell} className={castIcon}>
            <img alt={spell} title={spell} src={icon} />
          </span>
        ))}
      </div>
    </Panel>
  )
}

const spellRow = css({ display: 'flex', alignItems: 'center', gap: '4px', mt: '5px' })
const reach = css({ ml: 'auto', fontSize: '14px', fontWeight: '700' })
const spellIcon = css({
  display: 'grid',
  placeItems: 'center',
  w: '44px',
  minH: '44px',
  cursor: 'pointer',
  opacity: '0.55',
  _hover: { opacity: '1' },
  '&[aria-pressed=true]': { opacity: '1', boxShadow: 'inset 0 -3px var(--tone-second)' },
  '& img': { display: 'block', w: '30px', h: '30px' },
})

/** Official cooldown per rank of one spell, the champion's signature first. */
function SpellPanel({ champion }: { readonly champion: Champion }) {
  const [slot, setSlot] = useState(champion.signatureSpell)
  const spell = champion.spells[slot]
  if (!spell) return null
  const longest = Math.max(...spell.cooldowns)
  return (
    <Panel paper="white" order={2} className={notShort}>
      <RuledTitle note="attente en secondes">{spell.name}</RuledTitle>
      <Bars
        bars={spell.cooldowns.map((seconds, rank) => ({
          key: `${spell.name}-${rank}`,
          value: formatNumber(seconds, 2),
          share: seconds / longest,
        }))}
      />
      <div className={spellRow} role="group" aria-label={`Sorts de ${champion.name}`}>
        {champion.spells.map(({ name, icon }, index) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={index === slot}
            className={cx(spellIcon, live, focusRing)}
            onClick={() => setSlot(index)}
          >
            <img alt="" src={icon} />
          </button>
        ))}
        <p className={reach}>
          {spell.reach === null ? 'Sur soi' : `Portée ${formatNumber(spell.reach, 0)}`}
        </p>
      </div>
    </Panel>
  )
}

function OfficialPanels({
  champion,
  store,
}: {
  readonly champion: Champion
  readonly store: RiftStoryStore
}) {
  const level = useStoryStore(store, state => state.level)
  return (
    <>
      <div className={cx(arriving, roomy, tallest)} style={orderStyle(1)}>
        <Tiles figures={officialTiles(champion, level)} />
      </div>
      <Panel paper="white" order={1} className={cx(roomy, compact)}>
        <RuledTitle note={`${formatNumber(champion.healthAt(level), 0)} points de vie`}>
          Niveau {level}
        </RuledTitle>
        <LevelSlider
          champion={champion}
          level={level}
          onChange={next => store.set({ level: next })}
          className={css({ '& > div': { h: '44px' } })}
        />
      </Panel>
      <SpellPanel champion={champion} />
    </>
  )
}

const insightTitle = css({
  mb: '8px',
  fontSize: '31px',
  lineHeight: '0.93',
  fontStretch: '88%',
  letterSpacing: '-0.02em',
  color: 'var(--tone)',
  textWrap: 'balance',
  '@media (max-aspect-ratio: 4/5)': { fontSize: '25px', mb: '5px' },
})
const insightText = css({
  fontSize: '15px',
  lineHeight: '1.38',
  fontWeight: '500',
  '@media (max-aspect-ratio: 4/5)': { fontSize: '14px' },
})

function InsightPanel({ kicker, title, text }: Insight) {
  return (
    <Panel paper="ink" order={3} className={notLow}>
      <RuledTitle>{kicker}</RuledTitle>
      <p className={cx(poster, insightTitle)}>{title}</p>
      <p className={insightText}>{text}</p>
    </Panel>
  )
}

export function ChampionPanels({
  champion,
  page: { record, insight },
  store,
}: {
  readonly champion: Champion
  readonly page: ChampionPage
  readonly store: RiftStoryStore
}) {
  return (
    <div className={column}>
      <ChampionPower champion={champion} store={store} />
      {record ? (
        <>
          <div className={cx(arriving, roomy, compact)} style={orderStyle(1)}>
            <Tiles figures={record.tiles} />
          </div>
          {record.casts ? <CastsPanel casts={record.casts} /> : null}
          {/* Qiyana's games already turn inside her ring. */}
          {record.recent.length > 0 && champion.key !== 'qiyana' ? (
            <Panel paper="white" order={2} className={cx(roomy, tall)}>
              <RuledTitle note="gagnées en haut">
                Tes {record.recent.length} dernières parties
              </RuledTitle>
              <GameStrip champion={champion} games={record.recent} />
            </Panel>
          ) : record.recent.length === 0 ? null : (
            <ReadAloud>{record.recent.map(({ label }) => label).join('. ')}</ReadAloud>
          )}
        </>
      ) : (
        <OfficialPanels champion={champion} store={store} />
      )}
      <InsightPanel {...insight} />
      {champion.key === 'qiyana' ? <UltimateButton champion={champion} store={store} /> : null}
    </div>
  )
}
