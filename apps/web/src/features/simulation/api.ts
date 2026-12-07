import type {
  IntentApprovalResultDto,
  IntentExecutionResultDto,
  IntentProposalResultDto,
  KillSwitchResultDto,
  PreTradeCheckDto,
  SimulationStateDto,
} from '@finance-os/api-contract/intelligence'
import type { AuthMode } from '@/features/auth-types'
import { expectMode } from '@/features/intelligence/api'
import { apiFetch } from '@/lib/api'

/*
 * Simulated execution only: no route behind these calls can reach a broker, and the database
 * refuses any order outside the `simulation` environment. Every write is admin-only (the API
 * answers 403 in demo and the page never calls them there). Refusals (400/404/409
 * `{ ok: false, code }`) reach the caller as an `ApiRequestError` carrying the `code`.
 */

const BASE_PATH = '/dashboard/simulation'

export type SimulationState = SimulationStateDto
export type SimulationIntent = SimulationStateDto['intents'][number]
export type IntentState = SimulationIntent['state']
export type KillSwitchTarget = KillSwitchResultDto['state']
export type PreTradeCheck = PreTradeCheckDto
export type IntentProposalResult = IntentProposalResultDto

/**
 * Demo answers an empty, read-only state. An answer in the other mode (an expired admin session)
 * fails as a lost session instead of showing the empty demo state with admin controls.
 */
export const fetchSimulationState = async (mode: AuthMode) => {
  const path = `${BASE_PATH}/state`
  return expectMode(await apiFetch<SimulationState>(path), mode, path)
}

export const postKillSwitch = (body: { state: KillSwitchTarget; reason: string }) =>
  apiFetch<KillSwitchResultDto>(`${BASE_PATH}/kill-switch`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

/** 201: the order is created, then checked; failed checks leave it `RISK_REJECTED`. */
export const postSimulationIntent = (recommendationId: string) =>
  apiFetch<IntentProposalResultDto>(`${BASE_PATH}/intents`, {
    method: 'POST',
    body: JSON.stringify({ recommendationId }),
  })

/** The owner approves the exact order: the challenge is the intent's own canonical hash. */
export const postIntentApproval = ({
  intentId,
  challengeHash,
}: {
  intentId: string
  challengeHash: string
}) =>
  apiFetch<IntentApprovalResultDto>(
    `${BASE_PATH}/intents/${encodeURIComponent(intentId)}/approve`,
    { method: 'POST', body: JSON.stringify({ challengeHash }) }
  )

/** A refused execution is still `ok`: the order ends `EXPIRED`, `RISK_REJECTED` or `REJECTED`. */
export const postIntentExecution = (intentId: string) =>
  apiFetch<IntentExecutionResultDto>(
    `${BASE_PATH}/intents/${encodeURIComponent(intentId)}/execute`,
    { method: 'POST' }
  )
