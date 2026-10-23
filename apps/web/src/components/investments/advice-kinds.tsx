/**
 * Advice by kind — the decision's recommendations sorted by what they rest on: household rules
 * (deterministic), experimental model suggestions, prospectively validated strategies and
 * abstentions. A kind with nothing in it says so, so its absence is read, not guessed.
 */
import type {
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Status } from '@finance-os/ui/components'
import { useId } from 'react'
import {
  ADVICE_KIND_ORDER,
  ADVICE_KIND_VIEW,
  type AdviceKind,
  abstentionReasonLabel,
  adviceByKind,
} from '@/features/intelligence/advice'
import { ACTION_LABEL } from '@/features/intelligence/labels'
import { dividedList, mutedText, sectionTitle } from './decision-styles'
import { GainRange } from './gain-range'

const grid = css({
  mt: '4',
  display: 'grid',
  gap: '6',
  md: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
})

const kindBlock = css({
  minW: '0',
  borderLeftWidth: '2px',
  borderColor: 'border',
  pl: '4',
})

const EMPTY: Record<AdviceKind, string> = {
  household: 'Aucune action de règle du foyer ce mois-ci.',
  model: 'Aucune suggestion issue des simulations ce mois-ci.',
  promoted:
    'Aucune stratégie validée prospectivement : aucun conseil ne repose sur une stratégie promue.',
  abstention: 'Aucune abstention : chaque option chiffrée a été tranchée.',
}

function AdviceLine({ recommendation }: { recommendation: RecommendationViewDto }) {
  const abstaining = recommendation.action === 'ABSTAIN'
  return (
    <li>
      <styled.div py="2.5" display="flex" flexDirection="column" gap="1">
        <styled.span display="flex" flexWrap="wrap" alignItems="center" gap="2">
          <Badge variant="outline">{ACTION_LABEL[recommendation.action]}</Badge>
          {recommendation.instrument ? (
            <styled.span textStyle="xs" color="muted.foreground">
              {recommendation.instrument.name}
            </styled.span>
          ) : null}
        </styled.span>
        <styled.span textStyle="sm" lineHeight="relaxed" color="foreground">
          {recommendation.summary}
        </styled.span>
        {abstaining || recommendation.abstentionCode ? (
          <styled.span textStyle="xs" color="muted.foreground">
            Raison : {abstentionReasonLabel(recommendation.abstentionCode)}
          </styled.span>
        ) : (
          <GainRange recommendation={recommendation} compact />
        )}
      </styled.div>
    </li>
  )
}

function KindBlock({ kind, items }: { kind: AdviceKind; items: RecommendationViewDto[] }) {
  const titleId = useId()
  const view = ADVICE_KIND_VIEW[kind]
  return (
    <section aria-labelledby={titleId} className={kindBlock} data-advice-kind={kind}>
      <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
        <styled.h3 id={titleId} textStyle="md" fontWeight="semibold" color="foreground">
          {view.label}
        </styled.h3>
        <Status tone={view.tone} label={`${items.length}`} />
      </styled.div>
      <styled.p mt="1" textStyle="xs" color="muted.foreground" lineHeight="relaxed">
        {view.description}
      </styled.p>
      {items.length === 0 ? (
        <styled.p mt="2" className={mutedText}>
          {EMPTY[kind]}
        </styled.p>
      ) : (
        <styled.ul mt="1" className={dividedList}>
          {items.map(recommendation => (
            <AdviceLine key={recommendation.id} recommendation={recommendation} />
          ))}
        </styled.ul>
      )}
    </section>
  )
}

export function AdviceKinds({ view }: { view: InvestmentsDecisionView }) {
  const groups = adviceByKind(view)
  return (
    <section aria-labelledby="decision-kinds-title">
      <h2 id="decision-kinds-title" className={sectionTitle}>
        Nature des conseils
      </h2>
      <styled.p mt="2" maxW="3xl" className={mutedText}>
        Une règle du foyer, une suggestion de modèle, une stratégie validée et une abstention ne se
        valent pas : chacune est rangée selon ce sur quoi elle repose. Lecture seule, aucun ordre
        n’est passé.
      </styled.p>
      <div className={grid}>
        {ADVICE_KIND_ORDER.map(kind => (
          <KindBlock key={kind} kind={kind} items={groups[kind]} />
        ))}
      </div>
    </section>
  )
}
