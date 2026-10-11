import type { SimulationStateDto } from '@finance-os/api-contract/intelligence'
import { apiFetch } from '@/lib/api'

/*
 * Simulated execution only: no route behind these calls can reach a broker, and the database
 * refuses any order outside the `simulation` environment. Every write is admin-only (the API
 * answers 403 in demo and the page never calls them there).
 *
 * The state is the shared contract. The write results below are not in the shared contract yet:
 * they are mirrored from the API route (`apps/api/src/routes/dashboard/routes/simulation.ts`).
 * Refusals (400/404/409 `{ ok: false, code }`) reach the caller as an `ApiRequestError` carrying
 * the `code`.
 */

const BASE_PATH = '/dashboard/simulation'

export type SimulationState = SimulationStateDto
export type SimulationIntent = SimulationStateDto['intents'][number]
export type IntentState = SimulationIntent['state']
export type KillSwitchTarget = 'ARMED' | 'TRIPPED'

export type PreTradeCheck = { check: string; passed: boolean; detail: string }

export type KillSwitchResult = { ok: true; state: KillSwitchTarget; requestId: string }

/** 201: the order is created, then checked; failed checks leave it `RISK_REJECTED`. */
export type IntentProposalResult = {
  ok: true
  intentId: string
  state: IntentState
  canonicalHash: string
  checks: PreTradeCheck[]
  requestId: string
}

export type IntentApprovalResult = { ok: true; expiresAt: string; requestId: string }

/** A refused execution is still `ok`: the order ends `EXPIRED`, `RISK_REJECTED` or `REJECTED`. */
export type IntentExecutionResult = { ok: true; state: IntentState; requestId: string }

/** Demo answers an empty, read-only state (no `mode` field in this answer). */
export const fetchSimulationState = () => apiFetch<SimulationState>(`${BASE_PATH}/state`)

export const postKillSwitch = (body: { state: KillSwitchTarget; reason: string }) =>
  apiFetch<KillSwitchResult>(`${BASE_PATH}/kill-switch`, {
    method: 'POST',
    body: JSON.stringify(body),
  })

export const postSimulationIntent = (recommendationId: string) =>
  apiFetch<IntentProposalResult>(`${BASE_PATH}/intents`, {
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
  apiFetch<IntentApprovalResult>(`${BASE_PATH}/intents/${encodeURIComponent(intentId)}/approve`, {
    method: 'POST',
    body: JSON.stringify({ challengeHash }),
  })

export const postIntentExecution = (intentId: string) =>
  apiFetch<IntentExecutionResult>(`${BASE_PATH}/intents/${encodeURIComponent(intentId)}/execute`, {
    method: 'POST',
  })
