import { describe, expect, it } from 'bun:test'
import {
  relayDueNotifications,
  startNotificationRelay,
  violatesPrivacy,
} from './notification-relay'

type Row = {
  id: number
  channel: string
  privacyLevel: 'P0' | 'P1' | 'P2'
  payload: Record<string, unknown>
  idempotencyKey?: string
  attempts?: number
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

/** A clock that only moves when the relay sleeps. */
const createClock = () => {
  let time = Date.parse('2026-10-21T10:00:00.000Z')
  const waits: number[] = []
  return {
    waits,
    now: () => new Date(time),
    sleep: async (ms: number) => {
      waits.push(ms)
      time += ms
    },
  }
}

const delivered = (id: string) => new Response(JSON.stringify({ id }), { status: 200 })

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
    const clock = createClock()
    await relayDueNotifications({
      decision,
      webhooks: { discord_monthly: SECRET_WEBHOOK },
      log: () => undefined,
      now: clock.now,
      sleep: clock.sleep,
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
    // The next send on the channel waited out the 429, then the channel spacing.
    expect(clock.waits).toEqual([3000, 2000])
  })

  it('claims nothing when no channel is configured', async () => {
    const { decision, claims } = createDecision([])
    const result = await relayDueNotifications({ decision, webhooks: {}, log: () => undefined })
    expect(result).toEqual({ sent: 0, retried: 0, dead: 0 })
    expect(claims).toEqual([])
  })

  it('routes #finance-flash, #finance-monthly and #finance-system to their own webhooks', async () => {
    const { decision, sent, claims } = createDecision([
      {
        id: 10,
        channel: 'discord_flash',
        privacyLevel: 'P1',
        idempotencyKey: 'flash:f-1',
        attempts: 1,
        payload: { text: '[FLASH · RISQUE · CTO] Réduction recommandée.' },
      },
      {
        id: 11,
        channel: 'discord_monthly',
        privacyLevel: 'P1',
        idempotencyKey: 'monthly:2026-10',
        attempts: 1,
        payload: { text: '[DÉCISION · OCTOBRE 2026] 4 actions ce mois-ci (PEA, CTO).' },
      },
      {
        id: 12,
        channel: 'discord_system',
        privacyLevel: 'P0',
        idempotencyKey: 'system:journal-integrity:2026-10-21',
        attempts: 2,
        payload: { text: '[SYSTÈME] Données 92 %, sauvegarde OK.' },
      },
    ])
    const webhooks = {
      discord_flash: 'https://discord.com/api/webhooks/1/flash-secret',
      discord_monthly: 'https://discord.com/api/webhooks/2/monthly-secret',
      discord_system: 'https://discord.com/api/webhooks/3/system-secret?thread_id=9',
    }
    const urls: string[] = []
    const logs: Array<Record<string, unknown>> = []
    const counted: unknown[] = []
    const clock = createClock()
    const result = await relayDueNotifications({
      decision,
      webhooks,
      log: event => logs.push(event),
      now: clock.now,
      sleep: clock.sleep,
      countDelivery: async event => {
        counted.push(event)
      },
      fetchImpl: async url => {
        urls.push(String(url))
        return delivered(`msg-${urls.length}`)
      },
    })
    expect(claims).toEqual([['discord_flash', 'discord_monthly', 'discord_system']])
    expect(urls).toEqual([
      `${webhooks.discord_flash}?wait=true`,
      `${webhooks.discord_monthly}?wait=true`,
      `${webhooks.discord_system}&wait=true`,
    ])
    expect(result).toEqual({ sent: 3, retried: 0, dead: 0 })
    expect(sent.map(row => row.id)).toEqual([10, 11, 12])
    // Different webhooks never wait for each other.
    expect(clock.waits).toEqual([])
    expect(counted).toEqual([
      { channel: 'discord_flash', outcome: 'sent', errorCode: null },
      { channel: 'discord_monthly', outcome: 'sent', errorCode: null },
      { channel: 'discord_system', outcome: 'sent', errorCode: null },
    ])
    expect(logs.filter(event => event.msg === 'notification delivered')).toEqual([
      expect.objectContaining({
        channel: 'discord_flash',
        idempotencyKey: 'flash:f-1',
        attempt: 1,
      }),
      expect.objectContaining({ channel: 'discord_monthly', idempotencyKey: 'monthly:2026-10' }),
      expect.objectContaining({ channel: 'discord_system', attempt: 2 }),
    ])
    expect(logs.at(-1)).toEqual({
      level: 'info',
      msg: 'notification relay pass completed',
      sent: 3,
      retried: 0,
      dead: 0,
      channels: {
        discord_flash: { sent: 1, retried: 0, dead: 0 },
        discord_monthly: { sent: 1, retried: 0, dead: 0 },
        discord_system: { sent: 1, retried: 0, dead: 0 },
      },
    })
    const serializedLogs = JSON.stringify(logs)
    for (const secret of ['flash-secret', 'monthly-secret', 'system-secret', 'Réduction']) {
      expect(serializedLogs).not.toContain(secret)
    }
  })

  it('dead-letters every message the privacy guard refuses and never calls Discord', async () => {
    const refused: Array<[Row['privacyLevel'], string, string]> = [
      ['P1', 'Réduire de 900 euros', 'currency_amount'],
      ['P1', 'Réduire de €900', 'currency_amount'],
      ['P1', 'Réduire de € 900', 'currency_amount'],
      ['P1', 'Une ligne de 7,6 k€', 'currency_amount'],
      ['P1', 'Une ligne de 7.6k EUR', 'currency_amount'],
      ['P1', 'Solde 1 200,50 €', 'currency_amount'],
      ['P1', 'Réduire de EUR 900', 'currency_amount'],
      ['P1', 'Réduire de 900 EUROS', 'currency_amount'],
      ['P1', 'Achat USD 50', 'currency_amount'],
      ['P1', 'Achat $50', 'currency_amount'],
      ['P1', 'Achat 50 $', 'currency_amount'],
      ['P1', 'Vendre 12 BTC', 'crypto_quantity'],
      ['P1', 'La poche pèse 12 % du patrimoine', 'percentage'],
      ['P0', 'Virement FR76 3000 6000 0112 3456 7890 189', 'iban'],
      ['P0', 'Compte n° 12345678901 en erreur', 'account_number'],
      ['P0', 'Prix manquant pour FR0000120271', 'isin'],
      ['P2', 'Rien à faire ce mois-ci.', 'privacy_level'],
    ]
    const { decision, failed, sent } = createDecision(
      refused.map(([privacyLevel, text], index) => ({
        id: 100 + index,
        channel: 'discord_flash',
        privacyLevel,
        payload: { text },
      }))
    )
    const logs: Array<Record<string, unknown>> = []
    let calls = 0
    const result = await relayDueNotifications({
      decision,
      webhooks: { discord_flash: SECRET_WEBHOOK },
      log: event => logs.push(event),
      fetchImpl: async () => {
        calls += 1
        return delivered('never')
      },
    })
    expect(calls).toBe(0)
    expect(sent).toEqual([])
    expect(result).toEqual({ sent: 0, retried: 0, dead: refused.length })
    expect(failed.map(row => [row.errorCode, row.maxAttempts])).toEqual(
      refused.map(() => ['PRIVACY_GUARD', 1])
    )
    expect(
      logs
        .filter(event => event.msg === 'notification dead-lettered')
        .map(event => event.privacyRule)
    ).toEqual(refused.map(([, , rule]) => rule))
    const serializedLogs = JSON.stringify(logs)
    for (const [, text] of refused) expect(serializedLogs).not.toContain(text)
  })

  it('spaces sends on one webhook and waits out an exhausted rate-limit bucket', async () => {
    const { decision, sent } = createDecision(
      [20, 21, 22].map(id => ({
        id,
        channel: 'discord_flash',
        privacyLevel: 'P1' as const,
        payload: { text: 'Rien à faire.' },
      }))
    )
    const clock = createClock()
    const bucket = [
      { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '3.5' },
      { 'x-ratelimit-remaining': '4', 'x-ratelimit-reset-after': '1' },
      {},
    ]
    await relayDueNotifications({
      decision,
      webhooks: { discord_flash: SECRET_WEBHOOK },
      log: () => undefined,
      now: clock.now,
      sleep: clock.sleep,
      fetchImpl: async () =>
        new Response(JSON.stringify({ id: 'msg' }), { status: 200, headers: bucket.shift() ?? {} }),
    })
    expect(sent.map(row => row.id)).toEqual([20, 21, 22])
    expect(clock.waits).toEqual([3500, 2000])
  })

  it('defers the rest of a channel after a long 429, and every channel after a global one', async () => {
    const rows: Row[] = [
      { id: 30, channel: 'discord_flash', privacyLevel: 'P1', payload: { text: 'Un.' } },
      { id: 31, channel: 'discord_flash', privacyLevel: 'P1', payload: { text: 'Deux.' } },
      { id: 32, channel: 'discord_monthly', privacyLevel: 'P1', payload: { text: 'Trois.' } },
    ]
    const run = async (global: boolean) => {
      const { decision, failed, sent } = createDecision(rows)
      const urls: string[] = []
      const clock = createClock()
      await relayDueNotifications({
        decision,
        webhooks: { discord_flash: SECRET_WEBHOOK, discord_monthly: `${SECRET_WEBHOOK}-monthly` },
        log: () => undefined,
        now: clock.now,
        sleep: clock.sleep,
        fetchImpl: async url => {
          urls.push(String(url))
          return urls.length === 1
            ? new Response(JSON.stringify({ retry_after: 30, global }), { status: 429 })
            : delivered('msg')
        },
      })
      return { failed, sent, urls, waits: clock.waits }
    }

    const local = await run(false)
    expect(local.urls).toEqual([
      `${SECRET_WEBHOOK}?wait=true`,
      `${SECRET_WEBHOOK}-monthly?wait=true`,
    ])
    expect(local.failed.map(row => [row.id, row.errorCode, row.retryAfterSeconds])).toEqual([
      [30, 'HTTP_429', 30],
      [31, 'RATE_LIMITED', 30],
    ])
    expect(local.sent.map(row => row.id)).toEqual([32])
    expect(local.waits).toEqual([])

    const global = await run(true)
    expect(global.urls).toEqual([`${SECRET_WEBHOOK}?wait=true`])
    expect(global.failed.map(row => [row.id, row.errorCode, row.retryAfterSeconds])).toEqual([
      [30, 'HTTP_429', 30],
      [31, 'RATE_LIMITED', 30],
      [32, 'RATE_LIMITED', 30],
    ])
    expect(global.sent).toEqual([])
  })

  it('keeps delivering when the delivery counter fails', async () => {
    const { decision, sent } = createDecision([
      {
        id: 40,
        channel: 'discord_system',
        privacyLevel: 'P0',
        payload: { text: 'Sauvegarde OK.' },
      },
    ])
    const logs: Array<Record<string, unknown>> = []
    const result = await relayDueNotifications({
      decision,
      webhooks: { discord_system: SECRET_WEBHOOK },
      log: event => logs.push(event),
      countDelivery: async () => {
        throw new Error('redis down')
      },
      fetchImpl: async () => delivered('msg-40'),
    })
    expect(result.sent).toBe(1)
    expect(sent).toEqual([{ id: 40, providerMessageId: 'msg-40' }])
    expect(logs).toContainEqual({
      level: 'warn',
      msg: 'notification delivery counter failed',
      channel: 'discord_system',
      errName: 'Error',
    })
  })

  it('never reads a failure to record a delivered message as a failed send', async () => {
    const { decision, failed } = createDecision([
      { id: 50, channel: 'discord_flash', privacyLevel: 'P1', payload: { text: 'Rien à faire.' } },
    ])
    let calls = 0
    await expect(
      relayDueNotifications({
        decision: {
          ...decision,
          markNotificationSent: async () => {
            throw new Error('database unavailable')
          },
        },
        webhooks: { discord_flash: SECRET_WEBHOOK },
        log: () => undefined,
        fetchImpl: async () => {
          calls += 1
          return delivered('msg-50')
        },
      })
    ).rejects.toThrow('database unavailable')
    // Not marked failed, so not retried: Discord already shows the message once.
    expect(calls).toBe(1)
    expect(failed).toEqual([])
  })
})

describe('notification relay switch', () => {
  it('sends nothing while NOTIFICATION_RELAY_ENABLED is off (the default)', () => {
    let scheduled = 0
    let passes = 0
    const logs: Array<Record<string, unknown>> = []
    const timer = startNotificationRelay({
      enabled: false,
      intervalMs: 1,
      relay: async () => {
        passes += 1
      },
      log: entry => logs.push(entry),
      setIntervalFn: (() => {
        scheduled += 1
        return 0
      }) as unknown as typeof setInterval,
    })
    expect(timer).toBeNull()
    expect(scheduled).toBe(0)
    expect(passes).toBe(0)
    expect(logs).toEqual([
      expect.objectContaining({ level: 'warn', reason: 'NOTIFICATION_RELAY_ENABLED=false' }),
    ])
  })
})
