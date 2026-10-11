/**
 * Monthly report — the month's decision in short: verdict, actions with their deadline and
 * amount, withdrawn advice, wealth and its change, data points to check, and how the previous
 * month's actions were followed. Read from the stored episodes; nothing is recomputed here.
 */
import type { MonthlyReportDto } from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Button, Status } from '@finance-os/ui/components'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import {
  ACTION_LABEL,
  formatDecisionDate,
  formatMonth,
  formatRatio,
  shiftMonth,
  VERDICT_VIEW,
  WRAPPER_LABEL,
} from '@/features/intelligence/labels'
import {
  bulletList,
  detailLabel,
  dividedList,
  mutedText,
  sectionTitle,
  subsectionTitle,
} from './decision-styles'

const monthLink = css({
  display: 'inline-flex',
  minH: '11',
  alignItems: 'center',
  rounded: 'control',
  px: '2',
  textStyle: 'sm',
  color: 'primary',
  textUnderlineOffset: '4px',
  outlineStyle: 'none',
  _hover: { textDecorationLine: 'underline' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  sm: { minH: '9' },
})

const figureGrid = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: '4',
  borderYWidth: '1px',
  borderColor: 'border',
  py: '4',
  md: { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' },
})

const figure = css({ mt: '2', display: 'block', textStyle: 'lg', fontWeight: 'medium' })

const actionRow = css({
  display: 'grid',
  gap: '2',
  py: '3',
  sm: { gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'baseline', gap: '4' },
})

/**
 * Previous, current and next month. Without a `month` search param the API reports its own
 * current month: "next" is only offered from an explicit month, so no clock is needed.
 */
export function MonthPicker({ month, explicit }: { month: string | undefined; explicit: boolean }) {
  return (
    <nav aria-label="Choisir le mois">
      <styled.div display="flex" flexWrap="wrap" alignItems="center" columnGap="2" rowGap="1">
        {month ? (
          <Link
            to="/investissements/rapport"
            search={{ month: shiftMonth(month, -1) }}
            className={monthLink}
          >
            Mois précédent
          </Link>
        ) : null}
        <styled.p textStyle="md" fontWeight="semibold" color="foreground" px="2" aria-live="polite">
          {month ? formatMonth(month) : 'Mois en cours'}
        </styled.p>
        {month && explicit ? (
          <>
            <Link
              to="/investissements/rapport"
              search={{ month: shiftMonth(month, 1) }}
              className={monthLink}
            >
              Mois suivant
            </Link>
            <Link to="/investissements/rapport" search={{}} className={monthLink}>
              Mois en cours
            </Link>
          </>
        ) : null}
      </styled.div>
    </nav>
  )
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className={detailLabel}>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function ReportHeadline({ report }: { report: MonthlyReportDto }) {
  if (!report.headline) return null
  const verdict = VERDICT_VIEW[report.headline.verdict]
  return (
    <section aria-labelledby="report-verdict-title">
      <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="3">
        <Badge variant={verdict.badge}>{verdict.label}</Badge>
        {report.decidedAt ? (
          <p className={detailLabel}>Décidée le {formatDecisionDate(report.decidedAt)}</p>
        ) : null}
      </styled.div>
      <styled.h2
        id="report-verdict-title"
        mt="3"
        maxW="3xl"
        textStyle="xl"
        fontWeight="medium"
        lineHeight="snug"
        color="foreground"
        md={{ textStyle: '2xl' }}
      >
        {report.headline.text}
      </styled.h2>
      {report.episodeId ? (
        <Button asChild variant="ghost" size="sm" mt="3" minH="11" sm={{ minH: '8' }}>
          <Link to="/investissements" search={{ decision: report.episodeId }}>
            Voir la décision complète
          </Link>
        </Button>
      ) : null}
    </section>
  )
}

function ReportCapital({ capital }: { capital: MonthlyReportDto['capital'] }) {
  const change = capital.changeSincePreviousEur
  return (
    <section aria-labelledby="report-capital-title">
      <h2 id="report-capital-title" className={subsectionTitle}>
        Patrimoine
      </h2>
      <styled.dl mt="3" className={figureGrid}>
        <Figure label="Patrimoine financier">
          <Amount
            value={capital.financialWealthEur}
            decimals={0}
            unavailableLabel="Non calculable"
            className={figure}
          />
        </Figure>
        <Figure label="Depuis le mois précédent">
          <Amount
            value={change}
            decimals={0}
            signed
            unavailableLabel="Non calculable"
            className={figure}
            {...(change !== null && change !== 0
              ? { color: change > 0 ? 'positive' : 'negative' }
              : {})}
          />
        </Figure>
        <Figure label="Investissable">
          <Amount
            value={capital.investableEur}
            decimals={0}
            unavailableLabel="Non calculable"
            className={figure}
          />
        </Figure>
      </styled.dl>
    </section>
  )
}

function ReportActions({ actions }: { actions: MonthlyReportDto['actions'] }) {
  return (
    <section aria-labelledby="report-actions-title">
      <h2 id="report-actions-title" className={sectionTitle}>
        Actions du mois
      </h2>
      {actions.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune action ce mois-ci.
        </styled.p>
      ) : (
        <styled.ul mt="3" className={dividedList}>
          {actions.map(action => {
            const deadline = formatDecisionDate(action.notAfter)
            return (
              <li key={action.recommendationId} className={actionRow}>
                <styled.div minW="0">
                  <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
                    <Badge variant="outline">{ACTION_LABEL[action.action]}</Badge>
                    {action.wrapper ? (
                      <styled.span textStyle="xs" color="muted.foreground">
                        {WRAPPER_LABEL[action.wrapper]}
                      </styled.span>
                    ) : null}
                  </styled.div>
                  <styled.p mt="1.5" textStyle="sm" lineHeight="relaxed" color="foreground">
                    {action.summary}
                  </styled.p>
                  <styled.p mt="1" textStyle="xs" color="muted.foreground">
                    {deadline ? `Avant le ${deadline}` : 'Sans échéance'}
                  </styled.p>
                </styled.div>
                <Amount
                  value={action.amountEur}
                  decimals={0}
                  unavailableLabel="Montant inconnu"
                  textStyle="md"
                  fontWeight="medium"
                />
              </li>
            )
          })}
        </styled.ul>
      )}
    </section>
  )
}

function ReportWithdrawn({ withdrawn }: { withdrawn: MonthlyReportDto['withdrawn'] }) {
  if (withdrawn.length === 0) return null
  return (
    <section aria-labelledby="report-withdrawn-title">
      <h2 id="report-withdrawn-title" className={subsectionTitle}>
        Retiré depuis la décision précédente
      </h2>
      <styled.ul mt="3" borderLeftWidth="2px" borderColor="warning" pl="4" className={dividedList}>
        {withdrawn.map(item => (
          <styled.li key={item.recommendationId} py="3" textStyle="sm" color="foreground">
            Ne faites plus : {item.summary}
          </styled.li>
        ))}
      </styled.ul>
    </section>
  )
}

function ReportDataQuality({ dataQuality }: { dataQuality: MonthlyReportDto['dataQuality'] }) {
  const issues = dataQuality.issues
  return (
    <section aria-labelledby="report-quality-title">
      <styled.div display="flex" flexWrap="wrap" alignItems="baseline" gap="3">
        <h2 id="report-quality-title" className={subsectionTitle}>
          Qualité des données
        </h2>
        {dataQuality.score === null ? (
          <Status tone="neutral" label="Score inconnu" />
        ) : (
          <Status
            tone={issues.length > 0 ? 'attention' : 'positive'}
            label={
              <styled.span textStyle="financial">{formatRatio(dataQuality.score)}</styled.span>
            }
          />
        )}
      </styled.div>
      {issues.length > 0 ? (
        <ul className={bulletList}>
          {issues.map(issue => (
            <styled.li key={issue} textStyle="sm">
              {issue}
            </styled.li>
          ))}
        </ul>
      ) : (
        <styled.p mt="2" className={mutedText}>
          Aucun point à vérifier.
        </styled.p>
      )}
    </section>
  )
}

export function PreviousMonthFollowThrough({
  previous,
}: {
  previous: MonthlyReportDto['previousMonth']
}) {
  return (
    <section aria-labelledby="report-previous-title">
      <h2 id="report-previous-title" className={subsectionTitle}>
        {previous ? `Suivi de ${formatMonth(previous.month).toLowerCase()}` : 'Mois précédent'}
      </h2>
      {previous ? (
        <styled.dl mt="3" className={figureGrid} md={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          {(
            [
              ['Actions à suivre', previous.actionable],
              ['Faites', previous.executed],
              ['Pas suivies', previous.notFollowed],
              ['Sans réponse', previous.unanswered],
            ] as const
          ).map(([label, value]) => (
            <Figure key={label} label={label}>
              <styled.span display="block" mt="2" textStyle="financial" fontSize="lg">
                {value}
              </styled.span>
            </Figure>
          ))}
        </styled.dl>
      ) : (
        <styled.p mt="2" className={mutedText}>
          Aucune décision le mois précédent.
        </styled.p>
      )}
    </section>
  )
}

export function ReportNotes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null
  return (
    <ul className={bulletList}>
      {notes.map(note => (
        <styled.li key={note} textStyle="sm" color="muted.foreground">
          {note}
        </styled.li>
      ))}
    </ul>
  )
}

/** A month with a decision: verdict first, then what to do, then context. */
export function MonthlyReportBody({ report }: { report: MonthlyReportDto }) {
  return (
    <styled.div spaceY="10">
      <ReportHeadline report={report} />
      <ReportActions actions={report.actions} />
      <ReportWithdrawn withdrawn={report.withdrawn} />
      <ReportCapital capital={report.capital} />
      <ReportDataQuality dataQuality={report.dataQuality} />
    </styled.div>
  )
}
