import { describe, expect, it } from 'bun:test'
import type { ProductionHealthFacts } from '@finance-os/db/ops'
import { Elysia } from 'elysia'
import { DemoModeForbiddenError } from '../../auth/guard'
import { createOpsProductionHealthRoute } from './production-health'

const facts = (): ProductionHealthFacts => ({
  marketData: [],
  forecasts: { issuedToday: 0, overdueResolutions: 0, oldestOverdueAt: null },
  calibration: { resolved: 0, inside90: 0 },
  decisionCycles: { lastDecidedAt: null, durationsMs: [], recommendations: 0, abstentions: 0 },
  notifications: { deadLetters: 0, oldestPendingAt: null },
  backups: { lastBackupAt: null, lastVerifyAt: null, lastVerifyPassed: null },
  walArchive: null,
})

const createApp = (
  mode: 'admin' | 'demo',
  projectorStatus: (() => Promise<{ lag: number; rebuildRequired: boolean }>) | null
) => {
  let reads = 0
  const app = new Elysia()
    .derive(() => ({
      auth: { mode },
      requestMeta: { requestId: 'req-health', startedAtMs: 0 },
    }))
    .onError(({ error, set }) => {
      if (error instanceof DemoModeForbiddenError) {
        set.status = 403
        return { code: error.code }
      }
      return undefined
    })
    .use(
      createOpsProductionHealthRoute({
        health: {
          collectFacts: async () => {
            reads += 1
            return facts()
          },
        },
        projectorStatus,
      })
    )
  return { app, reads: () => reads }
}

const get = (app: Elysia) =>
  app.handle(new Request('http://api.internal/ops/production-health')).then(async response => ({
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  }))

describe('ops production health route', () => {
  it('gives visitors a deterministic placeholder without reading the database', async () => {
    const { app, reads } = createApp('demo', async () => {
      throw new Error('no graph read in demo')
    })
    const response = await get(app as never)
    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      mode: 'demo',
      generatedAt: '1970-01-01T00:00:00.000Z',
      status: 'unknown',
      checks: [],
      requestId: 'req-health',
    })
    expect(reads()).toBe(0)
  })

  it('evaluates every check for the admin and fails soft on an unreachable projector', async () => {
    const { app, reads } = createApp('admin', async () => {
      throw new Error('neo4j down')
    })
    const response = await get(app as never)
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ mode: 'admin', status: 'critical' })
    const checks = response.body.checks as Array<{ id: string; status: string }>
    expect(checks).toHaveLength(11)
    expect(checks.find(check => check.id === 'graph_projector_lag')?.status).toBe('warning')
    expect(checks.find(check => check.id === 'backup_age')?.status).toBe('critical')
    expect(reads()).toBe(1)
  })
})
