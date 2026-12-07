import type {
  HypothesisInputDto,
  HypothesisResolutionInputDto,
  LabViewDto,
  ThesisInputDto,
} from '@finance-os/api-contract/intelligence'
import type { ResearchRepository } from '@finance-os/db/research'
import { brierScore, logScore } from '@finance-os/finance-engine/evaluation'

/**
 * Shadow research lab (docs/finance-os-intelligence/04, 06 §5): falsifiable
 * hypotheses scored as probability forecasts, versioned theses, and the log
 * of opportunities seen and discarded. Nothing here is read by the core
 * decision engine; an idea only reaches decisions through a proven model.
 */

export const LAB_ISOLATION =
  'Le laboratoire n’influence aucune décision du cœur : ses idées sont notées, jamais exécutées.'

const OWNER_JUDGMENT_MODEL = {
  modelId: 'lab.owner_judgment',
  version: '1',
  hypothesis:
    'Les probabilités données par le propriétaire sont mieux calibrées qu’une réponse à 50 %.',
}
/** Brier score of a constant 0.5 forecast: the reference to beat. */
const REFERENCE_BRIER = 0.25
const DAY_MS = 86_400_000

export type LabDeps = {
  research: Pick<
    ResearchRepository,
    | 'registerModel'
    | 'recordHypothesis'
    | 'listHypotheses'
    | 'issueForecast'
    | 'listForecasts'
    | 'resolvedForecasts'
    | 'recordResolution'
    | 'recordThesis'
    | 'thesesAsOf'
    | 'listOpportunities'
  >
  now: () => Date
  newId: () => string
}

const forecastIdOf = (hypothesisId: string) => `lab:${hypothesisId}`

const text = (value: unknown) => (typeof value === 'string' ? value : '')

export const createLabUseCases = (deps: LabDeps) => {
  const getLab = async (): Promise<LabViewDto> => {
    const now = deps.now()
    const [hypotheses, forecasts, resolved, theses, opportunities] = await Promise.all([
      deps.research.listHypotheses(),
      deps.research.listForecasts({ family: 'wide_universe' }),
      deps.research.resolvedForecasts({ family: 'wide_universe' }),
      deps.research.thesesAsOf({ knownAt: now }),
      deps.research.listOpportunities({ since: new Date(now.getTime() - 90 * DAY_MS), limit: 50 }),
    ])
    const forecastById = new Map(forecasts.map(row => [row.id, row]))
    const resolutionById = new Map(resolved.map(row => [row.id, row]))
    const briers = resolved.flatMap(row =>
      typeof row.scores.brier === 'number' ? [row.scores.brier] : []
    )
    return {
      mode: 'admin',
      isolation: LAB_ISOLATION,
      hypotheses: hypotheses
        .map(hypothesis => {
          const forecast = forecastById.get(forecastIdOf(hypothesis.hypothesisId))
          const resolution = resolutionById.get(forecastIdOf(hypothesis.hypothesisId))
          return {
            hypothesisId: hypothesis.hypothesisId,
            version: hypothesis.version,
            title: hypothesis.title,
            statement: hypothesis.statement,
            falsification: hypothesis.falsification,
            status: hypothesis.status,
            probability:
              forecast?.distribution.kind === 'probability'
                ? forecast.distribution.probability
                : null,
            resolvesOn: forecast ? forecast.resolvesAt.toISOString().slice(0, 10) : null,
            outcome:
              resolution && 'occurred' in resolution.outcome ? resolution.outcome.occurred : null,
            brier:
              typeof resolution?.scores.brier === 'number'
                ? Math.round(resolution.scores.brier * 1e4) / 1e4
                : null,
          }
        })
        .sort((left, right) => (left.resolvesOn ?? '').localeCompare(right.resolvesOn ?? '')),
      calibration: {
        resolved: briers.length,
        meanBrier:
          briers.length === 0
            ? null
            : Math.round((briers.reduce((sum, value) => sum + value, 0) / briers.length) * 1e4) /
              1e4,
        referenceBrier: REFERENCE_BRIER,
      },
      theses: theses.map(thesis => ({
        thesisId: thesis.thesisId,
        version: thesis.version,
        book: thesis.book,
        subject: text(thesis.subject.label),
        claim: thesis.claim,
        assumptions: thesis.assumptions,
        invalidation: thesis.invalidation.map(item => text(item.text) || JSON.stringify(item)),
        catalysts: thesis.catalysts,
        evidenceFor: thesis.evidenceFor.map(item =>
          typeof item === 'string' ? item : JSON.stringify(item)
        ),
        evidenceAgainst: thesis.evidenceAgainst.map(item =>
          typeof item === 'string' ? item : JSON.stringify(item)
        ),
        status: thesis.status,
        reviewBy: String(thesis.reviewBy).slice(0, 10),
      })),
      opportunities: opportunities.map(opportunity => ({
        id: opportunity.id,
        detectedAt: opportunity.detectedAt.toISOString(),
        scanner: opportunity.scanner,
        subject: text(opportunity.subject.label) || text(opportunity.subject.subject),
        disposition: opportunity.disposition,
        reason: text(opportunity.rationale.reason),
      })),
    }
  }

  const registerHypothesis = async (
    body: HypothesisInputDto
  ): Promise<{ ok: true; hypothesisId: string } | { ok: false; code: 'DATE_NOT_IN_FUTURE' }> => {
    const now = deps.now()
    const resolvesAt = new Date(`${body.resolvesOn}T23:59:59.000Z`)
    if (resolvesAt.getTime() <= now.getTime()) return { ok: false, code: 'DATE_NOT_IN_FUTURE' }
    await deps.research.registerModel({
      modelId: OWNER_JUDGMENT_MODEL.modelId,
      version: OWNER_JUDGMENT_MODEL.version,
      family: 'wide_universe',
      kind: 'challenger',
      hypothesis: OWNER_JUDGMENT_MODEL.hypothesis,
      preRegistration: {
        minEffect: 0.02,
        scoreRule: 'Score de Brier comparé à une prévision constante de 0,5',
        alpha: 0.05,
        maxDurationDays: 10 * 365,
      },
      registeredAt: now,
      initialStatus: 'research',
    })
    const hypothesisId = deps.newId()
    const horizonDays = Math.ceil((resolvesAt.getTime() - now.getTime()) / DAY_MS)
    await deps.research.recordHypothesis({
      hypothesisId,
      title: body.title,
      statement: body.statement,
      falsification: body.falsification,
      horizonDays,
      origin: 'owner',
      status: 'testing',
      evidence: { resolutionCriterion: body.resolutionCriterion },
    })
    await deps.research.issueForecast({
      id: forecastIdOf(hypothesisId),
      family: 'wide_universe',
      target: { hypothesisId, statement: body.statement },
      horizonDays,
      issuedAt: now,
      knowledgeWatermark: now,
      resolvesAt,
      distribution: { kind: 'probability', probability: body.probability },
      modelId: OWNER_JUDGMENT_MODEL.modelId,
      modelVersion: OWNER_JUDGMENT_MODEL.version,
      resolutionRule: {
        source: 'owner',
        method: body.resolutionCriterion,
        resolvableAt: resolvesAt.toISOString(),
      },
      status: 'issued',
    })
    return { ok: true, hypothesisId }
  }

  /** Resolution only once its date has come: an early answer would leak hindsight. */
  const resolveHypothesis = async (input: {
    hypothesisId: string
    body: HypothesisResolutionInputDto
  }): Promise<
    | { ok: true; brier: number }
    | { ok: false; code: 'NOT_FOUND' | 'TOO_EARLY' | 'ALREADY_RESOLVED' }
  > => {
    const now = deps.now()
    const forecasts = await deps.research.listForecasts({ family: 'wide_universe' })
    const forecast = forecasts.find(row => row.id === forecastIdOf(input.hypothesisId))
    const hypothesis = (await deps.research.listHypotheses()).find(
      row => row.hypothesisId === input.hypothesisId
    )
    if (!forecast || !hypothesis || forecast.distribution.kind !== 'probability') {
      return { ok: false, code: 'NOT_FOUND' }
    }
    if (now.getTime() < forecast.resolvesAt.getTime() - DAY_MS)
      return { ok: false, code: 'TOO_EARLY' }
    const outcome = input.body.occurred ? 1 : 0
    const probability = forecast.distribution.probability
    const scores = { brier: brierScore(probability, outcome), log: logScore(probability, outcome) }
    const recorded = await deps.research.recordResolution({
      forecastId: forecast.id,
      resolvedAt: now,
      outcome: { occurred: input.body.occurred },
      scores,
      resolverVersion: 'lab.owner.1',
    })
    if (!recorded.created) return { ok: false, code: 'ALREADY_RESOLVED' }
    await deps.research.recordHypothesis({
      hypothesisId: input.hypothesisId,
      title: hypothesis.title,
      statement: hypothesis.statement,
      falsification: hypothesis.falsification,
      horizonDays: hypothesis.horizonDays,
      origin: hypothesis.origin,
      status: input.body.occurred ? 'supported' : 'refuted',
      evidence: { ...hypothesis.evidence, resolution: input.body.evidence },
    })
    return { ok: true, brier: Math.round(scores.brier * 1e4) / 1e4 }
  }

  const addThesis = async (body: ThesisInputDto) => {
    const thesisId = deps.newId()
    await deps.research.recordThesis({
      thesisId,
      book: 'research',
      subject: { label: body.subject },
      claim: body.claim,
      assumptions: body.assumptions,
      invalidation: body.invalidation.map(item => ({ kind: 'text', text: item })),
      catalysts: body.catalysts,
      evidenceFor: body.evidenceFor,
      evidenceAgainst: body.evidenceAgainst,
      status: 'ACTIVE',
      reviewBy: body.reviewBy,
      origin: 'owner',
    })
    return { ok: true as const, thesisId }
  }

  return { getLab, registerHypothesis, resolveHypothesis, addThesis }
}

export type LabUseCases = ReturnType<typeof createLabUseCases>
