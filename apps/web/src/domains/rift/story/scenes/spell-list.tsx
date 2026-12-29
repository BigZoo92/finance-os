import { css } from '@finance-os/styled-system/css'
import { formatNumber } from '../format'
import type { Champion, Spell } from '../kit'
import { RuledTitle } from './parts'

const row = css({
  display: 'grid',
  gridTemplateColumns: '26px 1fr auto',
  alignItems: 'center',
  gap: '10px',
  mt: '5px',
  fontSize: '14px',
  lineHeight: '1.42',
  fontWeight: '700',
  '& img': { display: 'block', w: '26px', h: '26px' },
})

const cooldownRange = ({ cooldowns }: Spell) => {
  const first = cooldowns[0] ?? 0
  const last = cooldowns.at(-1) ?? first
  return first === last
    ? `${formatNumber(first, 2)} s`
    : `${formatNumber(first, 2)} à ${formatNumber(last, 2)} s`
}

/** The four official spells, with their cooldown or how far they reach. */
export function SpellList({
  champion,
  figure = 'cooldown',
}: {
  readonly champion: Champion
  readonly figure?: 'cooldown' | 'reach'
}) {
  return (
    <>
      <RuledTitle note={figure === 'cooldown' ? 'attente par rang' : 'portée en unités'}>
        Sorts de {champion.name}
      </RuledTitle>
      <ul>
        {champion.spells.map(spell => (
          <li key={spell.name} className={row}>
            <img alt="" src={spell.icon} />
            <span>{spell.name}</span>
            <span>
              {figure === 'cooldown'
                ? cooldownRange(spell)
                : spell.reach === null
                  ? 'sur soi'
                  : formatNumber(spell.reach, 0)}
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}
