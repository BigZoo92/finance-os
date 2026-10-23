/**
 * Decision plan — the part of the Investments page that answers "what now": the evidence behind
 * the decision, the month's to-do list (what, where, how much, when, gain over doing nothing,
 * risk, what would invalidate it), why the plan beats its alternatives (the meta engine's
 * comparison, every candidate with its after-tax certainty equivalent) and what data is missing
 * or assumed. Everything comes from one recorded decision episode.
 */
import type {
  InvestmentsDecisionView,
  MetaDecisionViewDto,
  MetaMetricsDto,
  MetaResourceDto,
} from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Status } from '@finance-os/ui/components'
import { type ReactNode, useId } from 'react'
import { ADVICE_KIND_VIEW, adviceKindOf, roughEuros } from '@/features/intelligence/advice'
import {
  CANDIDATE_STATUS_VIEW,
  EVIDENCE_LEVEL_VIEW,
  FORECAST_SOURCE_LABEL,
  horizonLabel,
  metricsAt,
  modelLabel,
  planRows,
  regimeLabel,
  RISK_AVERSION_SOURCE_LABEL,
  type PlanRow,
} from '@/features/intelligence/alpha'
import {
  ACTION_LABEL,
  formatDecimal,
  formatRatio,
  timingLabel,
  WRAPPER_LABEL,
} from '@/features/intelligence/labels'
import {
  bulletList,
  dataTable,
  detailLabel,
  dividedList,
  mutedText,
  sectionTitle,
  subsectionTitle,
} from './decision-styles'
import { GainRange } from './gain-range'

const numeric = css({ textStyle: 'financial' })

type MetaDecisionContextStanding = NonNullable<MetaDecisionViewDto['context']>['standings'][number]

const evidenceStrip = css({
  display: 'grid',
  gap: '4',
  borderLeftWidth: '2px',
  borderColor: 'border',
  pl: '4',
  md: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', alignItems: 'start' },
  xl: { gridTemplateColumns: 'minmax(0, 1.4fr) repeat(4, minmax(0, 1fr))' },
})

const stripValue = css({ mt: '1.5', textStyle: 'sm', color: 'foreground', lineHeight: 'relaxed' })

const ruleLabel = (rule: MetaDecisionViewDto['rule']) => {
  if (rule?.kind !== 'robust')
    return 'Ancienne règle : seule l’erreur de simulation était prise en compte'
  const models = rule.plausibleModels.length
  const quantile = Math.round((rule.quantile ?? 0.1) * 100)
  return `Robuste : le gain doit tenir au quantile ${quantile} % de ${rule.parameterDraws} jeux de paramètres plausibles${models > 0 ? ` et sous ${models} modèle${models > 1 ? 's' : ''} plausible${models > 1 ? 's' : ''}` : ''}`
}

/** The evidence behind this decision, before any figure: no forecast tilts it below E3. */
export function EvidenceStrip({ meta }: { meta: MetaDecisionViewDto | null }) {
  if (!meta) {
    return (
      <section aria-labelledby="decision-evidence-title" className={evidenceStrip}>
        <div>
          <h2 id="decision-evidence-title" className={detailLabel}>
            Niveau de preuve
          </h2>
          <styled.div mt="1.5">
            <Status
              tone="neutral"
              label={`${EVIDENCE_LEVEL_VIEW.NONE.code} ${EVIDENCE_LEVEL_VIEW.NONE.label}`}
            />
          </styled.div>
          <p className={stripValue}>
            Le cœur a décidé seul : recommandations déterministes (règles du foyer, sans prévision).
            Aucune alternative n’a été chiffrée face à l’option de ne rien faire, faute de données
            de marché ou de prévisions.
          </p>
        </div>
      </section>
    )
  }
  const level = EVIDENCE_LEVEL_VIEW[meta.evidence.level]
  return (
    <section aria-labelledby="decision-evidence-title" className={evidenceStrip}>
      <div>
        <h2 id="decision-evidence-title" className={detailLabel}>
          Niveau de preuve
        </h2>
        <styled.div mt="1.5" display="flex" flexWrap="wrap" alignItems="center" gap="2">
          <Status tone={level.tone} label={`${level.code} ${level.label}`} />
          {/* Only a strategy promoted by its prospective gate may tilt a plan: a forecast
              model's promotion means better forecasts, never a demonstrated edge. */}
          {meta.evidence.alphaTiltApplied ? (
            <Badge variant="warning">Stratégie promue appliquée</Badge>
          ) : (
            <Badge variant="outline">Aucune stratégie promue appliquée</Badge>
          )}
        </styled.div>
        <p className={stripValue}>{meta.evidence.statement}</p>
      </div>
      <div>
        <p className={detailLabel}>Règle de décision</p>
        <p className={stripValue}>{ruleLabel(meta.rule)}</p>
      </div>
      <div>
        <p className={detailLabel}>Horizon</p>
        <p className={stripValue}>
          {meta.horizons.map(horizonLabel).join(' et ')}, décision à{' '}
          {horizonLabel(meta.decisionHorizon)}
        </p>
      </div>
      <div>
        <p className={detailLabel}>Aversion au risque</p>
        <p className={stripValue}>
          <span className={numeric}>{formatDecimal(meta.riskAversion.value, 2)}</span>,{' '}
          {RISK_AVERSION_SOURCE_LABEL[meta.riskAversion.source]}
        </p>
      </div>
      <div>
        <p className={detailLabel}>Scénarios simulés</p>
        <p className={stripValue}>
          <span className={numeric}>{meta.scenarioCount.toLocaleString('fr-FR')}</span>, après frais
          et impôts
        </p>
      </div>
    </section>
  )
}

const planRow = css({
  display: 'grid',
  gap: '3',
  py: '4',
  md: { gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', columnGap: '6' },
})

const planFacts = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: '3',
  textStyle: 'xs',
  '& dd': { mt: '1', color: 'foreground', lineHeight: 'relaxed' },
})

const rank = css({
  fontFamily: 'mono',
  fontSize: '11px',
  color: 'muted.foreground',
  minW: '6',
})

function GainOverNothing({ row }: { row: PlanRow }) {
  return <GainRange recommendation={row.recommendation} />
}

function PlanItem({ row, index }: { row: PlanRow; index: number }) {
  const { recommendation } = row
  const kind = ADVICE_KIND_VIEW[adviceKindOf(recommendation)]
  const where =
    row.accountName ?? (recommendation.wrapper ? WRAPPER_LABEL[recommendation.wrapper] : null)
  const invalidation = recommendation.invalidation[0]?.description
  return (
    <li className={planRow}>
      <styled.div display="flex" gap="3" minW="0">
        <span className={rank} aria-hidden="true">
          {String(index + 1).padStart(2, '0')}
        </span>
        <styled.div minW="0">
          <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
            <Badge variant="outline">{ACTION_LABEL[recommendation.action]}</Badge>
            {where ? (
              <styled.span textStyle="xs" color="muted.foreground">
                {where}
              </styled.span>
            ) : null}
            <Status tone={kind.tone} label={`${kind.code} ${kind.label}`} />
          </styled.div>
          <styled.p mt="1.5" textStyle="sm" lineHeight="relaxed" color="foreground">
            {recommendation.summary}
          </styled.p>
          {invalidation ? (
            <styled.p mt="1" textStyle="xs" color="muted.foreground">
              Ne plus suivre si : {invalidation}
            </styled.p>
          ) : null}
        </styled.div>
      </styled.div>
      <dl className={planFacts}>
        <div>
          <dt className={detailLabel}>Combien</dt>
          <dd>
            <Amount
              value={recommendation.amountEur}
              decimals={0}
              unavailableLabel="Montant à décider"
              fontWeight="medium"
            />
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Quand</dt>
          <dd>{timingLabel(recommendation.timing)}</dd>
        </div>
        <div>
          <dt className={detailLabel}>Gain vs ne rien faire</dt>
          <dd>
            <GainOverNothing row={row} />
          </dd>
        </div>
        {row.risk ? (
          <div>
            <dt className={detailLabel}>Risque ajouté à {horizonLabel(row.risk.horizon)}</dt>
            <dd>
              Pire 5 % <Amount value={row.risk.cvar95ChangeEur} decimals={0} signed />
              <styled.span display="block" color="muted.foreground">
                Perte possible <span className={numeric}>{formatRatio(row.risk.probLoss)}</span>,
                contre{' '}
                <span className={numeric}>{formatRatio(row.risk.probLossWithoutAction)}</span> sans
                agir
              </styled.span>
            </dd>
          </div>
        ) : null}
      </dl>
    </li>
  )
}

function PlanGroup({ title, rows, offset }: { title: string; rows: PlanRow[]; offset: number }) {
  const titleId = useId()
  if (rows.length === 0) return null
  return (
    <div>
      <h3 id={titleId} className={subsectionTitle}>
        {title}
      </h3>
      <styled.ol mt="1" aria-labelledby={titleId} className={dividedList}>
        {rows.map((row, index) => (
          <PlanItem key={row.recommendation.id} row={row} index={offset + index} />
        ))}
      </styled.ol>
    </div>
  )
}

/** The month's to-do list: now first, then within the month. */
export function PlanSummary({ view }: { view: InvestmentsDecisionView }) {
  const plan = planRows(view)
  const total = plan.now.length + plan.later.length
  return (
    <section aria-labelledby="decision-plan-title">
      <styled.div
        display="flex"
        flexWrap="wrap"
        alignItems="baseline"
        justifyContent="space-between"
        gap="3"
      >
        <h2 id="decision-plan-title" className={sectionTitle}>
          Ce qu’il faut faire
        </h2>
        <styled.p textStyle="xs" color="muted.foreground">
          Gain de l’option retenue face à ne rien faire, en équivalent certain à{' '}
          {horizonLabel(view.meta?.decisionHorizon ?? '1y')}, après frais et impôts
        </styled.p>
      </styled.div>
      {total === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Rien à faire : aucune action ne bat le statu quo ce mois-ci.
        </styled.p>
      ) : (
        <styled.div mt="4" spaceY="6">
          <PlanGroup title="Maintenant" rows={plan.now} offset={0} />
          <PlanGroup title="Ce mois-ci" rows={plan.later} offset={plan.now.length} />
        </styled.div>
      )}
    </section>
  )
}

const comparisonRows: Array<{ label: string; value: (metrics: MetaMetricsDto) => ReactNode }> = [
  {
    label: 'Richesse moyenne',
    value: metrics => <Amount value={metrics.meanWealthEur} decimals={0} />,
  },
  {
    label: 'Équivalent certain',
    value: metrics => <Amount value={metrics.certaintyEquivalentEur} decimals={0} />,
  },
  {
    label: 'Pire 5 % (CVaR)',
    value: metrics => <Amount value={metrics.cvar95Eur} decimals={0} />,
  },
  {
    label: 'Probabilité de perte',
    value: metrics => <span className={numeric}>{formatRatio(metrics.probLoss)}</span>,
  },
]

function PlanVersusNothing({ meta }: { meta: MetaDecisionViewDto }) {
  const titleId = useId()
  const plan = metricsAt(meta.plan.metrics, meta.decisionHorizon)
  return (
    <div>
      <h3 id={titleId} className={subsectionTitle}>
        Le plan face à ne rien faire
      </h3>
      {plan && meta.plan.robustness ? (
        <styled.p
          mt="2"
          display="flex"
          flexWrap="wrap"
          alignItems="baseline"
          columnGap="2"
          textStyle="sm"
        >
          <span>Gain attendu d’équivalent certain à {horizonLabel(meta.decisionHorizon)}</span>
          <Amount
            value={roughEuros(meta.plan.robustness.predictiveDeltaCeEur)}
            decimals={0}
            signed
            fontWeight="medium"
          />
          <styled.span color="muted.foreground">
            fourchette plausible de{' '}
            <Amount value={roughEuros(meta.plan.robustness.lowerEur)} decimals={0} signed /> à{' '}
            <Amount value={roughEuros(meta.plan.robustness.upperEur)} decimals={0} signed />, erreur
            de simulation ± <Amount value={plan.deltaCeStdErrEur} decimals={0} />
          </styled.span>
        </styled.p>
      ) : plan ? (
        <styled.p
          mt="2"
          display="flex"
          flexWrap="wrap"
          alignItems="baseline"
          columnGap="2"
          textStyle="sm"
        >
          <span>Gain d’équivalent certain à {horizonLabel(meta.decisionHorizon)}</span>
          <Amount value={plan.deltaCeEur} decimals={0} signed fontWeight="medium" />
          <styled.span color="muted.foreground">
            ± <Amount value={plan.deltaCeStdErrEur} decimals={0} /> d’erreur de simulation
          </styled.span>
        </styled.p>
      ) : null}
      <styled.div mt="3" overflowX="auto">
        <table className={dataTable} aria-labelledby={titleId}>
          <thead>
            <tr>
              <th scope="col">Mesure</th>
              {meta.horizons.flatMap(horizon => [
                <th key={`plan-${horizon}`} scope="col">
                  Plan, {horizonLabel(horizon)}
                </th>,
                <th key={`nothing-${horizon}`} scope="col">
                  Ne rien faire, {horizonLabel(horizon)}
                </th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {comparisonRows.map(row => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                {meta.horizons.flatMap(horizon => {
                  const planMetrics = metricsAt(meta.plan.metrics, horizon)
                  const nothing = metricsAt(meta.doNothing, horizon)
                  return [
                    <td key={`plan-${horizon}`}>
                      {planMetrics ? row.value(planMetrics) : 'Non chiffré'}
                    </td>,
                    <td key={`nothing-${horizon}`}>
                      {nothing ? row.value(nothing) : 'Non chiffré'}
                    </td>,
                  ]
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </styled.div>
      <styled.div mt="3" display="flex" flexWrap="wrap" columnGap="5" rowGap="2" textStyle="xs">
        <styled.span color="muted.foreground">
          Coût immédiat (frais et impôts){' '}
          <Amount value={meta.plan.immediateCostEur} decimals={0} color="foreground" />
        </styled.span>
        <Status
          tone={meta.plan.riskGate.passed ? 'positive' : 'negative'}
          label={
            meta.plan.riskGate.passed
              ? 'Dans la tolérance de perte déclarée'
              : 'Dépasse la tolérance de perte déclarée'
          }
        />
      </styled.div>
    </div>
  )
}

function ResourceComparison({ resource, horizon }: { resource: MetaResourceDto; horizon: string }) {
  const titleId = useId()
  return (
    <div>
      <styled.div display="flex" flexWrap="wrap" alignItems="baseline" gap="2">
        <h4 id={titleId} className={subsectionTitle}>
          {resource.label}
        </h4>
        {resource.mandatory ? <Badge variant="warning">Sortie obligatoire</Badge> : null}
        <styled.span textStyle="xs" color="muted.foreground">
          {resource.candidates.length} option{resource.candidates.length > 1 ? 's' : ''} comparée
          {resource.candidates.length > 1 ? 's' : ''}
        </styled.span>
      </styled.div>
      <styled.div mt="2" overflowX="auto">
        <table className={dataTable} aria-labelledby={titleId}>
          <thead>
            <tr>
              <th scope="col">Option</th>
              <th scope="col">Gain attendu</th>
              <th scope="col">Pire 5 %</th>
              <th scope="col">Perte</th>
              <th scope="col">Frais</th>
              <th scope="col">Impôts</th>
            </tr>
          </thead>
          <tbody>
            {resource.candidates.map(candidate => {
              const metrics = metricsAt(candidate.metrics, horizon)
              const status = CANDIDATE_STATUS_VIEW[candidate.status]
              return (
                <tr key={candidate.id}>
                  <th scope="row">
                    <styled.span
                      display="block"
                      color="foreground"
                      fontWeight="medium"
                      whiteSpace="normal"
                    >
                      {candidate.label}
                    </styled.span>
                    <styled.span display="block" mt="1">
                      <Status tone={status.tone} label={status.label} />
                    </styled.span>
                    {candidate.reason ? (
                      <styled.span
                        display="block"
                        mt="1"
                        textStyle="xs"
                        fontWeight="normal"
                        color="muted.foreground"
                        whiteSpace="normal"
                        maxW="28rem"
                      >
                        {candidate.reason}
                      </styled.span>
                    ) : null}
                  </th>
                  <td>
                    {metrics && candidate.robustness ? (
                      <>
                        <Amount
                          value={roughEuros(candidate.robustness.predictiveDeltaCeEur)}
                          decimals={0}
                          signed
                        />
                        {/* A known outcome (keeping the cash, a regulated rate) has no range. */}
                        {roughEuros(candidate.robustness.lowerEur) ===
                        roughEuros(candidate.robustness.upperEur) ? null : (
                          <styled.span display="block" textStyle="xs" color="muted.foreground">
                            <Amount
                              value={roughEuros(candidate.robustness.lowerEur)}
                              decimals={0}
                              signed
                            />{' '}
                            à{' '}
                            <Amount
                              value={roughEuros(candidate.robustness.upperEur)}
                              decimals={0}
                              signed
                            />
                          </styled.span>
                        )}
                      </>
                    ) : metrics ? (
                      <>
                        <Amount value={metrics.deltaCeEur} decimals={0} signed />
                        <styled.span display="block" textStyle="xs" color="muted.foreground">
                          ± <Amount value={metrics.deltaCeStdErrEur} decimals={0} />
                        </styled.span>
                      </>
                    ) : (
                      <styled.span color="muted.foreground">Non chiffré</styled.span>
                    )}
                  </td>
                  <td>
                    {metrics ? (
                      <Amount value={metrics.cvar95Eur} decimals={0} />
                    ) : (
                      <styled.span color="muted.foreground">Non chiffré</styled.span>
                    )}
                  </td>
                  <td>
                    {metrics ? (
                      <span className={numeric}>{formatRatio(metrics.probLoss)}</span>
                    ) : (
                      <styled.span color="muted.foreground">Non chiffré</styled.span>
                    )}
                  </td>
                  <td>
                    <Amount value={candidate.feesEur} decimals={0} />
                  </td>
                  <td>
                    <Amount value={candidate.taxesEur} decimals={0} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </styled.div>
    </div>
  )
}

/** What the decision stood on, frozen with it: regime, models, their evidence, promoted strategies. */
function DecisionContext({ context }: { context: MetaDecisionViewDto['context'] }) {
  const titleId = useId()
  if (!context) {
    return (
      <section aria-labelledby={titleId}>
        <h3 id={titleId} className={subsectionTitle}>
          Sur quoi repose cette décision
        </h3>
        <styled.p mt="2" className={mutedText}>
          Contexte non enregistré : la décision est antérieure à son archivage.
        </styled.p>
      </section>
    )
  }
  const standings = new Map<string, MetaDecisionContextStanding[]>()
  for (const standing of context.standings) {
    standings.set(standing.modelId, [...(standings.get(standing.modelId) ?? []), standing])
  }
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={subsectionTitle}>
        Sur quoi repose cette décision
      </h3>
      <styled.dl
        mt="3"
        display="grid"
        gap="5"
        md={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
        lg={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}
      >
        <div>
          <dt className={detailLabel}>Régime de marché</dt>
          <dd className={stripValue}>
            {context.regime ? (
              <>
                {regimeLabel(context.regime.mostLikely)}
                <styled.span display="block" textStyle="xs" color="muted.foreground">
                  {context.regime.probabilities
                    .map(item => `${regimeLabel(item.state)} ${formatRatio(item.probability)}`)
                    .join(', ')}
                </styled.span>
                {context.regime.outOfDistribution ? (
                  <Status tone="attention" label="Hors du cadre connu" />
                ) : null}
              </>
            ) : (
              'Non calculé'
            )}
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Modèles utilisés</dt>
          <dd className={stripValue}>
            {context.models.length === 0
              ? 'Aucun'
              : context.models.map(model => (
                  <styled.span key={`${model.modelId}@${model.version}`} display="block">
                    {modelLabel(model.modelId)}{' '}
                    <styled.span color="muted.foreground">v{model.version}</styled.span>
                  </styled.span>
                ))}
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Preuves des challengers</dt>
          <dd className={stripValue}>
            {standings.size === 0
              ? 'Aucun challenger enregistré'
              : [...standings.entries()].map(([modelId, rows]) => (
                  <styled.span key={modelId} display="block">
                    {modelLabel(modelId)} :{' '}
                    <styled.span color="muted.foreground">
                      {rows
                        .map(
                          row =>
                            `${EVIDENCE_LEVEL_VIEW[row.level].code} à ${horizonLabel(row.horizon)}`
                        )
                        .join(', ')}
                    </styled.span>
                  </styled.span>
                ))}
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Stratégies promues</dt>
          <dd className={stripValue}>
            {context.promotedStrategies.length === 0
              ? 'Aucune : aucune prévision n’incline le plan'
              : context.promotedStrategies.map(strategy => (
                  <styled.span key={strategy} display="block">
                    {modelLabel(strategy)}
                  </styled.span>
                ))}
          </dd>
        </div>
      </styled.dl>
    </section>
  )
}

/** Why the plan beats the alternatives: every option of every resource against doing nothing. */
export function MetaComparison({ meta }: { meta: MetaDecisionViewDto | null }) {
  if (!meta) return null
  return (
    <section aria-labelledby="decision-comparison-title">
      <h2 id="decision-comparison-title" className={sectionTitle}>
        Pourquoi ce plan
      </h2>
      <styled.p mt="2" maxW="3xl" className={mutedText}>
        Chaque option est simulée sur le patrimoine entier, avec les mêmes scénarios, après frais et
        impôts, et comparée à ne rien faire.{' '}
        {meta.rule?.kind === 'robust'
          ? meta.rule.statement
          : 'Une option n’est retenue que si son gain dépasse le minimum de la politique et deux erreurs de simulation.'}{' '}
        Les fourchettes vont du cas plausible défavorable au cas favorable : une simulation n’est
        pas une promesse.
      </styled.p>
      {meta.abstentions.length > 0 ? (
        <styled.ul mt="3" spaceY="2" maxW="3xl">
          {meta.abstentions.map(abstention => (
            <styled.li key={abstention.resource} textStyle="sm" color="foreground">
              <Status tone="attention" label={`Abstention, ${abstention.resourceLabel}`} />
              <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
                « {abstention.candidateLabel} » : {abstention.reason}
              </styled.span>
            </styled.li>
          ))}
        </styled.ul>
      ) : null}
      <styled.div mt="5" spaceY="8">
        <PlanVersusNothing meta={meta} />
        {meta.resources.map(resource => (
          <ResourceComparison
            key={resource.resource}
            resource={resource}
            horizon={meta.decisionHorizon}
          />
        ))}
        <DecisionContext context={meta.context} />
      </styled.div>
    </section>
  )
}

/** Gaps the decision worked around: data issues, assumed returns and unknown correlations. */
export function MissingData({ view }: { view: InvestmentsDecisionView }) {
  const assumed = (view.meta?.forecasts.sources ?? []).filter(
    source => source.source !== 'forecast'
  )
  const issues = [...view.dataQuality.issues, ...(view.meta?.issues ?? [])]
  const unknownValues = view.accounts.filter(account => account.valueEur === null)
  const empty = issues.length === 0 && assumed.length === 0 && unknownValues.length === 0
  return (
    <section aria-labelledby="decision-missing-title">
      <h2 id="decision-missing-title" className={sectionTitle}>
        Données manquantes ou supposées
      </h2>
      {empty ? (
        <styled.p mt="3" className={mutedText}>
          Aucune donnée manquante pour cette décision.
        </styled.p>
      ) : (
        <styled.div
          mt="4"
          display="grid"
          gap="6"
          lg={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
        >
          {assumed.length > 0 || view.meta ? (
            <div>
              <h3 className={subsectionTitle}>Rendements utilisés</h3>
              <styled.p mt="1" textStyle="xs" color="muted.foreground">
                {view.meta?.forecasts.used ?? 0} prévision
                {(view.meta?.forecasts.used ?? 0) > 1 ? 's' : ''} enregistrée
                {(view.meta?.forecasts.used ?? 0) > 1 ? 's' : ''} lue
                {(view.meta?.forecasts.used ?? 0) > 1 ? 's' : ''} par la décision
              </styled.p>
              {assumed.length > 0 ? (
                <ul className={bulletList}>
                  {assumed.map(source => (
                    <styled.li key={source.instrumentId} textStyle="sm">
                      {source.name ?? source.instrumentId} :{' '}
                      {FORECAST_SOURCE_LABEL[source.source].toLowerCase()}
                    </styled.li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {issues.length > 0 || unknownValues.length > 0 ? (
            <div>
              <h3 className={subsectionTitle}>Points à vérifier</h3>
              <ul className={bulletList}>
                {unknownValues.map(account => (
                  <styled.li key={account.accountId} textStyle="sm">
                    {account.displayName} : valeur inconnue
                  </styled.li>
                ))}
                {issues.map(issue => (
                  <styled.li key={issue} textStyle="sm">
                    {issue}
                  </styled.li>
                ))}
              </ul>
            </div>
          ) : null}
        </styled.div>
      )}
    </section>
  )
}
