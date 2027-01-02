import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { useStoryStore } from '@/domains/shared/story/store'
import { type GoldPage, goldSentence } from '../content/map'
import { formatCount } from '../format'
import { championAt } from '../kit'
import { EVENT_COLORS } from '../palette'
import type { RiftStoryStore } from '../story-state'
import { Panel, RuledTitle } from './parts'
import { SpellList } from './spell-list'
import { focusRing, live, notLow } from './styles'

/** Panels beside the map: the minute, the gold lead, or the reach of the official spells. */

const slider = css({
  display: 'block',
  w: 'full',
  h: '24px',
  accentColor: '#c18cf6',
  touchAction: 'pan-y',
  '@media (pointer: coarse)': { h: '44px' },
})
const minuteFigure = css({ fontWeight: '700', fontVariantNumeric: 'tabular-nums' })

const chart = css({
  display: 'block',
  w: 'full',
  '@media (max-aspect-ratio: 4/5), (max-height: 640px)': {
    '[data-mode=staged] &': { display: 'none' },
  },
})
/** A small phone keeps its height for the map. */
const notShortPhone = css({
  '@media (max-aspect-ratio: 4/5) and (max-height: 740px)': {
    '[data-mode=staged] &': { display: 'none' },
  },
})
const samples = css({ mt: '1', fontSize: '13px', color: '#d6d2e4' })

export function MinutePanel({
  store,
  last,
}: {
  readonly store: RiftStoryStore
  readonly last: number
}) {
  const minute = useStoryStore(store, state => state.minute)
  return (
    <Panel paper="ink" order={0}>
      <RuledTitle note={<span className={minuteFigure}>{minute}</span>}>Minute</RuledTitle>
      <input
        type="range"
        min={0}
        max={last}
        value={minute}
        aria-label="Minute"
        className={cx(slider, live, focusRing)}
        onChange={event =>
          store.set({ minute: event.currentTarget.valueAsNumber, isMinuteRunning: false })
        }
      />
    </Panel>
  )
}

export function GoldPanel({
  story,
  store,
  gold,
}: {
  readonly story: RiftStoryDto
  readonly store: RiftStoryStore
  readonly gold: GoldPage
}) {
  const minute = useStoryStore(store, state => state.minute)
  const x = Math.min(story.gold.wins.length - 1, minute) * 10
  return (
    <Panel paper="ink" order={1} className={cx(notLow, notShortPhone)}>
      <RuledTitle>Or face à ton adversaire direct</RuledTitle>
      <svg viewBox="0 0 300 120" className={chart} aria-hidden="true">
        <path d="M0 60H300" stroke="#ffffff55" strokeWidth="1" />
        <path d={gold.wins} fill="none" stroke={EVENT_COLORS.kill} strokeWidth="3" />
        <path d={gold.losses} fill="none" stroke={EVENT_COLORS.death} strokeWidth="3" />
        <path d={`M${x} 0V120`} stroke="#fff" strokeWidth="1.5" />
      </svg>
      <p className={css({ fontSize: '15px', lineHeight: '1.38' })}>{goldSentence(story, minute)}</p>
      <p className={samples}>Sur {gold.samples}</p>
    </Panel>
  )
}

export function ReachPanel({ store }: { readonly store: RiftStoryStore }) {
  const champion = championAt(useStoryStore(store, state => state.reachChampion))
  const seconds = useStoryStore(store, state => state.walkSeconds)
  return (
    <Panel paper="ink" order={0}>
      <SpellList champion={champion} figure="reach" />
      {seconds > 0 ? (
        <p className={css({ mt: '12px', fontSize: '15px', lineHeight: '1.38' })}>
          {formatCount(seconds, 'seconde')} à pied depuis la fontaine, en ligne droite et sans
          bottes.
        </p>
      ) : null}
    </Panel>
  )
}
