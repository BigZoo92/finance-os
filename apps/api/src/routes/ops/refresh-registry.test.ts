import { describe, expect, it } from 'bun:test'
import type { DashboardRouteRuntime } from '../dashboard/types'
import { createRefreshJobRegistry } from './refresh-registry'

// Legacy recommendation jobs enabled (rollback switch on): the historical
// behavior these tests pinned stays reachable when the owner turns it back on.
const enabledConfig = {
  externalInvestmentsEnabled: true,
  ibkrFlexEnabled: true,
  binanceSpotEnabled: true,
  newsEnabled: true,
  marketsEnabled: true,
  advisorEnabled: true,
  socialEnabled: false,
  assetValuationEnabled: true,
  legacyAdvisorRecommendationsEnabled: true,
}

// Production default: the decision system is the only source of recommendations.
const retiredLegacyConfig = { ...enabledConfig, legacyAdvisorRecommendationsEnabled: false }

const createRuntime = (
  overrides?: Partial<DashboardRouteRuntime['useCases']>
): DashboardRouteRuntime =>
  ({
    repositories: {},
    useCases: {
      requestTransactionsBackgroundRefresh: async () => true,
      runDerivedRecompute: async () => ({
        featureEnabled: true,
        state: 'completed',
        currentSnapshot: null,
        latestRun: null,
      }),
      triggerExternalInvestmentProviderSync: async () => undefined,
      generateExternalInvestmentContextBundle: async () => ({
        generatedAt: '2026-05-03T00:00:00.000Z',
      }),
      ingestNews: async () => ({ inserted: 1, updated: 0, skipped: 0 }),
      getNewsContextBundle: async () => ({
        generatedAt: '2026-05-03T00:00:00.000Z',
        range: '7d',
        topSignals: [
          {
            title: 'Crypto volatility rises',
            summary: 'Risk signal for crypto exposure.',
            affectedEntities: ['BTC'],
            affectedSectors: ['crypto'],
            confidence: 0.7,
            score: 6,
            sources: [],
          },
        ],
        stale: false,
        degraded: false,
      }),
      refreshMarkets: async () => ({
        providerResults: [],
        quoteCount: 1,
        macroObservationCount: 1,
        signalCount: 1,
      }),
      reviewDueInvestmentHypotheses: async () => ({
        reviewedCount: 0,
        dueCount: 0,
        calibration: null,
      }),
      generateInvestmentPlan: async () => ({
        plan: { items: [], warnings: [] },
        warnings: [],
        hypotheses: [],
      }),
      runAdvisorDaily: async () => ({
        run: {
          id: 'advisor-run-1',
          status: 'completed',
          fallbackReason: null,
        },
      }),
      ...overrides,
    },
  }) as unknown as DashboardRouteRuntime

describe('createRefreshJobRegistry', () => {
  it('declares extensible jobs and dependency order for the daily plan', () => {
    const registry = createRefreshJobRegistry({
      runtime: createRuntime(),
      config: enabledConfig,
    })

    const jobs = registry.getJobs()
    expect(jobs.map(job => job.id)).toContain('powens')
    expect(jobs.map(job => job.id)).toContain('binance-crypto')
    expect(jobs.map(job => job.id)).toContain('news-crypto')
    expect(jobs.map(job => job.id)).toContain('investment-learning-review')
    expect(jobs.map(job => job.id)).toContain('investment-action-plan')
    expect(jobs.find(job => job.id === 'advisor-context')?.dependencies).toEqual([
      'transactions-categorization',
      'news-finance',
      'market-data',
      'external-investments',
      'investment-action-plan',
    ])

    const plan = registry.getExecutionPlan().map(job => job.id)
    expect(plan.indexOf('powens')).toBeLessThan(plan.indexOf('transactions-categorization'))
    expect(plan.indexOf('news-finance')).toBeLessThan(plan.indexOf('news-crypto'))
    expect(plan.indexOf('market-data')).toBeLessThan(plan.indexOf('investment-learning-review'))
    expect(plan.indexOf('external-investments')).toBeLessThan(
      plan.indexOf('investment-learning-review')
    )
    expect(plan.indexOf('investment-learning-review')).toBeLessThan(
      plan.indexOf('investment-action-plan')
    )
    expect(plan.indexOf('investment-action-plan')).toBeLessThan(plan.indexOf('advisor-context'))
    expect(plan.indexOf('external-investments')).toBeLessThan(plan.indexOf('advisor-context'))
  })

  it('continues fail-soft and redacts provider errors on individual jobs', async () => {
    const registry = createRefreshJobRegistry({
      runtime: createRuntime({
        triggerExternalInvestmentProviderSync: async () => {
          throw new Error('provider failed token=super-secret&code=powens-code')
        },
      }),
      config: enabledConfig,
    })

    const result = await registry.runJob({
      jobId: 'ibkr',
      requestId: 'req-refresh-test',
      triggerSource: 'manual-individual',
    })

    expect(result.status).toBe('partial')
    expect(result.message).toContain('token=[redacted]')
    expect(result.message).toContain('code=[redacted]')
    expect(result.message).not.toContain('super-secret')
    expect(result.message).not.toContain('powens-code')
  })

  it('reports crypto news signals in the advisor news bundle metadata', async () => {
    const registry = createRefreshJobRegistry({
      runtime: createRuntime(),
      config: enabledConfig,
    })

    const result = await registry.runJob({
      jobId: 'news-crypto',
      requestId: 'req-refresh-test',
      triggerSource: 'manual-individual',
    })

    expect(result.status).toBe('success')
    expect(result.details).toMatchObject({
      cryptoSignalCount: 1,
    })
  })

  it('runs the daily plan topologically instead of delegating to the legacy manual mission', async () => {
    const calls: string[] = []
    const registry = createRefreshJobRegistry({
      runtime: createRuntime({
        runAdvisorManualRefreshAndAnalysis: async () => {
          throw new Error('legacy manual mission must not be called')
        },
        requestTransactionsBackgroundRefresh: async () => {
          calls.push('powens')
          return true
        },
        runDerivedRecompute: async () => {
          calls.push('transactions-categorization')
          return {
            featureEnabled: true,
            state: 'completed',
            currentSnapshot: null,
            latestRun: null,
          }
        },
        reviewDueInvestmentHypotheses: async () => {
          calls.push('investment-learning-review')
          return {
            reviewedCount: 1,
            dueCount: 1,
            calibration: null,
          }
        },
        generateInvestmentPlan: async () => {
          calls.push('investment-action-plan')
          return {
            plan: { items: [{}], warnings: [] },
            warnings: [],
            hypotheses: [{}],
          }
        },
      }),
      config: enabledConfig,
    })

    const result = await registry.runAll({
      requestId: 'req-refresh-test',
      triggerSource: 'cron',
      runKind: 'night',
    })

    expect(result.ok).toBe(true)
    expect(result.jobs.map(job => job.jobId)).toContain('advisor-context')
    expect(calls.indexOf('powens')).toBeLessThan(calls.indexOf('transactions-categorization'))
    expect(calls).toContain('investment-learning-review')
    expect(calls).toContain('investment-action-plan')
    expect(calls.indexOf('investment-learning-review')).toBeLessThan(
      calls.indexOf('investment-action-plan')
    )
  })

  it('returns a dry-run plan without executing jobs', async () => {
    let powensCalls = 0
    const registry = createRefreshJobRegistry({
      runtime: createRuntime({
        requestTransactionsBackgroundRefresh: async () => {
          powensCalls += 1
          return true
        },
      }),
      config: enabledConfig,
    })

    const result = await registry.runAll({
      requestId: 'req-refresh-dry',
      triggerSource: 'cron',
      runKind: 'dry_run',
      dryRun: true,
    })

    expect(result.status).toBe('planned')
    expect(result.jobs.find(job => job.jobId === 'powens')?.status).toBe('pending')
    expect(result.jobs.find(job => job.jobId === 'investment-learning-review')?.status).toBe(
      'pending'
    )
    expect(result.jobs.find(job => job.jobId === 'investment-action-plan')?.status).toBe('pending')
    expect(powensCalls).toBe(0)
  })

  it('does not read admin status sources in demo mode', async () => {
    let latestCalls = 0
    const registry = createRefreshJobRegistry({
      runtime: createRuntime({
        getLatestAdvisorManualOperation: async () => {
          latestCalls += 1
          return null
        },
      }),
      config: enabledConfig,
    })

    const status = await registry.getStatus({
      requestId: 'req-refresh-test',
      mode: 'demo',
    })

    expect(status.mode).toBe('demo')
    expect(status.latestRun).toBeNull()
    expect(latestCalls).toBe(0)
  })

  describe('when the legacy recommendation channels are retired (default)', () => {
    const createRetiredRegistry = () => {
      const calls: string[] = []
      const registry = createRefreshJobRegistry({
        runtime: createRuntime({
          generateInvestmentPlan: async () => {
            calls.push('investment-action-plan')
            return { plan: { items: [], warnings: [] }, warnings: [], hypotheses: [] }
          },
          runAdvisorDaily: async () => {
            calls.push('advisor-context')
            throw new Error('the legacy daily run must not be called')
          },
          reviewDueInvestmentHypotheses: async () => {
            calls.push('investment-learning-review')
            return { reviewedCount: 0, dueCount: 0, calibration: null }
          },
        }),
        config: retiredLegacyConfig,
      })
      return { registry, calls }
    }

    it('skips the action plan and advisor jobs in the daily run without failing it', async () => {
      const { registry, calls } = createRetiredRegistry()

      const result = await registry.runAll({
        requestId: 'req-refresh-retired',
        triggerSource: 'cron',
        runKind: 'night',
      })

      expect(result.ok).toBe(true)
      expect(result.status).toBe('success')
      expect(result.failedJobs).toEqual([])
      expect(calls).toEqual(['investment-learning-review'])
      for (const jobId of ['investment-action-plan', 'advisor-context']) {
        const job = result.jobs.find(item => item.jobId === jobId)
        expect(job?.status).toBe('skipped')
        expect(job?.details).toMatchObject({
          reason: 'superseded',
          supersededBy: '/dashboard/intelligence/investments',
        })
      }
    })

    it('skips each legacy job when triggered individually', async () => {
      const { registry, calls } = createRetiredRegistry()

      for (const jobId of ['investment-action-plan', 'advisor-context']) {
        const result = await registry.runJob({
          jobId,
          requestId: 'req-refresh-retired',
          triggerSource: 'manual-individual',
        })
        expect(result.status).toBe('skipped')
        expect(result.details).toMatchObject({ reason: 'superseded' })
      }
      expect(calls).toEqual([])
    })

    it('announces the skip in the dry-run plan', async () => {
      const { registry, calls } = createRetiredRegistry()

      const result = await registry.runAll({
        requestId: 'req-refresh-retired-dry',
        triggerSource: 'cron',
        runKind: 'dry_run',
        dryRun: true,
      })

      expect(result.jobs.find(job => job.jobId === 'investment-action-plan')?.status).toBe(
        'skipped'
      )
      expect(result.jobs.find(job => job.jobId === 'advisor-context')?.status).toBe('skipped')
      expect(result.jobs.find(job => job.jobId === 'investment-learning-review')?.status).toBe(
        'pending'
      )
      expect(calls).toEqual([])
    })

    it('treats a skipped legacy daily run as superseded, never as a failure', async () => {
      const registry = createRefreshJobRegistry({
        runtime: createRuntime({
          runAdvisorDaily: async () => ({
            ok: true,
            requestId: 'req-refresh-skip',
            status: 'skipped',
            reason: 'superseded_by_decision_system',
            supersededBy: '/dashboard/intelligence/investments',
            run: null,
          }),
        }),
        // Registry flag on while the use case reports the retirement (split configuration).
        config: enabledConfig,
      })

      const result = await registry.runJob({
        jobId: 'advisor-context',
        requestId: 'req-refresh-skip',
        triggerSource: 'manual-individual',
      })

      expect(result.status).toBe('skipped')
      expect(result.details).toMatchObject({ reason: 'superseded' })
    })
  })
})
