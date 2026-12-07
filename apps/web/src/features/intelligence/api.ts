import type {
  DecisionCycleResponseDto,
  DecisionEpisodeListDto,
  DecisionSettingsDto,
  FlashListDto,
  GraphChangesDto,
  GraphEntityDto,
  GraphExposureDto,
  GraphStatusDto,
  HeldInstrumentListDto,
  HouseholdDeclarationResultDto,
  HouseholdProfileInputDto,
  HypothesisInputDto,
  HypothesisRegistrationResultDto,
  HypothesisResolutionInputDto,
  HypothesisResolutionResultDto,
  InstrumentClassificationInputDto,
  InstrumentClassificationResultDto,
  InvestmentsDecisionView,
  LabViewDto,
  MonthlyReportDto,
  OwnerResponseInputDto,
  OwnerResponseResultDto,
  PerformanceViewDto,
  PolicyApprovalResultDto,
  PolicyInputDto,
  ThesisInputDto,
  ThesisRegistrationResultDto,
} from '@finance-os/api-contract/intelligence'
import type { AuthMode } from '@/features/auth-types'
import { ApiRequestError, apiFetch } from '@/lib/api'

/*
 * Decision system reads and admin mutations. The API answers both modes: the demo is computed
 * by the real engine on fictional data, so the web keeps no decision fixture of its own.
 */

const BASE_PATH = '/dashboard/intelligence'

export type DecisionCycleResponse = DecisionCycleResponseDto

/**
 * The API resolves the mode from the session. An admin page that receives the demo decision
 * (expired session) must never render it as the owner's: the read fails as a lost session
 * instead, which lets the shell re-resolve the mode.
 */
export const expectMode = <TPayload extends { mode: AuthMode }>(
  payload: TPayload,
  mode: AuthMode,
  path: string
): TPayload => {
  if (payload.mode === mode) return payload
  throw new ApiRequestError({
    message: 'Decision read returned another mode',
    status: 401,
    code: 'MODE_MISMATCH',
    url: path,
    path,
  })
}

export const fetchInvestmentsDecision = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/investments`
  return expectMode(await apiFetch<InvestmentsDecisionView>(path), mode, path)
}

export const fetchDecisionEpisode = async ({
  episodeId,
  mode,
}: {
  episodeId: string
  mode: AuthMode
}) => {
  const path = `${BASE_PATH}/episodes/${encodeURIComponent(episodeId)}`
  return expectMode(await apiFetch<InvestmentsDecisionView>(path), mode, path)
}

export const fetchDecisionEpisodes = async ({ limit, mode }: { limit: number; mode: AuthMode }) => {
  const path = `${BASE_PATH}/episodes?limit=${limit}`
  return expectMode(await apiFetch<DecisionEpisodeListDto>(path), mode, path)
}

/** Admin only: the API answers 403 in demo, and the page never calls it there. */
export const postRecommendationResponse = ({
  recommendationId,
  body,
}: {
  recommendationId: string
  body: OwnerResponseInputDto
}) =>
  apiFetch<OwnerResponseResultDto>(
    `${BASE_PATH}/recommendations/${encodeURIComponent(recommendationId)}/response`,
    { method: 'POST', body: JSON.stringify(body) }
  )

/** Admin only: runs one manual decision cycle. */
export const postDecisionCycle = () =>
  apiFetch<DecisionCycleResponse>(`${BASE_PATH}/cycle`, {
    method: 'POST',
    body: JSON.stringify({ cadence: 'manual' }),
  })

/** Household profile and investment policy in force (the seed policy until the owner approves one). */
export const fetchDecisionSettings = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/settings`
  return expectMode(await apiFetch<DecisionSettingsDto>(path), mode, path)
}

/** Held instruments with the class the engine uses, unclassified ones first. */
export const fetchHeldInstruments = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/instruments`
  return expectMode(await apiFetch<HeldInstrumentListDto>(path), mode, path)
}

export type HouseholdProfileResult = HouseholdDeclarationResultDto
export type PolicyApprovalResult = PolicyApprovalResultDto

/*
 * Admin only, append-only: each call records a new version effective today and never edits an
 * earlier one. The API answers 403 in demo, and the pages never call these there.
 */
export const postHouseholdProfile = (body: HouseholdProfileInputDto) =>
  apiFetch<HouseholdProfileResult>(`${BASE_PATH}/settings/household`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const postInvestmentPolicy = (body: PolicyInputDto) =>
  apiFetch<PolicyApprovalResult>(`${BASE_PATH}/settings/policy`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

/** Forecast families under their pre-registered test, and how the decisions were followed. */
export const fetchPerformance = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/performance`
  return expectMode(await apiFetch<PerformanceViewDto>(path), mode, path)
}

/** The month's report; without `month` the API reports its current month. */
export const fetchMonthlyReport = async ({
  month,
  mode,
}: {
  month: string | undefined
  mode: AuthMode
}) => {
  const path = month
    ? `${BASE_PATH}/report?month=${encodeURIComponent(month)}`
    : `${BASE_PATH}/report`
  return expectMode(await apiFetch<MonthlyReportDto>(path), mode, path)
}

export type { FlashListDto }

export const fetchFlashList = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/flash`
  return expectMode(await apiFetch<FlashListDto>(path), mode, path)
}

/** The research lab: hypotheses, theses and discarded opportunities, never read by decisions. */
export const fetchLab = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/lab`
  return expectMode(await apiFetch<LabViewDto>(path), mode, path)
}

/*
 * Household temporal graph: read-only, a projection of the decision journal that no decision
 * reads. Without `knownAt` the API answers as known at its own current instant.
 */

const graphPath = (resource: string, params: Record<string, string | undefined>) => {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) query.set(name, value)
  }
  const search = query.toString()
  return `${BASE_PATH}/graph/${resource}${search ? `?${search}` : ''}`
}

/** Projection lag, last verification snapshot and the entity index of the explorer. */
export const fetchGraphStatus = async (mode: AuthMode) => {
  const path = graphPath('status', {})
  return expectMode(await apiFetch<GraphStatusDto>(path), mode, path)
}

export const fetchGraphExposure = async ({
  knownAt,
  mode,
}: {
  knownAt: string | undefined
  mode: AuthMode
}) => {
  const path = graphPath('exposure', { knownAt })
  return expectMode(await apiFetch<GraphExposureDto>(path), mode, path)
}

/** An unknown key answers 404 `NOT_FOUND`. */
export const fetchGraphEntity = async ({
  entityKey,
  knownAt,
  hops,
  mode,
}: {
  entityKey: string
  knownAt: string | undefined
  hops: number
  mode: AuthMode
}) => {
  const path = graphPath('entity', { key: entityKey, knownAt, hops: String(hops) })
  return expectMode(await apiFetch<GraphEntityDto>(path), mode, path)
}

/** Statement versions recorded in `(from, to]`, oldest first. */
export const fetchGraphChanges = async ({
  from,
  to,
  mode,
}: {
  from: string
  to: string
  mode: AuthMode
}) => {
  const path = graphPath('changes', { from, to })
  return expectMode(await apiFetch<GraphChangesDto>(path), mode, path)
}

/*
 * Lab writes are admin only: the API answers 403 in demo and the page never calls them there.
 */

/** Refused with 400 `DATE_NOT_IN_FUTURE` when the resolution date is today or earlier. */
export const postHypothesis = (body: HypothesisInputDto) =>
  apiFetch<HypothesisRegistrationResultDto>(`${BASE_PATH}/lab/hypotheses`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

/** Refused with 409 `TOO_EARLY` before its date and `ALREADY_RESOLVED` after a first answer. */
export const postHypothesisResolution = ({
  hypothesisId,
  body,
}: {
  hypothesisId: string
  body: HypothesisResolutionInputDto
}) =>
  apiFetch<HypothesisResolutionResultDto>(
    `${BASE_PATH}/lab/hypotheses/${encodeURIComponent(hypothesisId)}/resolution`,
    { method: 'POST', body: JSON.stringify(body) }
  )

export const postThesis = (body: ThesisInputDto) =>
  apiFetch<ThesisRegistrationResultDto>(`${BASE_PATH}/lab/theses`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const postInstrumentClassification = ({
  instrumentId,
  body,
}: {
  instrumentId: string
  body: InstrumentClassificationInputDto
}) =>
  apiFetch<InstrumentClassificationResultDto>(
    `${BASE_PATH}/instruments/${encodeURIComponent(instrumentId)}/classification`,
    { method: 'POST', body: JSON.stringify(body) }
  )
