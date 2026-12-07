import { Elysia } from 'elysia'
import { getAuth } from '../../auth/context'

/**
 * Rift domain routes (BigZoo-OS contract v1, docs/bigzoo-os/contract.md).
 * The rift domain owner extends this module; the mount in src/index.ts stays as is.
 */
export const createRiftRoutes = () =>
  new Elysia({ prefix: '/rift' }).get('/status', context => ({
    ok: true as const,
    domain: 'rift' as const,
    scope: getAuth(context).mode === 'admin' ? ('owner' as const) : ('visitor' as const),
  }))
