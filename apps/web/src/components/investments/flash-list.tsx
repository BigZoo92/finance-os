/**
 * Flash list — every out-of-cycle alert of the recent period with its state, including the ones
 * the attention policy held back and why, and the monthly attention budget they draw on.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Progress, Status } from '@finance-os/ui/components'
import { Link } from '@tanstack/react-router'
import type { FlashListDto } from '@/features/intelligence/api'
import {
  FLASH_CLASS_LABEL,
  FLASH_SEVERITY_VIEW,
  flashStateView,
  flashSuppressionLabel,
  formatDecisionDate,
} from '@/features/intelligence/labels'
import { detailLabel, dividedList, mutedText, sectionTitle } from './decision-styles'

const row = css({
  display: 'grid',
  gap: '2',
  py: '4',
  md: { gridTemplateColumns: 'minmax(0, 1fr) 12rem', alignItems: 'baseline', gap: '6' },
})

const episodeLink = css({
  display: 'inline-flex',
  minH: '11',
  alignItems: 'center',
  rounded: 'control',
  textStyle: 'xs',
  color: 'primary',
  textUnderlineOffset: '4px',
  outlineStyle: 'none',
  _hover: { textDecorationLine: 'underline' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  sm: { minH: '0' },
})

/** Discretionary alerts used this month against the monthly attention budget. */
export function FlashBudget({
  used,
  monthly,
  exempt,
}: {
  used: number
  monthly: number
  exempt: FlashListDto['budgetExemptClasses']
}) {
  const exhausted = monthly > 0 && used >= monthly
  return (
    <section aria-labelledby="flash-budget-title">
      <p id="flash-budget-title" className={detailLabel}>
        Budget d’attention du mois
      </p>
      <styled.p mt="2" textStyle="2xl" fontWeight="medium" color="foreground">
        <styled.span textStyle="financial">{used}</styled.span>
        <styled.span textStyle="md" color="muted.foreground">
          {' '}
          sur <styled.span textStyle="financial">{monthly}</styled.span>
        </styled.span>
      </styled.p>
      <styled.div mt="3" maxW="sm">
        <Progress
          value={used}
          max={monthly}
          tone={exhausted ? 'warning' : 'neutral'}
          label="Budget d’attention utilisé"
        />
      </styled.div>
      {exempt.length > 0 ? (
        <styled.p mt="2" className={mutedText}>
          Hors budget, toujours envoyées :{' '}
          {exempt.map(flashClass => FLASH_CLASS_LABEL[flashClass].toLowerCase()).join(', ')}.
        </styled.p>
      ) : null}
      {exhausted ? (
        <styled.div mt="2">
          <Status
            tone="attention"
            label="Budget épuisé : les alertes discrétionnaires sont retenues"
          />
        </styled.div>
      ) : null}
    </section>
  )
}

const byNewest = (left: { createdAt: string }, right: { createdAt: string }) =>
  right.createdAt.localeCompare(left.createdAt)

export function FlashItems({ items }: { items: FlashListDto['items'] }) {
  return (
    <section aria-labelledby="flash-items-title">
      <h2 id="flash-items-title" className={sectionTitle}>
        Alertes récentes
      </h2>
      {items.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune alerte Flash sur la période.
        </styled.p>
      ) : (
        <styled.ul mt="2" className={dividedList}>
          {[...items].sort(byNewest).map(item => {
            const severity = FLASH_SEVERITY_VIEW[item.severity]
            const state = flashStateView(item.state)
            const suppression =
              item.state === 'suppressed' ? flashSuppressionLabel(item.suppressionReason) : null
            const deadline = formatDecisionDate(item.deadline)
            return (
              <li key={item.id} className={row}>
                <styled.div minW="0">
                  <Status
                    tone={severity.tone}
                    label={`${severity.label}, ${FLASH_CLASS_LABEL[item.flashClass].toLowerCase()}`}
                  />
                  <styled.p mt="1.5" textStyle="sm" lineHeight="relaxed" color="foreground">
                    {item.title}
                  </styled.p>
                  <styled.p
                    mt="1"
                    display="flex"
                    flexWrap="wrap"
                    columnGap="4"
                    rowGap="1"
                    textStyle="xs"
                    color="muted.foreground"
                  >
                    <span>Créée le {formatDecisionDate(item.createdAt)}</span>
                    <span>{deadline ? `Échéance ${deadline}` : 'Sans échéance'}</span>
                  </styled.p>
                  {item.episodeId ? (
                    <Link
                      to="/investissements"
                      search={{ decision: item.episodeId }}
                      className={episodeLink}
                    >
                      Voir la décision
                    </Link>
                  ) : null}
                </styled.div>
                <styled.div>
                  <Status tone={state.tone} label={state.label} />
                  {suppression ? (
                    <styled.p mt="1" textStyle="xs" color="muted.foreground">
                      {suppression}
                    </styled.p>
                  ) : null}
                </styled.div>
              </li>
            )
          })}
        </styled.ul>
      )}
    </section>
  )
}
