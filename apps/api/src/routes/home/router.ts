import type { createDbClient } from '@finance-os/db'
import {
  addDays,
  buildHomeEnergyOverview,
  deriveHomeProviderHealth,
  parisToday,
} from '@finance-os/home'
import {
  type HomeIntegration,
  type HomeRefreshResponse,
  tariffInputSchema,
} from '@finance-os/home/contracts'
import { buildDemoHomeOverview, buildDemoTariffList } from '@finance-os/home/demo'
import { evaluateManualRefresh } from '@finance-os/home/sync'
import { Elysia } from 'elysia'
import { getAuth, getRequestMeta } from '../../auth/context'
import { demoAccessDeniedResponse } from '../../auth/guard'
import { logApiEvent } from '../../observability/logger'
import {
  createHomeApiRepository,
  type HomeApiRepository,
  type HomeProviderStateView,
} from './repository'

/**
 * Home domain routes (BigZoo-OS contract v1). Visitors get deterministic demo
 * fixtures built in memory: the repository is never touched on that path.
 * The owner (admin session) gets stored Enedis data. The API never calls the
 * provider: a refresh is a request the worker serves under its own throttle.
 */

type Db = ReturnType<typeof createDbClient>['db']

export type HomeRoutesDependencies = {
  db: Db
  env: { HOME_MANUAL_REFRESH_COOLDOWN_SECONDS: number }
  /** Test seam; defaults to the Drizzle repository over `db`. */
  repository?: HomeApiRepository
  now?: () => number
  /** Test seam; defaults to the API JSON logger. */
  log?: typeof logApiEvent
  /** Deadline of an owner read; defaults to {@link OWNER_READ_DEADLINE_MS}. */
  ownerReadDeadlineMs?: number
}

/**
 * Owner reads answer within this deadline or fail soft with the 503 envelope. An unreachable
 * database otherwise holds the request until the driver's connect timeout (up to 30 s), and the
 * owner SSR of /maison waits for it before rendering the unavailable state.
 */
export const OWNER_READ_DEADLINE_MS = 1_500
/** The PostgreSQL statement timeout of an owner read sits this far above its deadline. */
const STATEMENT_TIMEOUT_MARGIN_MS = 250

class HomeStorageDeadlineError extends Error {
  override name = 'HomeStorageDeadlineError'
}

/** Settles with `promise`, or rejects once `ms` elapse. The late result is ignored. */
const withDeadline = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new HomeStorageDeadlineError(`owner read exceeded ${ms} ms`)),
      ms
    )
    promise.then(
      value => {
        clearTimeout(timer)
        resolve(value)
      },
      error => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })

const MIN_HISTORY_DAYS = 30
const MAX_HISTORY_DAYS = 1_100
const DEFAULT_HISTORY_DAYS = 400
/** Months of daily history read for monthly totals and year-over-year. */
const OWNER_LOOKBACK_DAYS = 1_100

const PRIVATE_HEADERS = { 'cache-control': 'private, no-store', vary: 'cookie' } as const

const parseHistoryDays = (value: unknown) => {
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN
  if (!Number.isFinite(parsed)) return DEFAULT_HISTORY_DAYS
  return Math.min(MAX_HISTORY_DAYS, Math.max(MIN_HISTORY_DAYS, parsed))
}

const unavailable = (requestId: string) => ({
  ok: false as const,
  code: 'HOME_UNAVAILABLE' as const,
  message: 'Home data is temporarily unavailable',
  retryable: true,
  requestId,
})

export const buildOwnerIntegration = (
  state: HomeProviderStateView | null,
  nowMs: number,
  cooldownMs: number
): HomeIntegration => {
  const health = deriveHomeProviderHealth(state, nowMs)
  const refresh =
    state === null || !state.configured || !state.enabled
      ? { allowed: false, reason: 'not_configured' as const, nextAllowedAt: null }
      : (() => {
          const decision = evaluateManualRefresh({
            nowMs,
            lastManualRequestAt: state.manualRequestedAt,
            lastAttemptAt: state.lastAttemptAt,
            cooldownMs,
          })
          return decision.allowed
            ? { allowed: true, reason: null, nextAllowedAt: null }
            : { allowed: false, reason: decision.reason, nextAllowedAt: decision.nextAllowedAt }
        })()
  return {
    provider: 'conso_api',
    state: health.state,
    lastSuccessAt: health.lastSuccessAt,
    lastAttemptAt: health.lastAttemptAt,
    lastErrorCode: health.lastErrorCode,
    consentExpiresAt: health.consentExpiresAt,
    loadCurveEnabled: state?.loadCurveEnabled ?? false,
    manualRefresh: refresh,
  }
}

export const createHomeRoutes = (deps: HomeRoutesDependencies) => {
  let repository: HomeApiRepository | null = deps.repository ?? null
  // Built lazily so a visitor request can never construct or reach it.
  const ownerRepository = () => {
    // The statement stops shortly after the deadline, so an abandoned read frees its connection.
    repository ??= createHomeApiRepository(deps.db, {
      statementTimeoutMs: readDeadlineMs + STATEMENT_TIMEOUT_MARGIN_MS,
    })
    return repository
  }
  const now = deps.now ?? (() => Date.now())
  const cooldownMs = deps.env.HOME_MANUAL_REFRESH_COOLDOWN_SECONDS * 1000
  const isOwner = (context: object) => getAuth(context).mode === 'admin'
  const log = deps.log ?? logApiEvent
  const readDeadlineMs = deps.ownerReadDeadlineMs ?? OWNER_READ_DEADLINE_MS
  const ownerRead = <T>(read: Promise<T>) => withDeadline(read, readDeadlineMs)

  /** Owner storage failure: logged with the request id and error class only, then a safe 503. */
  const ownerFailure = (
    context: { set: { status?: number | string } },
    operation: string,
    error: unknown
  ) => {
    const { requestId } = getRequestMeta(context)
    log({
      level: 'warn',
      msg: 'home owner operation failed',
      operation,
      requestId,
      errName: error instanceof Error ? error.name : typeof error,
    })
    context.set.status = 503
    return unavailable(requestId)
  }

  return new Elysia({ prefix: '/home' })
    .onBeforeHandle(({ set }) => {
      Object.assign(set.headers, PRIVATE_HEADERS)
    })
    .get('/status', async context => {
      if (!isOwner(context)) {
        return {
          ok: true as const,
          domain: 'home' as const,
          scope: 'visitor' as const,
          provenance: 'demo' as const,
        }
      }
      try {
        const state = await ownerRead(ownerRepository().readProviderState())
        return {
          ok: true as const,
          domain: 'home' as const,
          scope: 'owner' as const,
          provenance: 'private' as const,
          health: deriveHomeProviderHealth(state, now()),
        }
      } catch (error) {
        return ownerFailure(context, 'status', error)
      }
    })
    .get('/energy/overview', async context => {
      const historyDays = parseHistoryDays(context.query.historyDays)
      if (!isOwner(context)) {
        return buildDemoHomeOverview(historyDays)
      }
      try {
        const nowMs = now()
        const repo = ownerRepository()
        const since = addDays(parisToday(nowMs), -OWNER_LOOKBACK_DAYS)
        const [state, daily, intervals, tariffs] = await ownerRead(
          Promise.all([
            repo.readProviderState(),
            repo.readDailyReadings(since),
            repo.readLoadCurve(addDays(parisToday(nowMs), -10)),
            repo.listTariffs(),
          ])
        )
        return buildHomeEnergyOverview({
          nowMs,
          provenance: 'private',
          integration: buildOwnerIntegration(state, nowMs, cooldownMs),
          daily,
          intervals,
          tariffs,
          historyDays,
        })
      } catch (error) {
        return ownerFailure(context, 'overview', error)
      }
    })
    .get('/tariffs', async context => {
      if (!isOwner(context)) return buildDemoTariffList()
      try {
        return {
          provenance: 'private' as const,
          versions: await ownerRead(ownerRepository().listTariffs()),
        }
      } catch (error) {
        return ownerFailure(context, 'tariffs.list', error)
      }
    })
    .post('/tariffs', async context => {
      if (!isOwner(context)) {
        context.set.status = 403
        return demoAccessDeniedResponse
      }
      const parsed = tariffInputSchema.safeParse(context.body)
      if (!parsed.success) {
        context.set.status = 400
        return {
          ok: false as const,
          code: 'INVALID_TARIFF' as const,
          message: 'Tariff input is invalid',
          retryable: false,
          issues: parsed.error.issues.map(issue => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        }
      }
      try {
        const repo = ownerRepository()
        await repo.createTariffVersion(parsed.data, new Date(now()))
        context.set.status = 201
        return { provenance: 'private' as const, versions: await repo.listTariffs() }
      } catch (error) {
        return ownerFailure(context, 'tariffs.create', error)
      }
    })
    .delete('/tariffs/:id', async context => {
      if (!isOwner(context)) {
        context.set.status = 403
        return demoAccessDeniedResponse
      }
      const id = Number.parseInt(context.params.id, 10)
      if (!Number.isSafeInteger(id) || id <= 0) {
        context.set.status = 400
        return {
          ok: false as const,
          code: 'INVALID_TARIFF_ID' as const,
          message: 'Invalid id',
          retryable: false,
        }
      }
      try {
        const repo = ownerRepository()
        const retired = await repo.retireTariffVersion(id, new Date(now()))
        if (!retired) {
          context.set.status = 404
          return {
            ok: false as const,
            code: 'TARIFF_NOT_FOUND' as const,
            message: 'Tariff not found',
            retryable: false,
          }
        }
        return { provenance: 'private' as const, versions: await repo.listTariffs() }
      } catch (error) {
        return ownerFailure(context, 'tariffs.retire', error)
      }
    })
    .post('/energy/refresh', async context => {
      if (!isOwner(context)) {
        context.set.status = 403
        return demoAccessDeniedResponse
      }
      try {
        const repo = ownerRepository()
        const nowMs = now()
        const state = await repo.readProviderState()
        const integration = buildOwnerIntegration(state, nowMs, cooldownMs)
        const refresh = integration.manualRefresh
        if (!refresh.allowed) {
          context.set.status = refresh.reason === 'not_configured' ? 409 : 429
          const status =
            refresh.reason === 'not_configured' ? 'not_configured' : (refresh.reason ?? 'cooldown')
          return {
            ok: false,
            status: status === 'demo' ? 'not_configured' : status,
            nextAllowedAt: refresh.nextAllowedAt,
          } satisfies HomeRefreshResponse
        }
        await repo.requestManualRefresh(new Date(nowMs))
        context.set.status = 202
        return {
          ok: true,
          status: 'queued',
          nextAllowedAt: new Date(nowMs + cooldownMs).toISOString(),
        } satisfies HomeRefreshResponse
      } catch (error) {
        return ownerFailure(context, 'refresh', error)
      }
    })
}
