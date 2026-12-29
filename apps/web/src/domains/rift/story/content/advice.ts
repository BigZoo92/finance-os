import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { typeset } from '../format'
import { CHAMPIONS } from '../kit'
import { type Tone, toneAt } from '../palette'

export interface AdviceCard {
  readonly key: string
  readonly badge: string
  /** Null for an official tip, which shows the spell it talks about. */
  readonly figure: string | null
  readonly icon: string | null
  readonly title: string
  readonly text: string
  readonly tone: Tone
}

/** The player's own advice first, completed to four cards with Riot's tips. */
export const adviceCards = ({ advice }: RiftStoryDto): readonly AdviceCard[] => {
  const own = advice.map(({ id, title, figure, detail, confidence }, index) => ({
    key: id,
    badge: confidence === 'solid' ? 'Solide' : 'À confirmer',
    figure: typeset(figure),
    icon: null,
    title: typeset(title),
    text: typeset(detail),
    tone: toneAt(index),
  }))
  const official = CHAMPIONS.slice(own.length).map(
    ({ key, name, advice: tip, spells, signatureSpell, tone }) => ({
      key,
      badge: `Conseil officiel, ${name}`,
      figure: null,
      icon: spells[signatureSpell]?.icon ?? null,
      title: tip.title,
      text: tip.text,
      tone,
    })
  )
  return [...own, ...official]
}

export const adviceTitle = ({ advice }: RiftStoryDto) =>
  advice.length > 0 ? 'Ce que tes parties conseillent' : 'Quatre choses à retenir'
