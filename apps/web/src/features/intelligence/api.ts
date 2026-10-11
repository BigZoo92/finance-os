import type {
  DecisionCycleResponseDto,
  DecisionEpisodeListDto,
  DecisionSettingsDto,
  HeldInstrumentListDto,
  HouseholdDeclarationResultDto,
  HouseholdProfileInputDto,
  InstrumentClassificationInputDto,
  InstrumentClassificationResultDto,
  InvestmentsDecisionView,
  OwnerResponseInputDto,
  OwnerResponseResultDto,
  PolicyApprovalResultDto,
  PolicyInputDto,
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
const expectMode = <TPayload extends { mode: AuthMode }>(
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
