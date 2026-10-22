/**
 * Decision overview — the verdict of one decision episode and the capital it was computed on.
 * Unknown capital figures stay "Non calculable", never zero.
 */
import type { InvestmentsDecisionView } from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Status } from '@finance-os/ui/components'
import { formatDecisionDate, formatRatio, VERDICT_VIEW } from '@/features/intelligence/labels'
import { detailLabel } from './decision-styles'

const metaGrid = css({
  mt: '6',
  display: 'grid',
  gap: '4',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  md: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})

const metaValue = css({ mt: '1.5', textStyle: 'sm', color: 'foreground' })

const capitalGrid = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  borderYWidth: '1px',
  borderColor: 'border',
  '& > div': { py: '4', pr: '4' },
  md: {
    gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
    '& > div:not(:first-child)': { borderLeftWidth: '1px', borderColor: 'border/70', pl: '4' },
  },
})

const issuesLink = css({
  display: 'inline-flex',
  minH: '11',
  alignItems: 'center',
  rounded: 'control',
  outlineStyle: 'none',
  _hover: { textDecorationLine: 'underline' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  sm: { minH: '0' },
})

const capitalAmount = css({ mt: '2', display: 'block', textStyle: 'lg', fontWeight: 'medium' })

export function DecisionVerdict({
  view,
  historical,
}: {
  view: InvestmentsDecisionView
  historical: boolean
}) {
  const verdict = VERDICT_VIEW[view.headline.verdict]
  const issues = view.dataQuality.issues
  return (
    <section aria-labelledby="decision-verdict-title">
      <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="3">
        <Badge variant={verdict.badge}>{verdict.label}</Badge>
        <p className={detailLabel}>{historical ? 'Décision passée' : 'Décision en cours'}</p>
      </styled.div>
      <styled.h2
        id="decision-verdict-title"
        mt="3"
        maxW="3xl"
        textStyle="xl"
        fontWeight="medium"
        lineHeight="snug"
        color="foreground"
        md={{ textStyle: '2xl' }}
      >
        {view.headline.text}
      </styled.h2>
      <dl className={metaGrid}>
        <div>
          <dt className={detailLabel}>Décidée le</dt>
          <dd className={metaValue}>{formatDecisionDate(view.episode?.decidedAt) ?? 'Inconnue'}</dd>
        </div>
        <div>
          <dt className={detailLabel}>Données au</dt>
          <dd className={metaValue}>{formatDecisionDate(view.episode?.asOf) ?? 'Inconnue'}</dd>
        </div>
        <div>
          <dt className={detailLabel}>Prochaine revue</dt>
          <dd className={metaValue}>{formatDecisionDate(view.nextReview) ?? 'Non planifiée'}</dd>
        </div>
        <div>
          <dt className={detailLabel}>Qualité des données</dt>
          <dd className={metaValue}>
            <Status
              tone={issues.length > 0 ? 'attention' : 'positive'}
              label={
                <styled.span textStyle="financial">
                  {formatRatio(view.dataQuality.score)}
                </styled.span>
              }
            />
          </dd>
        </div>
      </dl>
      {issues.length > 0 ? (
        <styled.p mt="5" borderLeftWidth="2px" borderColor="warning" pl="3">
          <a href="#decision-missing-title" className={issuesLink}>
            <Status
              tone="attention"
              label={`${issues.length} point${issues.length > 1 ? 's' : ''} de données à vérifier`}
            />
          </a>
        </styled.p>
      ) : null}
    </section>
  )
}

export function CapitalStrip({ capital }: { capital: InvestmentsDecisionView['capital'] }) {
  return (
    <section aria-labelledby="decision-capital-title">
      <h2 id="decision-capital-title" className={detailLabel}>
        Capital disponible
      </h2>
      <styled.dl mt="3" className={capitalGrid}>
        <div>
          <dt className={detailLabel}>Investissable</dt>
          <dd>
            <Amount
              value={capital.investableEur}
              decimals={0}
              unavailableLabel="Non calculable"
              className={capitalAmount}
              fontWeight="semibold"
            />
            <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
              Au-delà du tampon de sécurité
            </styled.span>
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Liquidités</dt>
          <dd>
            <Amount value={capital.liquidEur} decimals={0} className={capitalAmount} />
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Tampon visé</dt>
          <dd>
            <Amount
              value={capital.bufferTargetEur}
              decimals={0}
              unavailableLabel="Non calculable"
              className={capitalAmount}
            />
            {capital.bufferMonths !== null ? (
              <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
                {capital.bufferMonths} mois de dépenses
              </styled.span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Déficit du tampon</dt>
          <dd>
            {capital.deficitEur !== null && capital.deficitEur > 0 ? (
              <Amount
                value={capital.deficitEur}
                decimals={0}
                className={capitalAmount}
                color="negative"
              />
            ) : (
              <Amount
                value={capital.deficitEur}
                decimals={0}
                unavailableLabel="Non calculable"
                className={capitalAmount}
              />
            )}
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Patrimoine financier</dt>
          <dd>
            <Amount value={capital.financialWealthEur} decimals={0} className={capitalAmount} />
          </dd>
        </div>
      </styled.dl>
    </section>
  )
}
