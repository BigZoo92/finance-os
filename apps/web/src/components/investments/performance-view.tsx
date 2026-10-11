/**
 * Performance view — the engine's predictive skill as the pre-registered test reports it, then
 * how the owner followed the decisions. Averages stay labelled as indicative: only the
 * anytime-valid test crossing its threshold establishes a skill.
 */
import type { PerformanceViewDto } from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Status } from '@finance-os/ui/components'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useId } from 'react'
import {
  edgeStatusView,
  forecastFamilyLabel,
  formatDecimal,
  formatDecisionDate,
  formatRatio,
  formatShortMonth,
  MODEL_KIND_LABEL,
  modelStatusLabel,
} from '@/features/intelligence/labels'
import {
  bulletList,
  dataTable,
  detailLabel,
  mutedText,
  sectionTitle,
  subsectionTitle,
} from './decision-styles'

type Family = PerformanceViewDto['forecasting'][number]
type Model = Family['models'][number]

const metricGrid = css({
  display: 'grid',
  gap: '4',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  md: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})

const metricValue = css({ mt: '1.5', textStyle: 'sm', color: 'foreground' })

const numeric = css({ textStyle: 'financial' })

const modelCard = css({
  rounded: 'surface',
  borderWidth: '1px',
  borderColor: 'border/70',
  bg: 'surface.1',
  px: '4',
  py: '4',
  md: { px: '5' },
})

// Effectively infinite once the test has run away from the threshold.
const formatEValue = (value: number) =>
  value >= 1_000_000 ? 'plus de 1 000 000' : formatDecimal(value, 2)

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className={detailLabel}>{label}</dt>
      <dd className={metricValue}>{children}</dd>
    </div>
  )
}

/** The verdict on skill comes first, before any figure. */
export function EdgeStatus({ performance }: { performance: PerformanceViewDto }) {
  const edge = edgeStatusView(performance.edgeStatus)
  return (
    <section aria-labelledby="performance-edge-title">
      <p className={detailLabel}>Compétence de prévision</p>
      <styled.h2
        id="performance-edge-title"
        mt="2"
        textStyle="xl"
        fontWeight="medium"
        color="foreground"
        md={{ textStyle: '2xl' }}
      >
        {edge.label}
      </styled.h2>
      <styled.p mt="2" maxW="2xl" className={mutedText}>
        Seul le test préenregistré, en franchissant son seuil, établit une compétence. Les moyennes
        affichées restent indicatives.
      </styled.p>
      {performance.forecasting.length > 0 ? (
        <styled.ul mt="4" spaceY="1.5">
          {performance.forecasting.map(family => {
            const status = edgeStatusView(family.comparison.status)
            return (
              <li key={family.family}>
                <Status
                  tone={status.tone}
                  label={
                    <>
                      {forecastFamilyLabel(family.family)} : e-valeur{' '}
                      <span className={numeric}>{formatEValue(family.comparison.eValue)}</span> pour
                      un seuil de{' '}
                      <span className={numeric}>{formatDecimal(family.comparison.threshold)}</span>
                    </>
                  }
                />
              </li>
            )
          })}
        </styled.ul>
      ) : null}
    </section>
  )
}

function ModelSummary({ model }: { model: Model }) {
  const titleId = useId()
  return (
    <article className={modelCard} aria-labelledby={titleId}>
      <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
        <h3 id={titleId} className={subsectionTitle}>
          {MODEL_KIND_LABEL[model.kind]}
        </h3>
        <Badge variant="outline">{modelStatusLabel(model.status)}</Badge>
        <styled.span textStyle="xs" color="muted.foreground">
          Version {model.version}
        </styled.span>
      </styled.div>
      <styled.p mt="2" maxW="3xl" textStyle="sm" lineHeight="relaxed" color="foreground">
        {model.hypothesis}
      </styled.p>
      <styled.dl mt="4" className={metricGrid}>
        <Metric label="Émises">
          <span className={numeric}>{model.issued}</span>
        </Metric>
        <Metric label="Abstentions">
          <span className={numeric}>{model.abstained}</span>
        </Metric>
        <Metric label="Résolues">
          <span className={numeric}>{model.resolved}</span>
        </Metric>
        <Metric label="CRPS moyen">
          {model.meanCrps === null ? (
            <styled.span color="muted.foreground">Non calculable</styled.span>
          ) : (
            <span className={numeric}>{formatDecimal(model.meanCrps)}</span>
          )}
        </Metric>
        <Metric label="Couverture 90 %">
          {model.coverage90 === null ? (
            <styled.span color="muted.foreground">Non calculable</styled.span>
          ) : (
            <span className={numeric}>{formatRatio(model.coverage90)}</span>
          )}
        </Metric>
      </styled.dl>
    </article>
  )
}

function PreRegisteredTest({ family }: { family: Family }) {
  const { comparison, preRegistration } = family
  const status = edgeStatusView(comparison.status)
  return (
    <div>
      <styled.div display="flex" flexWrap="wrap" alignItems="baseline" gap="3">
        <h3 className={subsectionTitle}>Test préenregistré</h3>
        <Status tone={status.tone} label={status.label} />
      </styled.div>
      <styled.dl mt="4" className={metricGrid}>
        <Metric label="Manches comparées">
          <span className={numeric}>{comparison.rounds}</span>
        </Metric>
        <Metric label="e-valeur">
          <span className={numeric}>{formatEValue(comparison.eValue)}</span>
        </Metric>
        <Metric label="Seuil (1/α)">
          <span className={numeric}>{formatDecimal(comparison.threshold)}</span>
        </Metric>
        <Metric label="Amélioration moyenne, indicative">
          {comparison.meanScaledImprovement === null ? (
            <styled.span color="muted.foreground">Non calculable</styled.span>
          ) : (
            <span className={numeric}>{formatDecimal(comparison.meanScaledImprovement, 4)}</span>
          )}
        </Metric>
        <Metric label="Effet minimal visé">
          <span className={numeric}>{formatDecimal(preRegistration.minEffect, 4)}</span>
        </Metric>
        <Metric label="α">
          <span className={numeric}>{formatDecimal(preRegistration.alpha, 4)}</span>
        </Metric>
        <Metric label="Durée maximale">
          <span className={numeric}>{preRegistration.maxDurationDays}</span> jours
        </Metric>
      </styled.dl>
      <styled.div mt="4">
        <p className={detailLabel}>Règle de score</p>
        <styled.p
          mt="1.5"
          maxW="3xl"
          textStyle="financial"
          fontSize="xs"
          lineHeight="relaxed"
          color="foreground"
          overflowWrap="anywhere"
        >
          {preRegistration.scoreRule}
        </styled.p>
      </styled.div>
    </div>
  )
}

function RecentMonths({ family, titleId }: { family: Family; titleId: string }) {
  if (family.recent.length === 0) {
    return <styled.p className={mutedText}>Aucun mois résolu pour le moment.</styled.p>
  }
  return (
    <styled.div overflowX="auto">
      <table className={dataTable} aria-labelledby={titleId}>
        <thead>
          <tr>
            <th scope="col">Mois</th>
            <th scope="col">Réalisé</th>
            <th scope="col">Médiane référence</th>
            <th scope="col">Médiane challenger</th>
          </tr>
        </thead>
        <tbody>
          {family.recent.map(row => (
            <tr key={row.month}>
              <th scope="row">
                <styled.span textStyle="financial" fontSize="xs" fontWeight="normal">
                  {formatShortMonth(row.month)}
                </styled.span>
              </th>
              <td>
                <Amount value={row.outcome} decimals={0} unavailableLabel="Inconnu" />
              </td>
              <td>
                <Amount value={row.referenceMedian} decimals={0} unavailableLabel="Abstention" />
              </td>
              <td>
                <Amount value={row.challengerMedian} decimals={0} unavailableLabel="Abstention" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </styled.div>
  )
}

export function ForecastFamily({ family }: { family: Family }) {
  const titleId = useId()
  const recentId = useId()
  return (
    <section aria-labelledby={titleId}>
      <p className={detailLabel}>{forecastFamilyLabel(family.family)}</p>
      <styled.h2 id={titleId} mt="1.5" className={sectionTitle}>
        {family.target}
      </styled.h2>
      <styled.div mt="5" spaceY="3">
        {family.models.map(model => (
          <ModelSummary key={`${model.modelId}@${model.version}`} model={model} />
        ))}
      </styled.div>
      <styled.div mt="8">
        <PreRegisteredTest family={family} />
      </styled.div>
      <styled.div mt="8" spaceY="3">
        <h3 id={recentId} className={subsectionTitle}>
          Derniers mois
        </h3>
        <RecentMonths family={family} titleId={recentId} />
      </styled.div>
    </section>
  )
}

const episodeLink = css({
  textStyle: 'financial',
  fontSize: 'xs',
  fontWeight: 'normal',
  rounded: 'control',
  color: 'primary',
  textUnderlineOffset: '4px',
  outlineStyle: 'none',
  _hover: { textDecorationLine: 'underline' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
})

/**
 * What following each monthly decision changed against doing nothing, over its horizon. Market
 * effect only; a null figure could not be concluded (an instrument had no price). The delta is
 * shown in neutral ink: one noisy horizon per month proves no skill.
 */
export function Counterfactuals({
  counterfactuals,
}: {
  counterfactuals: PerformanceViewDto['counterfactuals']
}) {
  return (
    <section aria-labelledby="performance-counterfactuals-title">
      <h2 id="performance-counterfactuals-title" className={sectionTitle}>
        Contrefactuels : ne rien faire vs tout suivre
      </h2>
      <styled.ul mt="2" maxW="3xl" className={bulletList} textStyle="sm" color="muted.foreground">
        <li>
          Effet de marché seulement : impôts, frais et rendement des liquidités ne sont pas inclus.
        </li>
        <li>
          Un seul horizon par décision mensuelle : l’écart est bruité et ne prouve aucune
          compétence, même positif.
        </li>
        <li>Non concluant : un instrument échangé n’avait pas de prix.</li>
      </styled.ul>
      {counterfactuals.length === 0 ? (
        <styled.p mt="4" className={mutedText}>
          Aucun horizon écoulé pour le moment.
        </styled.p>
      ) : (
        <styled.div mt="4" overflowX="auto">
          <table className={dataTable} aria-labelledby="performance-counterfactuals-title">
            <thead>
              <tr>
                <th scope="col">Décision</th>
                <th scope="col">Horizon</th>
                <th scope="col">Ordres appliqués</th>
                <th scope="col">Couverture</th>
                <th scope="col">Ne rien faire</th>
                <th scope="col">Tout suivre</th>
                <th scope="col">Écart</th>
              </tr>
            </thead>
            <tbody>
              {counterfactuals.map(row => (
                <tr key={row.episodeId}>
                  <th scope="row">
                    <Link
                      to="/investissements"
                      search={{ decision: row.episodeId }}
                      className={episodeLink}
                    >
                      {formatDecisionDate(row.decidedAt)}
                    </Link>
                  </th>
                  <td>
                    <span className={numeric}>{row.horizonDays}</span> j
                  </td>
                  <td>
                    <span className={numeric}>{row.tradesApplied}</span>
                  </td>
                  <td>
                    {row.coverage === null ? (
                      <styled.span color="muted.foreground">Inconnue</styled.span>
                    ) : (
                      <span className={numeric}>{formatRatio(row.coverage)}</span>
                    )}
                  </td>
                  <td>
                    <Amount
                      value={row.doNothingEur}
                      decimals={0}
                      unavailableLabel="Non concluant"
                    />
                  </td>
                  <td>
                    <Amount value={row.followedEur} decimals={0} unavailableLabel="Non concluant" />
                  </td>
                  <td>
                    <Amount
                      value={row.deltaEur}
                      decimals={0}
                      signed
                      unavailableLabel="Non concluant"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </styled.div>
      )}
    </section>
  )
}

export function DecisionAdherence({ decisions }: { decisions: PerformanceViewDto['decisions'] }) {
  const rows: Array<[string, number]> = [
    ['Décisions', decisions.episodes],
    ['Recommandations à suivre', decisions.actionableRecommendations],
    ['Faites', decisions.executed],
    ['Faites autrement', decisions.modified],
    ['Pas suivies', decisions.notFollowed],
    ['Vues', decisions.acknowledged],
    ['Sans réponse', decisions.unanswered],
  ]
  return (
    <section aria-labelledby="performance-adherence-title">
      <h2 id="performance-adherence-title" className={sectionTitle}>
        Suivi des décisions
      </h2>
      <styled.dl mt="4" className={metricGrid}>
        {rows.map(([label, value]) => (
          <Metric key={label} label={label}>
            <styled.span textStyle="financial" fontSize="lg">
              {value}
            </styled.span>
          </Metric>
        ))}
      </styled.dl>
    </section>
  )
}

export function PerformanceNotes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null
  return (
    <section aria-labelledby="performance-notes-title">
      <h2 id="performance-notes-title" className={subsectionTitle}>
        Limites
      </h2>
      <styled.ul mt="2" textStyle="sm" className={bulletList}>
        {notes.map(note => (
          <li key={note}>{note}</li>
        ))}
      </styled.ul>
    </section>
  )
}
