import {
  evaluateProductionHealth,
  type ProductionHealthReport,
  type ProductionHealthRepository,
  type ProjectorHealth,
} from '@finance-os/db/ops'
import { Elysia } from 'elysia'
import { getRequestMeta } from '../../auth/context'
import { demoOrReal } from '../../auth/demo-mode'
import { requireAdmin } from '../../auth/guard'

/**
 * Admin diagnostics of the AlphaFabric data plane (`@finance-os/db/ops`):
 * market data freshness, forecast issuance and resolution backlog, M0
 * calibration drift, graph projector lag, decision cycle duration and
 * abstention rate, notification dead letters, backup and restore
 * verification age, WAL archiving. The worker evaluates the same rules on an
 * interval and routes critical checks to `#finance-system`. Read-only;
 * visitors get a deterministic placeholder, never a database read.
 */

const DEMO_REPORT: ProductionHealthReport & { mode: 'demo' } = {
  mode: 'demo',
  generatedAt: '1970-01-01T00:00:00.000Z',
  status: 'unknown',
  checks: [],
}

export const createOpsProductionHealthRoute = ({
  health,
  projectorStatus,
}: {
  health: Pick<ProductionHealthRepository, 'collectFacts'>
  /** The serving graph's projector, or null when the projection is not configured. */
  projectorStatus: (() => Promise<{ lag: number; rebuildRequired: boolean }>) | null
}) =>
  new Elysia({ prefix: '/ops' }).get('/production-health', context =>
    demoOrReal({
      context,
      demo: () => ({ ...DEMO_REPORT, requestId: getRequestMeta(context).requestId }),
      real: async () => {
        requireAdmin(context)
        const now = new Date()
        let projector: ProjectorHealth = { state: 'disabled' }
        if (projectorStatus) {
          try {
            const status = await projectorStatus()
            projector = { state: 'ok', lag: status.lag, rebuildRequired: status.rebuildRequired }
          } catch {
            // Fail soft: an unreachable Neo4j is reported, the rest of the report still answers.
            projector = { state: 'unavailable' }
          }
        }
        const report = evaluateProductionHealth({
          facts: await health.collectFacts(now),
          projector,
          now,
        })
        return { mode: 'admin' as const, ...report, requestId: getRequestMeta(context).requestId }
      },
    })
  )
