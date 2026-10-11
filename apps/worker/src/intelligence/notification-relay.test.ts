import { describe, expect, it } from 'bun:test'
import { relayDueNotifications, violatesPrivacy } from './notification-relay'

type Row = {
  id: number
  channel: string
  privacyLevel: 'P0' | 'P1' | 'P2'
  payload: Record<string, unknown>
}

const createDecision = (rows: Row[]) => {
  const sent: Array<{ id: number; providerMessageId: string | null | undefined }> = []
  const failed: Array<{
    id: number
    errorCode: string
    now?: Date
    maxAttempts?: number
    retryAfterSeconds?: number | null
  }> = []
  const claims: Array<string[] | undefined> = []
  return {
    sent,
    failed,
    claims,
    decision: {
      claimDueNotifications: async (input: { channels?: string[] }) => {
        claims.push(input.channels)
        return rows.filter(row => input.channels?.includes(row.channel)) as never
      },
      markNotificationSent: async (input: { id: number; providerMessageId?: string | null }) => {
        sent.push({ id: input.id, providerMessageId: input.providerMessageId })
      },
      markNotificationFailed: async (input: {
        id: number
        errorCode: string
        maxAttempts?: number
        retryAfterSeconds?: number | null
      }) => {
        failed.push(input)
        return { dead: input.maxAttempts === 1 }
      },
    },
  }
}

const SECRET_WEBHOOK = 'https://discord.com/api/webhooks/123/secret-token'

describe('notification relay', () => {
  it('sends P1 text to the channel webhook without mentions and records the message id', async () => {
    const { decision, sent } = createDecision([
      {
        id: 1,
        channel: 'discord_flash',
        privacyLevel: 'P1',
        payload: { text: '[FLASH · RISQUE · CTO] Réduction recommandée.' },
      },
    ])
    const calls: Array<{ url: string; body: unknown }> = []
    const logs: unknown[] = []
    const result = await relayDueNotifications({
      decision,
      webhooks: { discord_flash: SECRET_WEBHOOK },
      log: event => logs.push(event),
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
        return new Response(JSON.stringify({ id: 'msg-1' }), { status: 200 })
      },
    })
    expect(result.sent).toBe(1)
    expect(sent).toEqual([{ id: 1, providerMessageId: 'msg-1' }])
    expect(calls[0]?.url).toBe(`${SECRET_WEBHOOK}?wait=true`)
    expect(calls[0]?.body).toEqual({
      content: '[FLASH · RISQUE · CTO] Réduction recommandée.',
      allowed_mentions: { parse: [] },
    })
    expect(JSON.stringify(logs)).not.toContain('secret-token')
  })

  it('never sends an amount in a P1 message', async () => {
    const { decision, failed } = createDecision([
      {
        id: 2,
        channel: 'discord_flash',
        privacyLevel: 'P1',
        payload: { text: 'Vendre 1 156 € de X' },
      },
    ])
    let called = false
    await relayDueNotifications({
      decision,
      webhooks: { discord_flash: SECRET_WEBHOOK },
      log: () => undefined,
      fetchImpl: async () => {
        called = true
        return new Response(null, { status: 204 })
      },
    })
    expect(called).toBe(false)
    expect(failed).toEqual([
      { id: 2, errorCode: 'PRIVACY_GUARD', now: expect.any(Date), maxAttempts: 1 },
    ])
    expect(violatesPrivacy('P1', 'Réduire de 900 EUR')).toBe(true)
    expect(violatesPrivacy('P1', 'épisode 3f2a9c1d, avant le 31/12/2026')).toBe(false)
  })

  it('waits for Discord rate limits and dead-letters permanent client errors', async () => {
    const { decision, failed } = createDecision([
      { id: 3, channel: 'discord_monthly', privacyLevel: 'P1', payload: { text: 'Rien à faire.' } },
      { id: 4, channel: 'discord_monthly', privacyLevel: 'P1', payload: { text: 'Rien à faire.' } },
      { id: 5, channel: 'discord_monthly', privacyLevel: 'P1', payload: { text: 'Rien à faire.' } },
    ])
    const statuses = [429, 404, 503]
    await relayDueNotifications({
      decision,
      webhooks: { discord_monthly: SECRET_WEBHOOK },
      log: () => undefined,
      fetchImpl: async () => {
        const status = statuses.shift() ?? 500
        return status === 429
          ? new Response(JSON.stringify({ retry_after: 2.4 }), { status })
          : new Response(null, { status })
      },
    })
    expect(
      failed.map(row => [row.id, row.errorCode, row.maxAttempts, row.retryAfterSeconds])
    ).toEqual([
      [3, 'HTTP_429', undefined, 3],
      [4, 'HTTP_404', 1, undefined],
      [5, 'HTTP_503', undefined, undefined],
    ])
  })

  it('claims nothing when no channel is configured', async () => {
    const { decision, claims } = createDecision([])
    const result = await relayDueNotifications({ decision, webhooks: {}, log: () => undefined })
    expect(result).toEqual({ sent: 0, retried: 0, dead: 0 })
    expect(claims).toEqual([])
  })
})
