import { Elysia } from 'elysia'
import { getAuth } from '../../auth/context'

/**
 * Home domain routes (BigZoo-OS contract v1, docs/bigzoo-os/contract.md).
 * The home domain owner extends this module; the mount in src/index.ts stays as is.
 */
export const createHomeRoutes = () =>
  new Elysia({ prefix: '/home' }).get('/status', context => ({
    ok: true as const,
    domain: 'home' as const,
    scope: getAuth(context).mode === 'admin' ? ('owner' as const) : ('visitor' as const),
  }))
