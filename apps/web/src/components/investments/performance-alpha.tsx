/**
 * AlphaFabric performance — the alpha engine's state first, then the counterfactual portfolios
 * of the latest run, the market forecasts per model and horizon, the research ledger and the
 * shadow decisions. Every figure keeps its sample size or its interval beside it, and a short
 * history says so before any number is read.
 */
import type {
  AlphaEvidenceDto,
  CounterfactualArmDto,
  CounterfactualPortfolioDto,
  ExperimentRegistrationViewDto,
  IntervalDto,
  MarketForecastScoreDto,
  PerformanceViewDto,
  ResearchViewDto,
  ShadowDecisionSummaryDto,
  ShadowScoreboardDto,
} from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Status } from '@finance-os/ui/components'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useId } from 'react'
import {
  alphaStatusLines,
  armLabel,
  EVIDENCE_LEVEL_VIEW,
  formatCheckValue,
  formatSignedRatio,
  GATE_VERDICT_VIEW,
  horizonLabel,
  marketGateCheckLabel,
  modelLabel,
  ratioInterval,
  regimeLabel,
  returnInterval,
  shadowKindLabel,
  SUFFICIENCY_VIEW,
  trialKindLabel,
} from '@/features/intelligence/alpha'
import {
  formatDecimal,
  formatDecisionDate,
  formatRatio,
  modelStatusLabel,
} from '@/features/intelligence/labels'
import { CalibrationChart, GrowthChart, PitHistogram } from './alpha-charts'
import {
  dataTable,
  detailLabel,
  dividedList,
  mutedText,
  sectionTitle,
  subsectionTitle,
} from './decision-styles'

const numeric = css({ textStyle: 'financial' })

const metricGrid = css({
  display: 'grid',
  gap: '4',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  md: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})

const metricValue = css({ mt: '1.5', textStyle: 'sm', color: 'foreground' })

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className={detailLabel}>{label}</dt>
      <dd className={metricValue}>{children}</dd>
    </div>
  )
}

function Unknown({ label = 'Non calculable' }: { label?: string }) {
  return <styled.span color="muted.foreground">{label}</styled.span>
}

/** A figure with its bounds on a second line, in neutral ink. */
function WithInterval({
  interval,
  format,
}: {
  interval: IntervalDto | null
  format: (interval: IntervalDto) => { estimate: string; bounds: string }
}) {
  if (!interval) return <Unknown />
  const text = format(interval)
  return (
    <>
      <span className={numeric}>{text.estimate}</span>
      <styled.span display="block" textStyle="xs" color="muted.foreground">
        <span className={numeric}>{text.bounds}</span>
      </styled.span>
    </>
  )
}

const statusLine = css({
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: '6',
  rowGap: '2',
  fontFamily: 'pixel',
  fontSize: '11px',
  letterSpacing: '0.14em',
  textTransform: 'uppercase',
  color: 'foreground',
  '& li': { display: 'inline-flex', alignItems: 'center', gap: '2' },
})

const statusMark = css({ boxSize: '6px', flexShrink: '0', bg: 'primary' })

/** The laboratory's state, before any figure: forecasting skill and net alpha shown apart. */
export function AlphaStatusBanner({ evidence }: { evidence: AlphaEvidenceDto }) {
  const level = EVIDENCE_LEVEL_VIEW[evidence.level]
  return (
    <section aria-labelledby="alpha-status-title">
      <h2 id="alpha-status-title" className={detailLabel}>
        État du laboratoire de prévision
      </h2>
      <ul className={statusLine} aria-labelledby="alpha-status-title">
        {alphaStatusLines(evidence).map(line => (
          <li key={line.key}>
            <span aria-hidden="true" className={statusMark} />
            {line.label}
          </li>
        ))}
      </ul>
      <styled.div
        mt="3"
        display="flex"
        flexWrap="wrap"
        alignItems="center"
        columnGap="5"
        rowGap="2"
      >
        <Status tone={level.tone} label={`Niveau de preuve ${level.code} ${level.label}`} />
        {evidence.since ? (
          <styled.span textStyle="xs" color="muted.foreground">
            Prévisions prospectives depuis le {formatDecisionDate(evidence.since)}
          </styled.span>
        ) : null}
      </styled.div>
      <styled.p mt="2" maxW="3xl" className={mutedText}>
        Un backtest ou une simulation n’est jamais une preuve prospective. Une prévision promue
        prévoit mieux que la référence, sans plus : seule une stratégie promue par le test de
        stratégie préenregistré, nette de frais et d’impôts, incline une décision et démontre un
        alpha net.
      </styled.p>
    </section>
  )
}

function ArmReturns({ arms }: { arms: CounterfactualArmDto[] }) {
  const titleId = useId()
  return (
    <div>
      <h3 id={titleId} className={subsectionTitle}>
        Rendement et rendement actif
      </h3>
      <styled.div mt="2" overflowX="auto">
        <table className={dataTable} aria-labelledby={titleId}>
          <thead>
            <tr>
              <th scope="col">Portefeuille</th>
              <th scope="col">Mois</th>
              <th scope="col">Valeur finale</th>
              <th scope="col">Rendement annualisé</th>
              <th scope="col">Rendement actif vs référence passive</th>
              <th scope="col">Rendement actif vs ne rien faire</th>
            </tr>
          </thead>
          <tbody>
            {arms.map(arm => (
              <tr key={arm.arm}>
                <th scope="row">{armLabel(arm.arm)}</th>
                <td>
                  <span className={numeric}>{arm.months}</span>
                </td>
                <td>
                  <Amount value={arm.finalValueEur} decimals={0} unavailableLabel="Inconnue" />
                </td>
                <td>
                  {arm.cagr === null ? (
                    <Unknown />
                  ) : (
                    <span className={numeric}>{formatSignedRatio(arm.cagr)}</span>
                  )}
                </td>
                <td>
                  {arm.arm === 'PASSIVE_REFERENCE' ? (
                    <Unknown label="Référence" />
                  ) : (
                    <WithInterval interval={arm.alphaVsPassive} format={returnInterval} />
                  )}
                </td>
                <td>
                  {arm.arm === 'DO_NOTHING' ? (
                    <Unknown label="Référence" />
                  ) : (
                    <WithInterval interval={arm.alphaVsDoNothing} format={returnInterval} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </styled.div>
    </div>
  )
}

const ratioOrUnknown = (value: number | null) =>
  value === null ? <Unknown /> : <span className={numeric}>{formatRatio(value)}</span>

const decimalOrUnknown = (value: number | null) =>
  value === null ? <Unknown /> : <span className={numeric}>{formatDecimal(value, 2)}</span>

function ArmRisks({ arms }: { arms: CounterfactualArmDto[] }) {
  const titleId = useId()
  return (
    <div>
      <h3 id={titleId} className={subsectionTitle}>
        Risque et coûts
      </h3>
      <styled.div mt="2" overflowX="auto">
        <table className={dataTable} aria-labelledby={titleId}>
          <thead>
            <tr>
              <th scope="col">Portefeuille</th>
              <th scope="col">Volatilité</th>
              <th scope="col">Sharpe</th>
              <th scope="col">Sortino</th>
              <th scope="col">Calmar</th>
              <th scope="col">Perte max</th>
              <th scope="col">Pire 5 % mensuel</th>
              <th scope="col">Rotation par an</th>
              <th scope="col">Frais</th>
              <th scope="col">Impôts</th>
            </tr>
          </thead>
          <tbody>
            {arms.map(arm => (
              <tr key={arm.arm}>
                <th scope="row">{armLabel(arm.arm)}</th>
                <td>{ratioOrUnknown(arm.volatility)}</td>
                <td>{decimalOrUnknown(arm.sharpe)}</td>
                <td>{decimalOrUnknown(arm.sortino)}</td>
                <td>{decimalOrUnknown(arm.calmar)}</td>
                <td>{ratioOrUnknown(arm.maxDrawdown)}</td>
                <td>{ratioOrUnknown(arm.expectedShortfall95)}</td>
                <td>{ratioOrUnknown(arm.turnover)}</td>
                <td>
                  <Amount value={arm.feesEur} decimals={0} unavailableLabel="Inconnus" />
                </td>
                <td>
                  <Amount value={arm.taxesEur} decimals={0} unavailableLabel="Inconnus" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </styled.div>
    </div>
  )
}

/** Counterfactual portfolios of the latest run: same prices, fills, fees and taxes for every arm. */
export function CounterfactualPortfolios({ portfolio }: { portfolio: CounterfactualPortfolioDto }) {
  const sufficiency = SUFFICIENCY_VIEW[portfolio.sufficiency]
  return (
    <section aria-labelledby="performance-portfolio-title">
      <h2 id="performance-portfolio-title" className={sectionTitle}>
        Portefeuilles contrefactuels
      </h2>
      {portfolio.status === 'no_runs' ? (
        <styled.p mt="3" maxW="3xl" className={mutedText}>
          Aucun portefeuille rejoué pour le moment : le calcul quotidien attend des décisions
          enregistrées avec leur comparaison chiffrée.
        </styled.p>
      ) : (
        <>
          <styled.p mt="2" maxW="3xl" className={mutedText}>
            Chaque portefeuille repart du foyer à la première décision et suit une règle sur les
            options enregistrées au moment de décider, sur les mêmes prix, frais et impôts.
          </styled.p>
          <styled.dl mt="4" className={metricGrid}>
            <Metric label="Période">
              {formatDecisionDate(portfolio.fromDate)} au {formatDecisionDate(portfolio.toDate)}
            </Metric>
            <Metric label="Mois observés">
              <span className={numeric}>{portfolio.months}</span>
            </Metric>
            <Metric label="Décisions rejouées">
              <span className={numeric}>{portfolio.episodes}</span>
            </Metric>
            <Metric label="Calculé le">{formatDecisionDate(portfolio.computedAt)}</Metric>
          </styled.dl>
          <styled.div
            mt="4"
            borderLeftWidth="2px"
            borderColor={sufficiency.tone === 'attention' ? 'warning' : 'border'}
            pl="3"
          >
            <Status tone={sufficiency.tone} label={sufficiency.label} />
            <styled.p mt="1" textStyle="sm" color="muted.foreground">
              {sufficiency.detail}
            </styled.p>
          </styled.div>
          <styled.div mt="6">
            <GrowthChart growth={portfolio.growth} />
          </styled.div>
          <styled.div mt="6" spaceY="8">
            <ArmReturns arms={portfolio.arms} />
            <ArmRisks arms={portfolio.arms} />
          </styled.div>
        </>
      )}
    </section>
  )
}

export const forecastKey = (row: Pick<MarketForecastScoreDto, 'modelId' | 'horizon'>) =>
  `${row.modelId}@${row.horizon}`

const rowLink = css({
  display: 'inline-flex',
  minH: '11',
  alignItems: 'center',
  rounded: 'control',
  color: 'primary',
  textUnderlineOffset: '4px',
  outlineStyle: 'none',
  _hover: { textDecorationLine: 'underline' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  sm: { minH: '0' },
})

function ForecastDetail({ row }: { row: MarketForecastScoreDto }) {
  const titleId = useId()
  const measurable = row.calibration.some(bucket => bucket.measurable)
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={subsectionTitle}>
        {modelLabel(row.modelId)} à {horizonLabel(row.horizon)}
      </h3>
      <styled.div
        mt="4"
        display="grid"
        gap="8"
        md={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
      >
        <div>
          <p className={detailLabel}>Histogramme des PIT</p>
          <styled.p mt="1" mb="3" textStyle="xs" color="muted.foreground">
            Plat si le modèle est calibré. Ligne pointillée : la hauteur attendue.
            {row.pitUniformity
              ? ` Test d’uniformité : p = ${formatDecimal(row.pitUniformity.pValue, 3)}.`
              : ' Test d’uniformité à partir de 20 résolutions.'}
          </styled.p>
          {row.pitHistogram.length > 0 ? (
            <PitHistogram
              counts={row.pitHistogram}
              label={`Histogramme des PIT, ${modelLabel(row.modelId)} à ${horizonLabel(row.horizon)}`}
            />
          ) : (
            <Unknown label="Aucune résolution" />
          )}
        </div>
        <div>
          <p className={detailLabel}>Fiabilité de P(r &gt; 0)</p>
          <styled.p mt="1" mb="3" textStyle="xs" color="muted.foreground">
            Probabilité annoncée contre fréquence réalisée, intervalle de Wilson au nombre effectif.{' '}
            {measurable
              ? 'Points pleins : classes mesurables.'
              : 'Aucune classe n’atteint encore 30 résolutions effectives : calibration pas encore mesurable.'}
          </styled.p>
          {row.calibration.length > 0 ? (
            <CalibrationChart
              buckets={row.calibration}
              label={`Fiabilité de P(r > 0), ${modelLabel(row.modelId)} à ${horizonLabel(row.horizon)}`}
            />
          ) : (
            <Unknown label="Aucune résolution" />
          )}
        </div>
      </styled.div>
    </section>
  )
}

/** Market forecasts per model and horizon, then the detail of the selected one. */
export function MarketForecasts({
  marketForecasts,
  selected,
}: {
  marketForecasts: PerformanceViewDto['marketForecasts']
  selected: string | undefined
}) {
  const titleId = useId()
  const rows = marketForecasts.rows
  const detail =
    rows.find(row => forecastKey(row) === selected) ?? rows.find(row => row.resolved > 0) ?? null
  return (
    <section aria-labelledby="performance-market-title">
      <h2 id="performance-market-title" className={sectionTitle}>
        Prévisions de marché
      </h2>
      <styled.p mt="2" maxW="3xl" className={mutedText}>
        Prévisions enregistrées avant leur résultat, résolues sur les{' '}
        {Math.round(marketForecasts.windowDays / 30)} derniers mois. Les fenêtres qui se chevauchent
        ne comptent qu’une fois : c’est le nombre effectif qui borne les intervalles.
      </styled.p>
      {rows.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune prévision de marché enregistrée pour le moment.
        </styled.p>
      ) : (
        <>
          <styled.div mt="4" overflowX="auto">
            <table className={dataTable} aria-labelledby="performance-market-title">
              <thead>
                <tr>
                  <th scope="col">Modèle</th>
                  <th scope="col">Horizon</th>
                  <th scope="col">Preuve</th>
                  <th scope="col">Émises</th>
                  <th scope="col">Abstentions</th>
                  <th scope="col">Résolues (effectives)</th>
                  <th scope="col">CRPS moyen</th>
                  <th scope="col">Brier P(r &gt; 0)</th>
                  <th scope="col">Couverture 90 %</th>
                  <th scope="col" id={titleId}>
                    Détail
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => {
                  const level = EVIDENCE_LEVEL_VIEW[row.evidenceLevel]
                  const key = forecastKey(row)
                  return (
                    <tr key={`${key}@${row.version}`}>
                      <th scope="row">
                        <styled.span display="block">{modelLabel(row.modelId)}</styled.span>
                        <styled.span display="block" textStyle="xs" color="muted.foreground">
                          {row.status ? modelStatusLabel(row.status) : 'Non enregistré'}
                        </styled.span>
                      </th>
                      <td>{horizonLabel(row.horizon)}</td>
                      <td>
                        {row.kind === 'reference' ? (
                          <Unknown label="Référence" />
                        ) : (
                          <Status tone={level.tone} label={level.code} />
                        )}
                      </td>
                      <td>
                        <span className={numeric}>{row.issued}</span>
                      </td>
                      <td>
                        <span className={numeric}>{row.abstained}</span>
                      </td>
                      <td>
                        <span className={numeric}>
                          {row.resolved} ({row.effectiveResolutions})
                        </span>
                      </td>
                      <td>
                        {row.meanCrps === null ? (
                          <Unknown />
                        ) : (
                          <span className={numeric}>{formatDecimal(row.meanCrps, 4)}</span>
                        )}
                      </td>
                      <td>
                        {row.meanBrierPositive === null ? (
                          <Unknown />
                        ) : (
                          <span className={numeric}>{formatDecimal(row.meanBrierPositive, 3)}</span>
                        )}
                      </td>
                      <td>
                        <WithInterval interval={row.coverage90} format={ratioInterval} />
                      </td>
                      <td>
                        {row.resolved > 0 ? (
                          <Link
                            to="/investissements/performance"
                            search={{ forecast: key }}
                            resetScroll={false}
                            className={rowLink}
                            aria-current={
                              detail && forecastKey(detail) === key ? 'true' : undefined
                            }
                          >
                            Voir
                          </Link>
                        ) : (
                          <Unknown label="Rien à voir" />
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </styled.div>
          {detail ? (
            <styled.div mt="8">
              <ForecastDetail row={detail} />
            </styled.div>
          ) : null}
        </>
      )}
    </section>
  )
}

function CheckList({
  checks,
}: {
  checks: NonNullable<ExperimentRegistrationViewDto['latest']>['checks']
}) {
  return (
    <styled.ul mt="2" className={dividedList}>
      {checks.map(check => (
        <styled.li key={check.id} py="2">
          <Status
            tone={check.passed ? 'positive' : 'attention'}
            label={`${marketGateCheckLabel(check.id)} : ${check.passed ? 'rempli' : 'non rempli'}`}
          />
          <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
            Mesuré <span className={numeric}>{formatCheckValue(check.value)}</span>, seuil{' '}
            <span className={numeric}>{formatCheckValue(check.threshold)}</span>
          </styled.span>
        </styled.li>
      ))}
    </styled.ul>
  )
}

const disclosureSummary = css({
  display: 'inline-flex',
  minH: '11',
  cursor: 'pointer',
  alignItems: 'center',
  rounded: 'control',
  textStyle: 'xs',
  color: 'primary',
  outlineStyle: 'none',
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  sm: { minH: '0' },
})

function Registrations({ registrations }: { registrations: ResearchViewDto['registrations'] }) {
  const titleId = useId()
  if (registrations.length === 0) {
    return (
      <styled.p className={mutedText}>Aucune expérience préenregistrée pour le moment.</styled.p>
    )
  }
  return (
    <styled.div overflowX="auto">
      <table className={dataTable} aria-labelledby={titleId}>
        <caption id={titleId} className={css({ srOnly: true })}>
          Expériences préenregistrées
        </caption>
        <thead>
          <tr>
            <th scope="col">Expérience</th>
            <th scope="col">Enregistrée le</th>
            <th scope="col">Évaluations</th>
            <th scope="col">Dernier verdict</th>
          </tr>
        </thead>
        <tbody>
          {registrations.map(row => {
            const verdict = row.latest ? GATE_VERDICT_VIEW[row.latest.verdict] : null
            const failing = row.latest?.checks.filter(check => !check.passed).length ?? 0
            return (
              <tr key={row.hash}>
                <th scope="row">
                  <styled.span display="block">
                    {modelLabel(row.modelId)}
                    {row.horizon ? ` à ${horizonLabel(row.horizon)}` : ''}
                  </styled.span>
                  <styled.span
                    display="block"
                    textStyle="xs"
                    color="muted.foreground"
                    fontFamily="mono"
                  >
                    {row.hash.slice(0, 12)}
                  </styled.span>
                </th>
                <td>{formatDecisionDate(row.registeredAt)}</td>
                <td>
                  <span className={numeric}>{row.evaluations}</span>
                </td>
                <td>
                  {verdict && row.latest ? (
                    <styled.div textAlign="left" whiteSpace="normal" minW="14rem">
                      <Status tone={verdict.tone} label={verdict.label} />
                      <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
                        {formatDecisionDate(row.latest.evaluatedAt)},{' '}
                        {row.latest.evidenceKind === 'prospective'
                          ? 'preuves prospectives'
                          : 'backtest'}
                      </styled.span>
                      <details>
                        <summary className={disclosureSummary}>
                          {failing === 0
                            ? 'Tous les contrôles remplis'
                            : `${failing} contrôle${failing > 1 ? 's' : ''} non rempli${failing > 1 ? 's' : ''}`}
                        </summary>
                        <CheckList checks={row.latest.checks} />
                      </details>
                    </styled.div>
                  ) : (
                    <Unknown label="Pas encore évaluée" />
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </styled.div>
  )
}

const MODEL_GROUPS: Array<{ title: string; statuses: Set<string | null> }> = [
  { title: 'Champions de prévision', statuses: new Set(['champion']) },
  {
    title: 'Challengers en observation',
    statuses: new Set(['shadow', 'research', 'proposed', null]),
  },
  {
    title: 'Rejetés, retirés ou rétrogradés',
    statuses: new Set(['rejected', 'rolled_back', 'retired']),
  },
]

function ModelHistory({ models }: { models: ResearchViewDto['models'] }) {
  return (
    <styled.div display="grid" gap="6" lg={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
      {MODEL_GROUPS.map(group => {
        const members = models.filter(model => group.statuses.has(model.status))
        return (
          <div key={group.title}>
            <h4 className={subsectionTitle}>{group.title}</h4>
            {members.length === 0 ? (
              <styled.p mt="2" className={mutedText}>
                Aucun.
              </styled.p>
            ) : (
              <styled.ul mt="2" className={dividedList}>
                {members.map(model => (
                  <styled.li key={`${model.modelId}@${model.version}`} py="3">
                    <styled.p textStyle="sm" fontWeight="medium" color="foreground">
                      {modelLabel(model.modelId)}
                    </styled.p>
                    <styled.ol mt="1" spaceY="1">
                      {model.history.map(event => (
                        <styled.li
                          key={`${event.decidedAt}-${event.to}`}
                          textStyle="xs"
                          color={event.to === 'rolled_back' ? 'warning' : 'muted.foreground'}
                        >
                          {formatDecisionDate(event.decidedAt)} :{' '}
                          {event.from ? `${modelStatusLabel(event.from)} puis ` : ''}
                          {modelStatusLabel(event.to)}
                        </styled.li>
                      ))}
                    </styled.ol>
                  </styled.li>
                ))}
              </styled.ul>
            )}
          </div>
        )
      })}
    </styled.div>
  )
}

function Regime({ regime }: { regime: ResearchViewDto['regime'] }) {
  if (!regime) {
    return <styled.p className={mutedText}>Aucun régime de marché calculé.</styled.p>
  }
  return (
    <styled.dl className={metricGrid}>
      <Metric label="Régime le plus probable">{regimeLabel(regime.mostLikely)}</Metric>
      <Metric label="Probabilités">
        {regime.probabilities.map(item => (
          <styled.span key={item.state} display="block">
            {regimeLabel(item.state)}{' '}
            <span className={numeric}>{formatRatio(item.probability)}</span>
          </styled.span>
        ))}
      </Metric>
      <Metric label="Hors du cadre connu">
        <Status
          tone={regime.outOfDistribution ? 'attention' : 'neutral'}
          label={regime.outOfDistribution ? 'Oui' : 'Non'}
        />
      </Metric>
      <Metric label="Rupture récente">
        <Status
          tone={regime.changepoint ? 'attention' : 'neutral'}
          label={regime.changepoint ? 'Détectée' : 'Aucune'}
        />
        <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
          Au {formatDecisionDate(regime.asOf)}
          {regime.missingDimensions > 0
            ? `, ${regime.missingDimensions} dimension${regime.missingDimensions > 1 ? 's' : ''} sans donnée`
            : ''}
        </styled.span>
      </Metric>
    </styled.dl>
  )
}

/** Every trial and every gate verdict, failures included, then the models and the regime. */
export function ResearchLedger({ research }: { research: ResearchViewDto }) {
  return (
    <section aria-labelledby="performance-research-title">
      <h2 id="performance-research-title" className={sectionTitle}>
        Registre de recherche
      </h2>
      <styled.dl mt="4" className={metricGrid}>
        <Metric label="Essais enregistrés">
          <styled.span textStyle="financial" fontSize="lg">
            {research.trials.total}
          </styled.span>
          {research.trials.byKind.length > 0 ? (
            <styled.span display="block" mt="1" textStyle="xs" color="muted.foreground">
              {research.trials.byKind
                .map(row => `${row.count} ${trialKindLabel(row.kind, row.count)}`)
                .join(', ')}
            </styled.span>
          ) : null}
        </Metric>
        <Metric label="Évaluations de porte">
          <styled.span textStyle="financial" fontSize="lg">
            {research.evaluations.total}
          </styled.span>
        </Metric>
        <Metric label="Promotions">
          <styled.span textStyle="financial" fontSize="lg">
            {research.evaluations.promote}
          </styled.span>
        </Metric>
        <Metric label="Rejets">
          <styled.span textStyle="financial" fontSize="lg">
            {research.evaluations.reject}
          </styled.span>
        </Metric>
      </styled.dl>
      <styled.p mt="3" maxW="3xl" textStyle="xs" color="muted.foreground">
        Rien n’est effacé : un essai sans résultat et une expérience rejetée restent comptés, car
        ils fixent le nombre d’essais des statistiques corrigées.
      </styled.p>
      <styled.div mt="8" spaceY="8">
        <div>
          <h3 className={subsectionTitle}>Expériences préenregistrées</h3>
          <styled.div mt="3">
            <Registrations registrations={research.registrations} />
          </styled.div>
        </div>
        <div>
          <h3 className={subsectionTitle}>Modèles et historique</h3>
          <styled.div mt="3">
            <ModelHistory models={research.models} />
          </styled.div>
        </div>
        <div>
          <h3 className={subsectionTitle}>Régime de marché</h3>
          <styled.div mt="3">
            <Regime regime={research.regime} />
          </styled.div>
        </div>
      </styled.div>
    </section>
  )
}

function Scoreboard({ board }: { board: ShadowScoreboardDto }) {
  const titleId = useId()
  const decided = board.selectionConfirmed + board.shadowBetter
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={subsectionTitle}>
        À {horizonLabel(board.horizon)}
      </h3>
      {board.scored === 0 ? (
        <styled.p mt="2" className={mutedText}>
          Rien à évaluer avant que l’horizon de {horizonLabel(board.horizon)} soit écoulé pour une
          première décision.
        </styled.p>
      ) : (
        <styled.dl mt="3" className={metricGrid}>
          <Metric label="Choix confirmé">
            <span className={numeric}>
              {board.selectionConfirmed} sur {decided}
            </span>
            {board.confirmedShare ? (
              <styled.span display="block" textStyle="xs" color="muted.foreground">
                <span className={numeric}>{ratioInterval(board.confirmedShare).estimate}</span> (
                <span className={numeric}>{ratioInterval(board.confirmedShare).bounds}</span>)
              </styled.span>
            ) : null}
          </Metric>
          <Metric label="Option écartée meilleure">
            <span className={numeric}>{board.shadowBetter}</span>
            <styled.span display="block" textStyle="xs" color="muted.foreground">
              {board.ties} égalité{board.ties > 1 ? 's' : ''}
            </styled.span>
          </Metric>
          <Metric label="Écart moyen, écartée moins choix">
            {board.meanRealisedDifferenceEur ? (
              <>
                <Amount value={board.meanRealisedDifferenceEur.estimate} decimals={0} signed />
                <styled.span display="block" textStyle="xs" color="muted.foreground">
                  <Amount value={board.meanRealisedDifferenceEur.lower} decimals={0} signed /> à{' '}
                  <Amount value={board.meanRealisedDifferenceEur.upper} decimals={0} signed />
                </styled.span>
              </>
            ) : (
              <Unknown />
            )}
          </Metric>
          <Metric label="Test du signe">
            {board.signTestPValue === null ? (
              <Unknown />
            ) : (
              <span className={numeric}>p = {formatDecimal(board.signTestPValue, 3)}</span>
            )}
            {board.meanExAnteMarginEur === null ? null : (
              <styled.span display="block" textStyle="xs" color="muted.foreground">
                Marge attendue <Amount value={board.meanExAnteMarginEur} decimals={0} signed />
              </styled.span>
            )}
          </Metric>
        </styled.dl>
      )}
    </section>
  )
}

/**
 * Does the advisor's choice beat what it rejected? Every serious alternative is frozen at
 * decision time, then replayed against the selection once a horizon has passed (same prices,
 * costs and taxes, only that choice swapped). The sign test asks whether the ranking beats a
 * coin; outcomes of one decision are not independent, so it stays indicative until many.
 */
export function ShadowDecisions({ shadow }: { shadow: ShadowDecisionSummaryDto }) {
  const titleId = useId()
  return (
    <section aria-labelledby="performance-shadow-title">
      <h2 id="performance-shadow-title" className={sectionTitle}>
        Le choix bat-il ce qu’il a écarté ?
      </h2>
      <styled.p mt="2" maxW="3xl" className={mutedText}>
        Les options sérieuses non retenues sont figées au moment de décider, puis rejouées contre le
        choix une fois l’horizon passé, après frais et impôts. Un résultat isolé ne prouve rien :
        seul le décompte sur de nombreuses décisions dit si le classement fait mieux qu’une pièce.
      </styled.p>
      <styled.dl mt="4" className={metricGrid}>
        <Metric label="Options écartées enregistrées">
          <span className={numeric}>{shadow.decisions}</span>
        </Metric>
        <Metric label="Évaluations">
          <span className={numeric}>{shadow.scored}</span>
        </Metric>
      </styled.dl>
      <styled.div
        mt="6"
        display="grid"
        gap="8"
        lg={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
      >
        {shadow.horizons.map(board => (
          <Scoreboard key={board.horizon} board={board} />
        ))}
      </styled.div>
      {shadow.byKind.length > 0 ? (
        <styled.div mt="6" overflowX="auto">
          <table className={dataTable} aria-labelledby={titleId}>
            <caption id={titleId} className={css({ srOnly: true })}>
              Options écartées par type
            </caption>
            <thead>
              <tr>
                <th scope="col">Option écartée</th>
                <th scope="col">Enregistrées</th>
                <th scope="col">Évaluations</th>
              </tr>
            </thead>
            <tbody>
              {shadow.byKind.map(row => (
                <tr key={`${row.kind}-${row.origin}`}>
                  <th scope="row">
                    {shadowKindLabel(row.kind)}
                    {row.origin === 'satellite_shadow' ? (
                      <Badge variant="outline" ml="2">
                        Non promue
                      </Badge>
                    ) : null}
                  </th>
                  <td>
                    <span className={numeric}>{row.decisions}</span>
                  </td>
                  <td>
                    <span className={numeric}>{row.scored}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </styled.div>
      ) : null}
    </section>
  )
}
