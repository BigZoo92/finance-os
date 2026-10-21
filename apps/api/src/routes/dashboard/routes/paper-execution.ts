import { Elysia, t } from 'elysia'
import { getRequestMeta } from '../../../auth/context'
import { demoOrReal } from '../../../auth/demo-mode'
import { requireAdmin } from '../../../auth/guard'
import { DEMO_PAPER_BOUNDARY_STATUS, type PaperBoundaryUseCases } from '../domain/execution'

/**
 * Paper execution boundary (AlphaFabric AF-08), admin only and DISABLED:
 * status, and storage/revocation of the owner-signed paper authorization.
 * No route here, or anywhere, submits a paper order, and there is no live
 * path at all. Visitors get a deterministic status and every mutation is
 * refused before any environment, database or provider read.
 */

const forbidden = (requestId: string) => ({
  ok: false as const,
  code: 'DEMO_MODE_FORBIDDEN' as const,
  message: 'Admin session required',
  requestId,
})

const NONCE = '^[A-Za-z0-9_-]{22,128}$'

export const createPaperExecutionRoute = ({ useCases }: { useCases: PaperBoundaryUseCases }) =>
  new Elysia()
    .get('/execution/paper/status', context =>
      demoOrReal({
        context,
        demo: () => DEMO_PAPER_BOUNDARY_STATUS,
        real: () => {
          requireAdmin(context)
          return useCases.status()
        },
      })
    )
    .post(
      '/execution/paper/authorizations',
      async context => {
        const { requestId } = getRequestMeta(context)
        return demoOrReal({
          context,
          demo: () => {
            context.set.status = 403
            return forbidden(requestId)
          },
          real: async () => {
            requireAdmin(context)
            const result = await useCases.storeAuthorization(context.body)
            context.set.status = result.ok
              ? result.status === 'stored'
                ? 201
                : 200
              : result.code === 'paper_not_configured'
                ? 409
                : 422
            return { ...result, requestId }
          },
        })
      },
      {
        // The document is checked strictly by the verifier (exact keys, Ed25519 signature).
        body: t.Object({
          authorization: t.Unknown(),
          signature: t.String({ minLength: 1, maxLength: 256 }),
        }),
      }
    )
    .post(
      '/execution/paper/authorizations/:nonce/revoke',
      async context => {
        const { requestId } = getRequestMeta(context)
        return demoOrReal({
          context,
          demo: () => {
            context.set.status = 403
            return forbidden(requestId)
          },
          real: async () => {
            requireAdmin(context)
            const outcome = await useCases.revokeAuthorization({
              nonce: context.params.nonce,
              reason: context.body.reason,
            })
            if (outcome === 'not_found') context.set.status = 404
            return { ok: outcome !== 'not_found', outcome, requestId }
          },
        })
      },
      {
        params: t.Object({ nonce: t.String({ pattern: NONCE }) }),
        body: t.Object({ reason: t.String({ minLength: 3, maxLength: 280 }) }),
      }
    )
