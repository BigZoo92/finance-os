import { encryptString } from '@finance-os/powens'
import type { PowensUseCases } from '../types'
import { decodePowensCode } from '../utils/decodePowensCode'

interface CreateHandlePowensCallbackUseCaseDependencies {
  exchangeCodeForToken: (code: string) => Promise<{ access_token: string }>
  /** Every connection of the Powens user behind the token (fail-soft: the callback's own id is kept). */
  listUserConnectionIds?: (accessToken: string) => Promise<string[]>
  upsertConnectedConnection: (params: {
    connectionId: string
    encryptedAccessToken: string
    now: Date
  }) => Promise<void>
  enqueueConnectionSync: (params: { connectionId: string; requestId?: string }) => Promise<void>
  encryptionKey: string
}

export const createHandlePowensCallbackUseCase = ({
  exchangeCodeForToken,
  listUserConnectionIds,
  upsertConnectedConnection,
  enqueueConnectionSync,
  encryptionKey,
}: CreateHandlePowensCallbackUseCaseDependencies): PowensUseCases['handleCallback'] => {
  return async ({ connectionId, encodedCode, requestId }) => {
    const decodedCode = decodePowensCode(encodedCode)
    const token = await exchangeCodeForToken(decodedCode)
    const encryptedToken = encryptString(token.access_token, encryptionKey)
    const now = new Date()

    // One webview session can add several banks, but the callback names only the last
    // connection: the others share the same Powens user and token.
    let siblingConnectionIds: string[] = []
    if (listUserConnectionIds) {
      try {
        siblingConnectionIds = await listUserConnectionIds(token.access_token)
      } catch {
        siblingConnectionIds = []
      }
    }
    const connectionIds = [...new Set([connectionId, ...siblingConnectionIds])]

    for (const id of connectionIds) {
      await upsertConnectedConnection({
        connectionId: id,
        encryptedAccessToken: encryptedToken,
        now,
      })
    }

    for (const id of connectionIds) {
      await enqueueConnectionSync({
        connectionId: id,
        ...(requestId !== undefined ? { requestId } : {}),
      })
    }
  }
}
