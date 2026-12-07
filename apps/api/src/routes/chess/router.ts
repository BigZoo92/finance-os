import { Elysia } from 'elysia'
import { getAuth } from '../../auth/context'

/**
 * Chess domain routes (BigZoo-OS contract v1, docs/bigzoo-os/contract.md).
 * The chess domain owner extends this module; the mount in src/index.ts stays as is.
 */
export const createChessRoutes = () =>
  new Elysia({ prefix: '/chess' }).get('/status', context => ({
    ok: true as const,
    domain: 'chess' as const,
    scope: getAuth(context).mode === 'admin' ? ('owner' as const) : ('visitor' as const),
  }))
