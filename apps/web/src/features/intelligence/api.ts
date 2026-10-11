import type {
  DecisionCycleResponseDto,
  DecisionEpisodeListDto,
  DecisionSettingsDto,
  FlashItemDto,
  HeldInstrumentListDto,
  HouseholdDeclarationResultDto,
  HouseholdProfileInputDto,
  HypothesisInputDto,
  HypothesisResolutionInputDto,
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
const modeMismatch = (path: string) =>
  new ApiRequestError({
    message: 'Decision read returned another mode',
    status: 401,
    code: 'MODE_MISMATCH',
    url: path,
    path,
  })

const expectMode = <TPayload extends { mode: AuthMode }>(
  payload: TPayload,
  mode: AuthMode,
  path: string
): TPayload => {
  if (payload.mode === mode) return payload
  throw modeMismatch(path)
}

/**
 * The Flash list answer carries no `mode` yet (no shared schema for it): the guard applies as soon
 * as the API sends the field, and accepts the answer meanwhile.
 */
const expectModeWhenSent = <TPayload extends { mode?: AuthMode }>(
  payload: TPayload,
  mode: AuthMode,
  path: string
): TPayload => {
  if (payload.mode === undefined || payload.mode === mode) return payload
  throw modeMismatch(path)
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

/**
 * `GET /dashboard/intelligence/flash`. Mirrored here: the shared contract has the item schema but
 * no schema for the list answer, which carries no `mode` either.
 */
export type FlashListDto = {
  mode?: AuthMode
  items: FlashItemDto[]
  budgetUsedThisMonth: number
  budgetMonthly: number
}

export const fetchFlashList = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/flash`
  return expectModeWhenSent(await apiFetch<FlashListDto>(path), mode, path)
}

/** The research lab: hypotheses, theses and discarded opportunities, never read by decisions. */
export const fetchLab = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/lab`
  return expectMode(await apiFetch<LabViewDto>(path), mode, path)
}

/*
 * Lab writes answer `{ ok, ..., requestId }`; these result shapes are not in the shared contract
 * and are mirrored from the API route. Admin only: the API answers 403 in demo and the page never
 * calls them there.
 */
export type HypothesisRegistrationResult = { ok: true; hypothesisId: string; requestId: string }
export type HypothesisResolutionResult = { ok: true; brier: number; requestId: string }
export type ThesisRegistrationResult = { ok: true; thesisId: string; requestId: string }

export const postHypothesis = (body: HypothesisInputDto) =>
  apiFetch<HypothesisRegistrationResult>(`${BASE_PATH}/lab/hypotheses`, {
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
  apiFetch<HypothesisResolutionResult>(
    `${BASE_PATH}/lab/hypotheses/${encodeURIComponent(hypothesisId)}/resolution`,
    { method: 'POST', body: JSON.stringify(body) }
  )

export const postThesis = (body: ThesisInputDto) =>
  apiFetch<ThesisRegistrationResult>(`${BASE_PATH}/lab/theses`, {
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
