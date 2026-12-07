import { describe, expect, it } from 'bun:test'
import { createHandlePowensCallbackUseCase } from './create-handle-callback-use-case'

describe('createHandlePowensCallbackUseCase', () => {
  it('is idempotent for repeated callbacks with the same provider connection id', async () => {
    const upsertedConnectionIds = new Set<string>()
    const enqueuedConnectionIds: string[] = []
    const handleCallback = createHandlePowensCallbackUseCase({
      exchangeCodeForToken: async () => ({
        access_token: 'provider-access-token',
      }),
      upsertConnectedConnection: async ({ connectionId, encryptedAccessToken }) => {
        expect(encryptedAccessToken).not.toContain('provider-access-token')
        upsertedConnectionIds.add(connectionId)
      },
      enqueueConnectionSync: async ({ connectionId }) => {
        enqueuedConnectionIds.push(connectionId)
      },
      encryptionKey: 'x'.repeat(32),
    })

    await handleCallback({
      connectionId: 'conn-1',
      encodedCode: 'callback-code',
      requestId: 'req-1',
    })
    await handleCallback({
      connectionId: 'conn-1',
      encodedCode: 'callback-code',
      requestId: 'req-2',
    })

    expect([...upsertedConnectionIds]).toEqual(['conn-1'])
    expect(enqueuedConnectionIds).toEqual(['conn-1', 'conn-1'])
  })

  it('records every bank added in one webview session, not only the one the callback names', async () => {
    const upserted: Array<{ connectionId: string; encryptedAccessToken: string }> = []
    const enqueued: string[] = []
    const handleCallback = createHandlePowensCallbackUseCase({
      exchangeCodeForToken: async () => ({ access_token: 'provider-access-token' }),
      listUserConnectionIds: async accessToken => {
        expect(accessToken).toBe('provider-access-token')
        return ['34', '35']
      },
      upsertConnectedConnection: async ({ connectionId, encryptedAccessToken }) => {
        upserted.push({ connectionId, encryptedAccessToken })
      },
      enqueueConnectionSync: async ({ connectionId }) => {
        enqueued.push(connectionId)
      },
      encryptionKey: 'x'.repeat(32),
    })

    await handleCallback({ connectionId: '35', encodedCode: 'callback-code' })

    expect(upserted.map(row => row.connectionId)).toEqual(['35', '34'])
    // One Powens user, one token for both connections.
    expect(new Set(upserted.map(row => row.encryptedAccessToken)).size).toBe(1)
    expect(enqueued).toEqual(['35', '34'])
  })

  it('keeps the callback connection when listing the user connections fails', async () => {
    const upserted: string[] = []
    const handleCallback = createHandlePowensCallbackUseCase({
      exchangeCodeForToken: async () => ({ access_token: 'provider-access-token' }),
      listUserConnectionIds: async () => {
        throw new Error('powens unavailable')
      },
      upsertConnectedConnection: async ({ connectionId }) => {
        upserted.push(connectionId)
      },
      enqueueConnectionSync: async () => undefined,
      encryptionKey: 'x'.repeat(32),
    })

    await handleCallback({ connectionId: '35', encodedCode: 'callback-code' })

    expect(upserted).toEqual(['35'])
  })
})
