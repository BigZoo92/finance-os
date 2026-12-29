import { css, cx } from '@finance-os/styled-system/css'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { useStoryStore } from '@/domains/shared/story/store'
import type { Champion } from '../kit'
import type { RiftStoryStore } from '../story-state'
import { ELEMENTS } from './champion-names'
import { orderStyle, Pips, ReadAloud, RollingNumber } from './parts'
import { arriving, engineOnly, focusRing, live, poster } from './styles'

/** The power of each champion, on the page with a gesture or here with a button. */

const toy = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '8px',
  w: 'full',
  px: '14px',
  py: '11px',
  bg: 'var(--tone)',
  color: 'var(--tone-ink)',
  fontSize: '15px',
  lineHeight: '1.42',
  fontWeight: '700',
  textAlign: 'left',
  cursor: 'pointer',
  userSelect: 'none',
  clipPath: 'polygon(0 0, 100% 0, 100% 62%, calc(100% - 14px) 100%, 0 100%)',
  '& strong': { display: 'block', fontWeight: '700' },
})
const count = css({
  fontSize: '40px',
  lineHeight: '0.8',
  fontStretch: '70%',
  fontVariantNumeric: 'tabular-nums',
})

interface PowerProps {
  readonly store: RiftStoryStore
}

function PowerLabel({
  name,
  children,
}: {
  readonly name: string | undefined
  readonly children: ReactNode
}) {
  return (
    <span>
      <strong>{name}</strong>
      {children}
    </span>
  )
}

const power = cx(toy, arriving, engineOnly, live, focusRing)

function CounterStrike({ store, spell }: PowerProps & { readonly spell: string | undefined }) {
  const waves = useStoryStore(store, state => state.waves)
  const hold = (isCharging: boolean) => store.set({ isCharging })
  const holdKey = (isCharging: boolean) => (event: KeyboardEvent) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    hold(isCharging)
  }
  return (
    <button
      type="button"
      className={power}
      onPointerDown={() => hold(true)}
      onPointerUp={() => hold(false)}
      onPointerLeave={() => hold(false)}
      onPointerCancel={() => hold(false)}
      onKeyDown={holdKey(true)}
      onKeyUp={holdKey(false)}
      onBlur={() => hold(false)}
      onContextMenu={event => event.preventDefault()}
    >
      <PowerLabel name={spell}>Maintiens, puis relâche</PowerLabel>
      <span className={cx(poster, count)}>
        <RollingNumber>{String(waves)}</RollingNumber>
      </span>
    </button>
  )
}

function ScissorCuts({ store }: PowerProps) {
  const cuts = useStoryStore(store, state => state.cuts)
  return (
    <button
      type="button"
      className={power}
      onClick={() => store.set({ cutRequests: store.get().cutRequests + 1 })}
    >
      <PowerLabel name="Coupe l’image">Glisse d’un bord à l’autre</PowerLabel>
      <Pips filled={cuts} />
      <ReadAloud>{cuts} sur 6</ReadAloud>
    </button>
  )
}

function VenomSpots({ store, spell }: PowerProps & { readonly spell: string }) {
  const spots = useStoryStore(store, state => state.spots)
  return (
    <button
      type="button"
      className={power}
      onClick={() => store.set({ spotRequests: store.get().spotRequests + 1 })}
    >
      <PowerLabel name={spell}>Appuie pour empoisonner</PowerLabel>
      <Pips filled={spots} />
      <ReadAloud>{spots} sur 6</ReadAloud>
    </button>
  )
}

const elements = css({ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' })
const element = css({
  minH: '45px',
  px: '11px',
  py: '12px',
  color: '#0b0a0c',
  fontSize: '15px',
  lineHeight: '1.42',
  fontWeight: '700',
  textAlign: 'left',
  cursor: 'pointer',
  clipPath: 'polygon(0 0, 100% 0, 100% 62%, calc(100% - 11px) 100%, 0 100%)',
  bg: 'var(--element)',
  '&[aria-pressed=true]': { bg: '#fff', borderBottom: '6px solid var(--element)', pb: '6px' },
})

function ElementChoice({ store }: PowerProps) {
  const chosen = useStoryStore(store, state => state.element)
  return (
    <div
      className={cx(elements, arriving, engineOnly)}
      role="group"
      aria-label="Élément de l’anneau"
    >
      {ELEMENTS.map(({ name, color }, index) => (
        <button
          key={name}
          type="button"
          aria-pressed={index === chosen}
          className={cx(element, live, focusRing)}
          style={{ '--element': color } as CSSProperties}
          onClick={() => store.set({ element: index })}
        >
          {name}
        </button>
      ))}
    </div>
  )
}

const ultimate = css({
  minH: '44px',
  px: '14px',
  py: '10px',
  bg: '#fff',
  color: '#0b0a0c',
  fontSize: '16px',
  lineHeight: '1.42',
  fontWeight: '700',
  textAlign: 'left',
  cursor: 'pointer',
})

export function UltimateButton({ store, champion }: PowerProps & { readonly champion: Champion }) {
  return (
    <button
      type="button"
      className={cx(ultimate, arriving, engineOnly, live, focusRing)}
      style={orderStyle(4)}
      onClick={() => store.set({ ultimateRequests: store.get().ultimateRequests + 1 })}
    >
      Lancer {champion.spells[3]?.name}
    </button>
  )
}

export function ChampionPower({ store, champion }: PowerProps & { readonly champion: Champion }) {
  switch (champion.key) {
    case 'jax':
      return <CounterStrike store={store} spell={champion.spells[2]?.name} />
    case 'gwen':
      return <ScissorCuts store={store} />
    case 'qiyana':
      return <ElementChoice store={store} />
    case 'twitch':
      return <VenomSpots store={store} spell={champion.passive} />
  }
}
