/**
 * Decision sections — actions by account, general recommendations, withdrawn advice, Flash,
 * and how the decision was reached (rejected candidates, risk gate, provenance). Everything is
 * read from one decision episode, in the order the engine delivered it.
 */
import type {
  InvestmentsDecisionView,
  MetaDecisionViewDto,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Status } from '@finance-os/ui/components'
import { useId } from 'react'
import {
  ACTION_LABEL,
  FLASH_CLASS_LABEL,
  FLASH_SEVERITY_VIEW,
  formatDecisionDate,
  gateCheckView,
  policyView,
  VENUE_STATUS_VIEW,
  WRAPPER_LABEL,
} from '@/features/intelligence/labels'
import {
  detailLabel,
  dividedList,
  mutedText,
  sectionTitle,
  subsectionTitle,
} from './decision-styles'
import { RecommendationCard } from './recommendation-card'

type Account = InvestmentsDecisionView['accounts'][number]

const accountHeader = css({
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: '4',
  borderBottomWidth: '1px',
  borderColor: 'border/70',
  pb: '3',
})

const accountMeta = css({
  mt: '1',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: '4',
  rowGap: '1',
  textStyle: 'xs',
  color: 'muted.foreground',
})

const listRow = css({ py: '3' })

function RecommendationList({
  recommendations,
  canRespond,
  meta,
}: {
  recommendations: RecommendationViewDto[]
  canRespond: boolean
  meta: MetaDecisionViewDto | null
}) {
  return (
    <styled.div mt="3" spaceY="3">
      {recommendations.map(recommendation => (
        <RecommendationCard
          key={recommendation.id}
          recommendation={recommendation}
          canRespond={canRespond}
          meta={meta}
        />
      ))}
    </styled.div>
  )
}

function AccountBlock({
  account,
  canRespond,
  meta,
}: {
  account: Account
  canRespond: boolean
  meta: MetaDecisionViewDto | null
}) {
  const titleId = useId()
  const wrapper = WRAPPER_LABEL[account.wrapper]
  const venueStatus = account.venueName ? VENUE_STATUS_VIEW[account.venueStatus ?? 'unknown'] : null
  return (
    <article aria-labelledby={titleId}>
      <header className={accountHeader}>
        <styled.div minW="0">
          <h3 id={titleId} className={subsectionTitle}>
            {account.displayName}
          </h3>
          <div className={accountMeta}>
            {wrapper.toLowerCase() !== account.displayName.toLowerCase() ? (
              <span>{wrapper}</span>
            ) : null}
            {account.venueName ? <span>{account.venueName}</span> : null}
            {venueStatus ? <Status tone={venueStatus.tone} label={venueStatus.label} /> : null}
          </div>
        </styled.div>
        <Amount
          value={account.valueEur}
          decimals={0}
          unavailableLabel="Valeur inconnue"
          textStyle="md"
          fontWeight="medium"
          flexShrink="0"
        />
      </header>
      {account.recommendations.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Rien à faire sur ce compte.
        </styled.p>
      ) : (
        <RecommendationList
          recommendations={account.recommendations}
          canRespond={canRespond}
          meta={meta}
        />
      )}
    </article>
  )
}

export function AccountActions({
  accounts,
  canRespond,
  meta = null,
}: {
  accounts: Account[]
  canRespond: boolean
  meta?: MetaDecisionViewDto | null
}) {
  return (
    <section aria-labelledby="decision-accounts-title">
      <h2 id="decision-accounts-title" className={sectionTitle}>
        Détail par compte
      </h2>
      {accounts.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucun compte dans cette décision.
        </styled.p>
      ) : (
        <styled.div mt="5" spaceY="8">
          {accounts.map(account => (
            <AccountBlock
              key={account.accountId}
              account={account}
              canRespond={canRespond}
              meta={meta}
            />
          ))}
        </styled.div>
      )}
    </section>
  )
}

export function GeneralRecommendations({
  recommendations,
  canRespond,
  meta = null,
}: {
  recommendations: RecommendationViewDto[]
  canRespond: boolean
  meta?: MetaDecisionViewDto | null
}) {
  if (recommendations.length === 0) return null
  return (
    <section aria-labelledby="decision-general-title">
      <h2 id="decision-general-title" className={sectionTitle}>
        Recommandations générales
      </h2>
      <RecommendationList recommendations={recommendations} canRespond={canRespond} meta={meta} />
    </section>
  )
}

export function WithdrawnList({ withdrawn }: { withdrawn: InvestmentsDecisionView['withdrawn'] }) {
  if (withdrawn.length === 0) return null
  return (
    <section aria-labelledby="decision-withdrawn-title">
      <h2 id="decision-withdrawn-title" className={subsectionTitle}>
        Annulé depuis la décision précédente
      </h2>
      <styled.ul mt="3" borderLeftWidth="2px" borderColor="warning" pl="4" className={dividedList}>
        {withdrawn.map(item => (
          <li key={item.recommendationId} className={listRow}>
            <styled.p textStyle="sm" fontWeight="medium" color="foreground">
              Ne faites plus : {item.summary}
            </styled.p>
            <styled.p mt="1" display="flex" flexWrap="wrap" alignItems="center" gap="2">
              <Badge variant="outline">{ACTION_LABEL[item.action]}</Badge>
              <styled.span textStyle="xs" color="muted.foreground">
                {item.reason}
              </styled.span>
            </styled.p>
          </li>
        ))}
      </styled.ul>
    </section>
  )
}

export function FlashPanel({ flash }: { flash: InvestmentsDecisionView['flash'] }) {
  return (
    <section aria-labelledby="decision-flash-title">
      <styled.div
        display="flex"
        flexWrap="wrap"
        alignItems="baseline"
        justifyContent="space-between"
        gap="3"
      >
        <h2 id="decision-flash-title" className={subsectionTitle}>
          Flash
        </h2>
        <styled.p textStyle="xs" color="muted.foreground">
          Budget du mois :{' '}
          <styled.span textStyle="financial" color="foreground">
            {flash.budgetUsedThisMonth} sur {flash.budgetMonthly}
          </styled.span>
        </styled.p>
      </styled.div>
      {flash.open.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune alerte ouverte.
        </styled.p>
      ) : (
        <styled.ul mt="2" className={dividedList}>
          {flash.open.map(item => {
            const severity = FLASH_SEVERITY_VIEW[item.severity]
            const deadline = formatDecisionDate(item.deadline)
            return (
              <li key={item.id} className={listRow}>
                <Status
                  tone={severity.tone}
                  label={`${severity.label}, ${FLASH_CLASS_LABEL[item.flashClass].toLowerCase()}`}
                />
                <styled.p mt="1.5" textStyle="sm" color="foreground" lineHeight="relaxed">
                  {item.title}
                </styled.p>
                <styled.p mt="1" textStyle="xs" color="muted.foreground">
                  Émise le {formatDecisionDate(item.createdAt)}
                  {deadline ? `, échéance ${deadline}` : ''}
                </styled.p>
              </li>
            )
          })}
        </styled.ul>
      )}
    </section>
  )
}

function NotRecommended({ candidates }: { candidates: InvestmentsDecisionView['notRecommended'] }) {
  return (
    <section aria-labelledby="decision-rejected-title">
      <h3 id="decision-rejected-title" className={subsectionTitle}>
        Non recommandé
      </h3>
      {candidates.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune piste écartée.
        </styled.p>
      ) : (
        <styled.ul mt="2" className={dividedList}>
          {candidates.map(candidate => (
            <li key={`${candidate.action}-${candidate.subject}`} className={listRow}>
              <styled.p textStyle="sm" color="foreground">
                <styled.span fontWeight="medium">{ACTION_LABEL[candidate.action]}</styled.span>{' '}
                {candidate.subject}
              </styled.p>
              <styled.p mt="1" textStyle="xs" color="muted.foreground" lineHeight="relaxed">
                {candidate.reason}
              </styled.p>
              {candidate.deltaCeNetEur !== null ? (
                <styled.p
                  mt="1"
                  display="flex"
                  flexWrap="wrap"
                  columnGap="2"
                  textStyle="xs"
                  color="muted.foreground"
                >
                  <span>Gain estimé</span>
                  <Amount value={candidate.deltaCeNetEur} color="foreground" />
                  <span>pour un seuil de</span>
                  <Amount value={candidate.thresholdEur} color="foreground" />
                </styled.p>
              ) : null}
            </li>
          ))}
        </styled.ul>
      )}
    </section>
  )
}

function RiskGate({ gate }: { gate: InvestmentsDecisionView['riskGate'] }) {
  return (
    <section aria-labelledby="decision-gate-title">
      <h3 id="decision-gate-title" className={subsectionTitle}>
        Contrôles de risque
      </h3>
      <styled.div mt="2">
        <Status
          tone={gate.passed ? 'positive' : 'negative'}
          label={gate.passed ? 'Tous les contrôles passent' : 'Un contrôle a bloqué des actions'}
        />
      </styled.div>
      {gate.checks.length > 0 ? (
        <styled.ul mt="2" className={dividedList}>
          {gate.checks.map(check => {
            const view = gateCheckView(check)
            return (
              <li key={check.check} className={listRow}>
                <Status
                  tone={check.passed ? 'positive' : 'negative'}
                  label={`${view.label} : ${check.passed ? 'validé' : 'bloquant'}`}
                />
                {view.detail ? (
                  <styled.p mt="1" textStyle="xs" color="muted.foreground">
                    {view.detail}
                  </styled.p>
                ) : null}
              </li>
            )
          })}
        </styled.ul>
      ) : null}
    </section>
  )
}

function Provenance({ provenance }: { provenance: InvestmentsDecisionView['provenance'] }) {
  const policy = policyView(provenance)
  return (
    <section aria-labelledby="decision-provenance-title">
      <h3 id="decision-provenance-title" className={subsectionTitle}>
        Provenance
      </h3>
      <styled.dl mt="2" className={dividedList}>
        <div className={listRow}>
          <dt className={detailLabel}>Moteur</dt>
          <styled.dd mt="1" textStyle="financial" fontSize="sm" color="foreground">
            {provenance.engineVersion || 'Inconnu'}
          </styled.dd>
        </div>
        <div className={listRow}>
          <dt className={detailLabel}>Politique</dt>
          <styled.dd mt="1">
            <Status tone={policy.tone} label={policy.label} />
            {provenance.policyVersionId !== null ? (
              <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
                Version {provenance.policyVersionId}
              </styled.span>
            ) : null}
          </styled.dd>
        </div>
        <div className={listRow}>
          <dt className={detailLabel}>Règles appliquées</dt>
          <styled.dd mt="1">
            {provenance.rules.length === 0 ? (
              <span className={mutedText}>Aucune règle versionnée</span>
            ) : (
              <styled.ul display="flex" flexWrap="wrap" columnGap="4" rowGap="1">
                {provenance.rules.map(rule => (
                  <styled.li
                    key={rule.ruleKey}
                    textStyle="financial"
                    fontSize="xs"
                    color="muted.foreground"
                  >
                    {rule.ruleKey} v{rule.version}
                  </styled.li>
                ))}
              </styled.ul>
            )}
          </styled.dd>
        </div>
      </styled.dl>
    </section>
  )
}

export function DecisionMethod({ view }: { view: InvestmentsDecisionView }) {
  return (
    <section aria-labelledby="decision-method-title">
      <h2 id="decision-method-title" className={sectionTitle}>
        Méthode et sources
      </h2>
      <styled.div
        mt="5"
        display="grid"
        gap="8"
        lg={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
      >
        <NotRecommended candidates={view.notRecommended} />
        <RiskGate gate={view.riskGate} />
        <Provenance provenance={view.provenance} />
      </styled.div>
    </section>
  )
}

/** The engine's own verdict on its predictive skill, shown as recorded. */
export function SelfEvaluation({
  selfEvaluation,
}: {
  selfEvaluation: InvestmentsDecisionView['selfEvaluation']
}) {
  const demonstrated = selfEvaluation.edgeStatus === 'EDGE_DEMONSTRATED'
  return (
    <styled.div borderLeftWidth="2px" borderColor="border" pl="3">
      <p className={detailLabel}>Auto-évaluation des décisions</p>
      <styled.div mt="2">
        <Status
          tone="neutral"
          label={
            demonstrated
              ? 'Avantage de prévision démontré'
              : 'Aucune compétence de prévision démontrée'
          }
        />
      </styled.div>
      <styled.p mt="1.5" maxW="3xl" className={mutedText}>
        {selfEvaluation.note}
      </styled.p>
    </styled.div>
  )
}
