import { randomUUID } from 'node:crypto'
import type { ModelRouter } from '@finance-os/ai/extraction'
import { createAlphaRepository } from '@finance-os/db/alpha'
import { createDecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository, type LedgerDb } from '@finance-os/db/ledger'
import { createMarketDataRepository } from '@finance-os/db/market-data'
import { createGraphJournalRepository, createResearchRepository } from '@finance-os/db/research'
import { runShadowOutcomeCycle } from './alternatives-cycle'
import { runCounterfactualCycle } from './counterfactual-cycle'
import {
  issueHouseholdFlowForecasts,
  registerHouseholdFlowModels,
  resolveHouseholdFlowForecasts,
} from './household-flows-cycle'
import { runMarketForecastCycle } from './market-cycle'

/**
 * Daily forecast job on the durable queue (one job per UTC day, leased):
 * household flows (registers the pre-registered models, issues the month's
 * forecasts in its first days, resolves closed months) and the market
 * forecast cycle (issues every catalog model's forecasts from today's
 * point-in-time panel, resolves completed horizons, records the regime). It
 * only reads the ledger and market data and appends to the registries.
 */
export const FORECASTS_QUEUE = 'research.forecasts.daily'
const TICK_INTERVAL_MS = 60 * 60_000
const LEASE_SECONDS = 10 * 60

type ForecastsLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

export const runForecastsOnce = async (input: {
  db: LedgerDb
  now: Date
  log: ForecastsLogger
  /** A configured model router for the language-model challenger; absent, it is not run. */
  llm?: Pick<ModelRouter, 'extract'>
}) => {
  const ledger = createLedgerRepository(input.db)
  const research = createResearchRepository(input.db)
  await registerHouseholdFlowModels(research, input.now)
  const issued = await issueHouseholdFlowForecasts({ ledger, research, now: input.now })
  const resolved = await resolveHouseholdFlowForecasts({ ledger, research, now: input.now })
  input.log({
    level: 'info',
    msg: 'worker forecasts run completed',
    family: 'household_flows',
    issue: issued.status,
    ...('created' in issued ? { created: issued.created } : {}),
    due: resolved.due,
    resolved: resolved.resolved,
    awaitingData: resolved.missing,
  })
  const market = await runMarketForecastCycle(
    {
      market: createMarketDataRepository(input.db),
      research,
      alpha: createAlphaRepository(input.db),
      journal: createGraphJournalRepository(input.db),
      ...(input.llm ? { llm: input.llm } : {}),
    },
    { now: input.now }
  )
  input.log({
    level: 'info',
    msg: 'worker forecasts run completed',
    family: 'market_returns',
    status: market.status,
    issued: market.issued,
    abstained: market.abstained,
    resolved: market.resolved,
    awaitingData: market.awaiting,
    ...('strategies' in market ? { strategiesRegistered: market.strategies.registered } : {}),
  })
  const counterfactuals = await runCounterfactualCycle(
    {
      decision: createDecisionRepository(input.db),
      market: createMarketDataRepository(input.db),
      alpha: createAlphaRepository(input.db),
    },
    { now: input.now }
  )
  input.log({
    level: 'info',
    msg: 'worker counterfactual portfolios run completed',
    status: counterfactuals.status,
    arms: counterfactuals.arms,
  })
  const shadows = await runShadowOutcomeCycle(
    {
      decision: createDecisionRepository(input.db),
      market: createMarketDataRepository(input.db),
      alpha: createAlphaRepository(input.db),
    },
    { now: input.now }
  )
  input.log({
    level: 'info',
    msg: 'worker shadow decisions scored',
    scored: shadows.scored,
    ...shadows.verdicts,
  })
  return { issued, resolved, market, counterfactuals, shadows }
}

export const startForecastJobs = ({
  db,
  log,
  llm,
}: {
  db: LedgerDb
  log: ForecastsLogger
  llm?: Pick<ModelRouter, 'extract'>
}) => {
  const jobs = createDecisionRepository(db)
  const workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      const now = new Date()
      const day = now.toISOString().slice(0, 10)
      await jobs.enqueueJob({
        queue: FORECASTS_QUEUE,
        payload: { day },
        idempotencyKey: `forecasts:${day}`,
      })
      const job = await jobs.claimJob({
        queue: FORECASTS_QUEUE,
        workerId,
        leaseSeconds: LEASE_SECONDS,
        now,
      })
      if (!job) return
      try {
        await runForecastsOnce({ db, now, log, ...(llm ? { llm } : {}) })
        await jobs.completeJob({ id: job.id, workerId, now: new Date() })
      } catch (error) {
        log({
          level: 'error',
          msg: 'worker forecasts run failed',
          errName: error instanceof Error ? error.name : typeof error,
        })
        await jobs.failJob({ id: job.id, workerId, errorCode: 'run_failed', now: new Date() })
      }
    } catch (error) {
      log({
        level: 'error',
        msg: 'worker forecasts tick failed',
        errName: error instanceof Error ? error.name : typeof error,
      })
    } finally {
      running = false
    }
  }
  const handle = setInterval(() => void tick(), TICK_INTERVAL_MS)
  void tick()
  log({ level: 'info', msg: 'worker forecasts job started', queue: FORECASTS_QUEUE })
  return { stop: () => clearInterval(handle) }
}
