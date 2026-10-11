/**
 * Lab sections — the isolation statement, calibration of the owner's probabilities, hypotheses,
 * theses and the log of opportunities seen and discarded. Read-only views; the admin forms live
 * in `lab-forms.tsx`.
 */
import type { LabViewDto } from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Button, Status } from '@finance-os/ui/components'
import { type ReactNode, useId, useState } from 'react'
import {
  bulletList,
  detailLabel,
  dividedList,
  mutedText,
  sectionTitle,
  subsectionTitle,
} from '@/components/investments/decision-styles'
import {
  HYPOTHESIS_STATUS_VIEW,
  isResolvable,
  type LabHypothesis,
  type LabThesis,
  OPPORTUNITY_DISPOSITION_LABEL,
  outcomeLabel,
  scannerLabel,
  THESIS_BOOK_LABEL,
  THESIS_STATUS_VIEW,
} from '@/features/intelligence/lab'
import { formatDecimal, formatDecisionDate, formatRatio } from '@/features/intelligence/labels'
import { HypothesisForm, ResolutionForm, ThesisForm } from './lab-forms'

const ISOLATION_FALLBACK = 'Le laboratoire n’influence aucune décision.'

const card = css({
  rounded: 'surface',
  borderWidth: '1px',
  borderColor: 'border/70',
  bg: 'surface.1',
  px: '4',
  py: '4',
  md: { px: '5' },
})

const metaGrid = css({
  mt: '4',
  display: 'grid',
  gap: '3',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  md: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})

const metaValue = css({ mt: '1', textStyle: 'sm', color: 'foreground' })

const smallButton = { size: 'sm', minH: '11', sm: { minH: '8' } } as const

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className={detailLabel}>{label}</dt>
      <dd className={metaValue}>{children}</dd>
    </div>
  )
}

function TextBlock({ label, items }: { label: string; items: string[] }) {
  return (
    <div>
      <p className={detailLabel}>{label}</p>
      {items.length === 0 ? (
        <styled.p mt="1.5" textStyle="sm" color="muted.foreground">
          Aucun
        </styled.p>
      ) : (
        <styled.ul textStyle="sm" className={bulletList}>
          {items.map(item => (
            <li key={item}>{item}</li>
          ))}
        </styled.ul>
      )}
    </div>
  )
}

/** Stated first and on every state of the page: the lab cannot reach a decision. */
export function LabIsolation({ statement }: { statement: string | undefined }) {
  return (
    <styled.div
      role="note"
      rounded="surface"
      borderWidth="1px"
      borderColor="border"
      bg="surface.1"
      borderLeftWidth="2px"
      borderLeftColor="primary"
      px="4"
      py="3"
    >
      <styled.p textStyle="sm" fontWeight="semibold" color="foreground">
        {statement ?? ISOLATION_FALLBACK}
      </styled.p>
    </styled.div>
  )
}

export function CalibrationSummary({ calibration }: { calibration: LabViewDto['calibration'] }) {
  return (
    <section aria-labelledby="lab-calibration-title">
      <h2 id="lab-calibration-title" className={sectionTitle}>
        Calibration
      </h2>
      <styled.dl mt="3" className={metaGrid}>
        <Meta label="Hypothèses résolues">
          <styled.span textStyle="financial">{calibration.resolved}</styled.span>
        </Meta>
        <Meta label="Brier moyen">
          {calibration.meanBrier === null ? (
            <styled.span color="muted.foreground">Non calculable</styled.span>
          ) : (
            <styled.span textStyle="financial">
              {formatDecimal(calibration.meanBrier, 4)}
            </styled.span>
          )}
        </Meta>
        <Meta label="Référence (50 %)">
          <styled.span textStyle="financial">
            {formatDecimal(calibration.referenceBrier, 4)}
          </styled.span>
        </Meta>
      </styled.dl>
      <styled.p mt="3" maxW="2xl" className={mutedText}>
        Plus bas est mieux calibré. Quelques résolutions ne suffisent pas à conclure.
      </styled.p>
    </section>
  )
}

function HypothesisCard({
  hypothesis,
  canResolve,
}: {
  hypothesis: LabHypothesis
  canResolve: boolean
}) {
  const titleId = useId()
  const [resolving, setResolving] = useState(false)
  const [resolved, setResolved] = useState(false)
  const status = HYPOTHESIS_STATUS_VIEW[hypothesis.status]
  return (
    <article className={card} aria-labelledby={titleId}>
      <styled.div display="flex" flexWrap="wrap" alignItems="baseline" gap="3">
        <h3 id={titleId} className={subsectionTitle}>
          {hypothesis.title}
        </h3>
        <Status tone={status.tone} label={status.label} />
        {hypothesis.version > 1 ? (
          <styled.span textStyle="xs" color="muted.foreground">
            Version {hypothesis.version}
          </styled.span>
        ) : null}
      </styled.div>
      <styled.p mt="2" maxW="3xl" textStyle="sm" lineHeight="relaxed" color="foreground">
        {hypothesis.statement}
      </styled.p>
      <styled.p mt="2" maxW="3xl" className={mutedText}>
        Réfutée si : {hypothesis.falsification}
      </styled.p>
      <dl className={metaGrid}>
        <Meta label="Probabilité">
          {hypothesis.probability === null ? (
            <styled.span color="muted.foreground">Inconnue</styled.span>
          ) : (
            <styled.span textStyle="financial">{formatRatio(hypothesis.probability)}</styled.span>
          )}
        </Meta>
        <Meta label="Résolution le">
          {formatDecisionDate(hypothesis.resolvesOn) ?? (
            <styled.span color="muted.foreground">Non fixée</styled.span>
          )}
        </Meta>
        <Meta label="Issue">{outcomeLabel(hypothesis.outcome)}</Meta>
        <Meta label="Brier">
          {hypothesis.brier === null ? (
            <styled.span color="muted.foreground">Non noté</styled.span>
          ) : (
            <styled.span textStyle="financial">{formatDecimal(hypothesis.brier, 4)}</styled.span>
          )}
        </Meta>
      </dl>
      {canResolve && !resolving && !resolved ? (
        <styled.div mt="4">
          <Button
            type="button"
            variant="outline"
            {...smallButton}
            aria-label={`Résoudre ${hypothesis.title}`}
            onClick={() => setResolving(true)}
          >
            Résoudre
          </Button>
        </styled.div>
      ) : null}
      {canResolve && resolving ? (
        <ResolutionForm
          hypothesisId={hypothesis.hypothesisId}
          title={hypothesis.title}
          onDone={saved => {
            setResolving(false)
            setResolved(saved)
          }}
        />
      ) : null}
      {resolved ? (
        <styled.output display="block" mt="3">
          <Status tone="positive" label="Résolution enregistrée" />
        </styled.output>
      ) : null}
    </article>
  )
}

export function HypothesisList({
  hypotheses,
  canEdit,
  today,
}: {
  hypotheses: LabViewDto['hypotheses']
  canEdit: boolean
  today: string | null
}) {
  const [adding, setAdding] = useState(false)
  const [saved, setSaved] = useState(false)
  return (
    <section aria-labelledby="lab-hypotheses-title">
      <styled.div
        display="flex"
        flexWrap="wrap"
        alignItems="baseline"
        justifyContent="space-between"
        gap="3"
      >
        <h2 id="lab-hypotheses-title" className={sectionTitle}>
          Hypothèses
        </h2>
        {canEdit && !adding ? (
          <Button
            type="button"
            variant="outline"
            {...smallButton}
            onClick={() => {
              setSaved(false)
              setAdding(true)
            }}
          >
            Nouvelle hypothèse
          </Button>
        ) : null}
      </styled.div>
      {saved ? (
        <styled.output display="block" mt="3">
          <Status tone="positive" label="Hypothèse enregistrée" />
        </styled.output>
      ) : null}
      {canEdit && adding ? (
        <HypothesisForm
          today={today}
          onDone={done => {
            setAdding(false)
            setSaved(done)
          }}
        />
      ) : null}
      {hypotheses.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune hypothèse enregistrée.
        </styled.p>
      ) : (
        <styled.div mt="4" spaceY="3">
          {hypotheses.map(hypothesis => (
            <HypothesisCard
              key={hypothesis.hypothesisId}
              hypothesis={hypothesis}
              canResolve={canEdit && isResolvable(hypothesis, today)}
            />
          ))}
        </styled.div>
      )}
    </section>
  )
}

function ThesisCard({ thesis }: { thesis: LabThesis }) {
  const titleId = useId()
  const status = THESIS_STATUS_VIEW[thesis.status]
  return (
    <article className={card} aria-labelledby={titleId}>
      <styled.div display="flex" flexWrap="wrap" alignItems="baseline" gap="3">
        <h3 id={titleId} className={subsectionTitle}>
          {thesis.subject}
        </h3>
        <Status tone={status.tone} label={status.label} />
        <Badge variant="outline">{THESIS_BOOK_LABEL[thesis.book]}</Badge>
        <styled.span textStyle="xs" color="muted.foreground">
          Revue le {formatDecisionDate(thesis.reviewBy)}
        </styled.span>
      </styled.div>
      <styled.p mt="2" maxW="3xl" textStyle="sm" lineHeight="relaxed" color="foreground">
        {thesis.claim}
      </styled.p>
      <styled.div
        mt="4"
        display="grid"
        gap="5"
        md={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
      >
        <TextBlock label="Hypothèses" items={thesis.assumptions} />
        <TextBlock label="Invalidée si" items={thesis.invalidation} />
        <TextBlock label="Éléments pour" items={thesis.evidenceFor} />
        <TextBlock label="Éléments contre" items={thesis.evidenceAgainst} />
      </styled.div>
      {thesis.catalysts.length > 0 ? (
        <styled.div mt="4">
          <p className={detailLabel}>Catalyseurs</p>
          <styled.ul mt="1.5" spaceY="1">
            {thesis.catalysts.map(catalyst => (
              <styled.li
                key={`${catalyst.date}-${catalyst.label}`}
                display="flex"
                flexWrap="wrap"
                columnGap="3"
                textStyle="sm"
              >
                <styled.time
                  dateTime={catalyst.date}
                  textStyle="financial"
                  fontSize="xs"
                  color="muted.foreground"
                >
                  {formatDecisionDate(catalyst.date)}
                </styled.time>
                <styled.span color="foreground">{catalyst.label}</styled.span>
              </styled.li>
            ))}
          </styled.ul>
        </styled.div>
      ) : null}
    </article>
  )
}

export function ThesisList({
  theses,
  canEdit,
}: {
  theses: LabViewDto['theses']
  canEdit: boolean
}) {
  const [adding, setAdding] = useState(false)
  const [saved, setSaved] = useState(false)
  return (
    <section aria-labelledby="lab-theses-title">
      <styled.div
        display="flex"
        flexWrap="wrap"
        alignItems="baseline"
        justifyContent="space-between"
        gap="3"
      >
        <h2 id="lab-theses-title" className={sectionTitle}>
          Thèses
        </h2>
        {canEdit && !adding ? (
          <Button
            type="button"
            variant="outline"
            {...smallButton}
            onClick={() => {
              setSaved(false)
              setAdding(true)
            }}
          >
            Nouvelle thèse
          </Button>
        ) : null}
      </styled.div>
      {saved ? (
        <styled.output display="block" mt="3">
          <Status tone="positive" label="Thèse enregistrée" />
        </styled.output>
      ) : null}
      {canEdit && adding ? (
        <ThesisForm
          onDone={done => {
            setAdding(false)
            setSaved(done)
          }}
        />
      ) : null}
      {theses.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune thèse enregistrée.
        </styled.p>
      ) : (
        <styled.div mt="4" spaceY="3">
          {theses.map(thesis => (
            <ThesisCard key={`${thesis.thesisId}@${thesis.version}`} thesis={thesis} />
          ))}
        </styled.div>
      )}
    </section>
  )
}

const opportunityRow = css({
  display: 'grid',
  gap: '1.5',
  py: '3',
  md: { gridTemplateColumns: '8rem minmax(0, 1fr) 9rem', alignItems: 'baseline', gap: '4' },
})

export function OpportunityLog({ opportunities }: { opportunities: LabViewDto['opportunities'] }) {
  return (
    <section aria-labelledby="lab-opportunities-title">
      <h2 id="lab-opportunities-title" className={sectionTitle}>
        Journal des opportunités
      </h2>
      {opportunities.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune opportunité sur les 90 derniers jours.
        </styled.p>
      ) : (
        <styled.ul mt="2" className={dividedList}>
          {opportunities.map(opportunity => (
            <li key={opportunity.id} className={opportunityRow}>
              <styled.time
                dateTime={opportunity.detectedAt}
                textStyle="financial"
                fontSize="xs"
                color="muted.foreground"
              >
                {formatDecisionDate(opportunity.detectedAt)}
              </styled.time>
              <styled.div minW="0">
                <styled.p textStyle="sm" color="foreground">
                  {opportunity.subject}
                </styled.p>
                {opportunity.reason ? (
                  <styled.p mt="1" textStyle="xs" color="muted.foreground" lineHeight="relaxed">
                    {opportunity.reason}
                  </styled.p>
                ) : null}
              </styled.div>
              <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
                <Badge variant="outline">
                  {OPPORTUNITY_DISPOSITION_LABEL[opportunity.disposition]}
                </Badge>
                <styled.span textStyle="xs" color="muted.foreground">
                  {scannerLabel(opportunity.scanner)}
                </styled.span>
              </styled.div>
            </li>
          ))}
        </styled.ul>
      )}
    </section>
  )
}
