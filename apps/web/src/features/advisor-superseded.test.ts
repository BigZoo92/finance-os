import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import {
  isSupersededByDecisionSystem,
  SUPERSEDED_BY_DECISION_SYSTEM,
  SUPERSEDED_HISTORY_LABEL,
} from './advisor-superseded'
import { getDemoDashboardAdvisor } from './dashboard-api'
import { getDemoDashboardInvestmentPlanLatest } from './investment-strategy-demo-data'

const apiError = (status: number, code?: string) =>
  new ApiRequestError({
    message: 'Gone',
    status,
    url: '/dashboard/advisor/investment-plan/generate',
    path: '/dashboard/advisor/investment-plan/generate',
    ...(code ? { code } : {}),
  })

describe('legacy recommendation channels superseded by the decision system', () => {
  it('recognizes the explicit 410 answer of a retired legacy write', () => {
    expect(isSupersededByDecisionSystem(apiError(410, SUPERSEDED_BY_DECISION_SYSTEM))).toBe(true)
  })

  it('keeps every other failure a failure', () => {
    expect(isSupersededByDecisionSystem(apiError(410, 'OTHER'))).toBe(false)
    expect(isSupersededByDecisionSystem(apiError(500, SUPERSEDED_BY_DECISION_SYSTEM))).toBe(false)
    expect(isSupersededByDecisionSystem(new Error(SUPERSEDED_BY_DECISION_SYSTEM))).toBe(false)
    expect(isSupersededByDecisionSystem(null)).toBe(false)
  })

  it('serves no current legacy recommendation in demo, as the API does', () => {
    const overview = getDemoDashboardAdvisor('30d')
    expect(overview.topRecommendations).toEqual([])
    expect(overview.superseded).toBe(true)
    expect(overview.supersededBy).toBe('/dashboard/intelligence/investments')
  })

  it('marks the demo legacy plan as history', () => {
    const plan = getDemoDashboardInvestmentPlanLatest()
    expect(plan.superseded).toBe(true)
    expect(plan.supersededBy).toBe('/dashboard/intelligence/investments')
  })

  it('labels history without forbidden punctuation', () => {
    expect(SUPERSEDED_HISTORY_LABEL).not.toMatch(/[·—;]/)
  })
})
