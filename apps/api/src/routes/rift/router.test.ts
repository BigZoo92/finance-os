import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { getShowcaseDataset } from '@finance-os/rift/showcase'
import { Effect } from 'effect'
import { Elysia } from 'elysia'
import { isDemoModeForbiddenError } from '../../auth/guard'
import { createRiftRoutes } from './router'
import { type OwnerRecords, RiftStoreError, type RiftStoreShape } from './store'

const showcase = getShowcaseDataset()

const ownerRecords: OwnerRecords = {
  account: { puuid: 'owner-puuid-private', gameName: 'Owner', tagLine: 'REAL' },
  ranks: showcase.ranks,
  masteries: showcase.masteries,
  // Reuse showcase matches re-keyed to the owner puuid to simulate collected data.
  matches: showcase.matches.slice(0, 60).map(match => ({
    ...match,
    participants: match.participants.map(participant =>
      participant.puuid === showcase.account.puuid
        ? { ...participant, puuid: 'owner-puuid-private' }
        : participant
    ),
  })),
  timelines: new Map(showcase.timelines),
  consentedDuoPuuids: [],
  duoLabels: {},
}

type Calls = { setPublication: boolean[]; setTarget: unknown[]; ensureSalt: number }

const createStore = (
  options: {
    publication?: boolean
    owner?: OwnerRecords | null
    failing?: boolean
    keyType?: string | null
    salt?: string | null
  } = {}
) => {
  const calls: Calls = { setPublication: [], setTarget: [], ensureSalt: 0 }
  const fail = (operation: string) => Effect.fail(new RiftStoreError({ operation, cause: 'down' }))
  const ok = <T>(value: T) => (options.failing ? fail('x') : Effect.succeed(value))
  const store: RiftStoreShape = {
    loadOwnerRecords: ok(options.owner ?? null),
    getPublicationState: ok({
      enabled: options.publication ?? false,
      riotKeyType: options.keyType === undefined ? 'production' : options.keyType,
      publicIdSalt: options.salt === undefined ? 'installation-salt' : options.salt,
    }),
    ensurePublicIdSalt: Effect.suspend(() => {
      calls.ensureSalt += 1
      return ok(options.salt ?? 'installation-salt')
    }),
    getSettings: ok({
      publicationEnabled: options.publication ?? false,
      publishedAt: null,
      preferences: { mutedCategories: [], minStrength: 'medium' },
      target: null,
      duoConsents: [],
    }),
    setTarget: input => {
      calls.setTarget.push(input)
      return ok(undefined)
    },
    setPublication: enabled => {
      calls.setPublication.push(enabled)
      return ok(undefined)
    },
    setPreferences: () => ok(undefined),
    listNotes: ok([]),
    addNote: input =>
      ok({
        id: 1,
        matchId: input.matchId,
        body: input.body,
        createdAt: '2026-12-07T00:00:00.000Z',
        updatedAt: '2026-12-07T00:00:00.000Z',
      }),
    deleteNote: () => ok(true),
    listNotebook: ok([]),
    addNotebook: query =>
      ok({ id: 1, title: query.title, query, createdAt: '2026-12-07T00:00:00.000Z' }),
    deleteNotebook: () => ok(true),
    addDuoConsent: () => ok(undefined),
    revokeDuoConsent: () => ok(true),
  }
  return { store, calls }
}

const createApp = (mode: 'admin' | 'demo', store: RiftStoreShape) =>
  new Elysia()
    .derive(() => ({
      auth: { mode } as const,
      internalAuth: { hasValidToken: false, tokenSource: null },
      requestMeta: { requestId: 'req-rift', startedAtMs: 0 },
    }))
    .onError(({ error, set }) => {
      if (isDemoModeForbiddenError(error)) {
        set.status = 403
        return { ok: false, code: error.code, message: error.message, requestId: error.requestId }
      }
      return undefined
    })
    .use(createRiftRoutes({ store }))

type LooseResponse = Omit<Response, 'json'> & { json: () => Promise<any> }

const get = (app: ReturnType<typeof createApp>, path: string) =>
  app.handle(new Request(`http://finance-os.local${path}`)) as Promise<LooseResponse>
const send = (app: ReturnType<typeof createApp>, method: string, path: string, body: unknown) =>
  app.handle(
    new Request(`http://finance-os.local${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ) as Promise<LooseResponse>

const originalFetch = globalThis.fetch
let fetchCalls = 0
beforeAll(() => {
  globalThis.fetch = (async () => {
    fetchCalls += 1
    throw new Error('RIFT routes must never call the network')
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = originalFetch
})

describe('rift public reads', () => {
  it('serve the labelled showcase to visitors by default, cacheable', async () => {
    const response = await get(createApp('demo', createStore().store), '/rift/overview')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('public')
    const body = await response.json()
    expect(body.provenance).toBe('showcase')
    expect(body.source.kind).toBe('synthetic')
    expect(JSON.stringify(body)).not.toContain('puuid')
  })

  it('serve published owner data only when publication is enabled', async () => {
    const off = await (
      await get(createApp('demo', createStore({ owner: ownerRecords }).store), '/rift/overview')
    ).json()
    expect(off.provenance).toBe('showcase')
    const on = await (
      await get(
        createApp('demo', createStore({ owner: ownerRecords, publication: true }).store),
        '/rift/overview'
      )
    ).json()
    expect(on.provenance).toBe('published')
    expect(on.profile.displayName).toBe('Owner#REAL')
    expect(JSON.stringify(on)).not.toContain('owner-puuid-private')
  })

  it('serve the owner private view with no-store to the admin', async () => {
    const response = await get(
      createApp('admin', createStore({ owner: ownerRecords }).store),
      '/rift/overview'
    )
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect((await response.json()).provenance).toBe('private')
  })

  it('fail soft to the showcase when the store is down', async () => {
    const response = await get(
      createApp('demo', createStore({ failing: true }).store),
      '/rift/overview'
    )
    expect(response.status).toBe(200)
    expect((await response.json()).provenance).toBe('showcase')
  })

  it('return 404 for an unknown match and serve a known one with replay data', async () => {
    const app = createApp('demo', createStore().store)
    expect((await get(app, '/rift/games/EUW1_missing')).status).toBe(404)
    const matchId = showcase.playerGames[3]!.matchId
    const body = await (await get(app, `/rift/games/${matchId}?minute=12`)).json()
    expect(body.replay.frames.length).toBeGreaterThan(10)
    expect(body.twin.minute).toBe(12)
  })

  it('answer coach questions deterministically', async () => {
    const body = await (
      await get(createApp('demo', createStore().store), '/rift/coach?question=tilt')
    ).json()
    expect(body.answer.status).toBe('ok')
    expect(
      (await get(createApp('demo', createStore().store), '/rift/coach?question=unknown')).status
    ).toBe(404)
  })

  it('validate notebook queries', async () => {
    const app = createApp('demo', createStore().store)
    const bad = await get(app, '/rift/lab/notebook?metric=winRate&left=notjson')
    expect(bad.status).toBe(400)
    const good = await get(
      app,
      `/rift/lab/notebook?metric=winRate&left=${encodeURIComponent('{"minSessionIndex":3}')}&right=${encodeURIComponent('{"maxSessionIndex":2}')}`
    )
    expect(good.status).toBe(200)
  })
})

describe('rift owner routes', () => {
  it('reject visitor mutations with DEMO_MODE_FORBIDDEN before touching the store', async () => {
    const { store, calls } = createStore()
    const app = createApp('demo', store)
    const response = await send(app, 'PUT', '/rift/owner/publication', { enabled: true })
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('DEMO_MODE_FORBIDDEN')
    expect(calls.setPublication).toEqual([])
    expect((await get(app, '/rift/owner/settings')).status).toBe(403)
    expect(
      (
        await send(app, 'PUT', '/rift/owner/target', {
          gameName: 'Owner',
          tagLine: 'REAL',
          platform: 'EUW1',
          enabled: true,
        })
      ).status
    ).toBe(403)
    expect(calls.setTarget).toEqual([])
    expect(
      (await send(app, 'POST', '/rift/owner/notes', { matchId: 'EUW1_1', body: 'x' })).status
    ).toBe(403)
  })

  it('let the admin toggle publication with private headers', async () => {
    const { store, calls } = createStore()
    const response = await send(createApp('admin', store), 'PUT', '/rift/owner/publication', {
      enabled: true,
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(calls.setPublication).toEqual([true])
  })

  it('write the ingest target with public identifiers only', async () => {
    const { store, calls } = createStore()
    const app = createApp('admin', store)
    expect(
      (
        await send(app, 'PUT', '/rift/owner/target', {
          gameName: 'Ow',
          tagLine: 'R',
          platform: 'XX',
          enabled: true,
        })
      ).status
    ).toBe(400)
    const response = await send(app, 'PUT', '/rift/owner/target', {
      gameName: 'Owner',
      tagLine: 'REAL',
      platform: 'EUW1',
      enabled: true,
      apiKey: 'RGAPI-should-be-dropped',
    })
    expect(response.status).toBe(200)
    expect(calls.setTarget).toEqual([
      { gameName: 'Owner', tagLine: 'REAL', platform: 'EUW1', enabled: true },
    ])
  })

  it('report a missing store as NOT_CONFIGURED', async () => {
    const response = await get(
      createApp('admin', createStore({ failing: true }).store),
      '/rift/owner/settings'
    )
    expect(response.status).toBe(503)
    expect((await response.json()).code).toBe('NOT_CONFIGURED')
  })

  it('preview what visitors would see', async () => {
    const body = await (
      await get(
        createApp('admin', createStore({ owner: ownerRecords }).store),
        '/rift/owner/publication/preview'
      )
    ).json()
    expect(body.available).toBe(true)
    expect(body.overview.provenance).toBe('published')
  })
})

describe('publication requires a Riot production key (contract §9)', () => {
  for (const keyType of ['development', 'personal', null] as const) {
    it(`serves the showcase to visitors when the last Riot run used ${keyType ?? 'no recorded'} key`, async () => {
      const response = await get(
        createApp('demo', createStore({ owner: ownerRecords, publication: true, keyType }).store),
        '/rift/overview'
      )
      const body = await response.json()
      expect(body.provenance).toBe('showcase')
      expect(JSON.stringify(body)).not.toContain('Owner#REAL')
    })
  }

  it('serves published owner data when the last Riot run used a production key', async () => {
    const body = await (
      await get(
        createApp(
          'demo',
          createStore({ owner: ownerRecords, publication: true, keyType: 'production' }).store
        ),
        '/rift/overview'
      )
    ).json()
    expect(body.provenance).toBe('published')
  })

  it('refuses to enable publication without a production key (409) but allows disabling and preview', async () => {
    const { store, calls } = createStore({ owner: ownerRecords, keyType: 'development' })
    const app = createApp('admin', store)
    const refused = await send(app, 'PUT', '/rift/owner/publication', { enabled: true })
    expect(refused.status).toBe(409)
    expect(refused.headers.get('cache-control')).toBe('private, no-store')
    const body = await refused.json()
    expect(body.code).toBe('RIFT_PRODUCTION_KEY_REQUIRED')
    expect(body.message).toContain('production')
    expect(calls.setPublication).toEqual([])
    expect((await send(app, 'PUT', '/rift/owner/publication', { enabled: false })).status).toBe(200)
    expect(calls.setPublication).toEqual([false])
    const preview = await (await get(app, '/rift/owner/publication/preview')).json()
    expect(preview.available).toBe(true)
  })
})

describe('duo consent revocation is never undone by a concurrent load', () => {
  const duoPuuid = showcase.consentedDuoPuuids[0]!
  const gate = () => {
    let open!: () => void
    const opened = new Promise<void>(resolve => {
      open = resolve
    })
    return { open, opened }
  }

  const createConsentStore = (options: { slowLoad?: Promise<void> } = {}) => {
    const { store } = createStore({ owner: ownerRecords })
    let consent = [duoPuuid]
    const write = gate()
    const writeStarted = gate()
    const consentStore: RiftStoreShape = {
      ...store,
      loadOwnerRecords: Effect.suspend(() => {
        const snapshot = [...consent]
        return Effect.promise(() => options.slowLoad ?? Promise.resolve()).pipe(
          Effect.as({
            ...ownerRecords,
            consentedDuoPuuids: snapshot,
            duoLabels: Object.fromEntries(snapshot.map(puuid => [puuid, 'Duo privé'])),
          })
        )
      }),
      revokeDuoConsent: () =>
        Effect.promise(async () => {
          writeStarted.open()
          await write.opened
          consent = []
          return true
        }),
    }
    return { store: consentStore, write, writeStarted }
  }

  const partners = async (app: ReturnType<typeof createApp>) =>
    ((await (await get(app, '/rift/duo')).json()).partners as { partnerLabel: string }[]).map(
      partner => partner.partnerLabel
    )

  it('a load during the revoke write does not survive the revocation', async () => {
    const { store, write, writeStarted } = createConsentStore()
    const app = createApp('admin', store)
    expect(await partners(app)).toContain('Duo privé')
    const revoke = send(app, 'DELETE', '/rift/owner/duo-consent/1', undefined)
    await writeStarted.opened
    // The write is not committed yet: this read still sees the consent and may memoize it.
    expect(await partners(app)).toContain('Duo privé')
    write.open()
    expect((await revoke).status).toBe(200)
    expect(await partners(app)).toEqual([])
  })

  it('a load that started before the revocation is discarded, not memoized', async () => {
    const slow = gate()
    const { store, write } = createConsentStore({ slowLoad: slow.opened })
    const app = createApp('admin', store)
    const stale = partners(app)
    await new Promise(resolve => setTimeout(resolve, 5))
    write.open()
    expect((await send(app, 'DELETE', '/rift/owner/duo-consent/1', undefined)).status).toBe(200)
    slow.open()
    expect(await stale).toContain('Duo privé')
    expect(await partners(app)).toEqual([])
  })
})

describe('published match ids are opaque (no re-identification)', () => {
  const realIds = new Set(ownerRecords.matches.map(match => match.matchId))
  const publishedApp = (salt?: string | null) =>
    createApp(
      'demo',
      createStore({
        owner: ownerRecords,
        publication: true,
        ...(salt === undefined ? {} : { salt }),
      }).store
    )
  const gameIds = async (app: ReturnType<typeof createApp>) =>
    ((await (await get(app, '/rift/games?limit=100')).json()).items as { matchId: string }[]).map(
      item => item.matchId
    )

  it('never exposes a real Riot match id to visitors and resolves the opaque id server-side', async () => {
    const app = publishedApp()
    const ids = await gameIds(app)
    expect(ids.length).toBeGreaterThan(10)
    for (const id of ids) expect(realIds.has(id)).toBe(false)
    for (const path of ['/rift/overview', '/rift/progression', '/rift/museum', '/rift/duo']) {
      const text = JSON.stringify(await (await get(app, path)).json())
      for (const id of realIds) expect(text).not.toContain(id)
    }
    const detail = await get(app, `/rift/games/${ids[0]}?minute=10`)
    expect(detail.status).toBe(200)
    expect(JSON.stringify(await detail.json())).not.toContain([...realIds][0]!)
    expect((await get(app, `/rift/games/${ownerRecords.matches[0]!.matchId}`)).status).toBe(404)
  })

  it('keeps opaque ids stable per installation salt and different across salts', async () => {
    expect(await gameIds(publishedApp('salt-a'))).toEqual(await gameIds(publishedApp('salt-a')))
    expect(await gameIds(publishedApp('salt-a'))).not.toEqual(await gameIds(publishedApp('salt-b')))
  })

  it('serves the showcase while no salt exists, and enabling publication creates it first', async () => {
    expect((await (await get(publishedApp(null), '/rift/overview')).json()).provenance).toBe(
      'showcase'
    )
    const { store, calls } = createStore({ owner: ownerRecords })
    const response = await send(createApp('admin', store), 'PUT', '/rift/owner/publication', {
      enabled: true,
    })
    expect(response.status).toBe(200)
    expect(calls.ensureSalt).toBe(1)
    expect(calls.setPublication).toEqual([true])
  })

  it('keeps real ids in the owner private view', async () => {
    const body = await (
      await get(createApp('admin', createStore({ owner: ownerRecords }).store), '/rift/games')
    ).json()
    expect(realIds.has(body.items[0].matchId)).toBe(true)
  })
})

describe('cache headers follow owner fields', () => {
  it('never lets a response carrying owner preferences be publicly cached (showcase fallback)', async () => {
    // Admin without collected data: provenance falls back to showcase, but the
    // discoveries are filtered by the owner's private preferences.
    const response = await get(createApp('admin', createStore().store), '/rift/discoveries')
    expect(response.status).toBe(200)
    expect((await response.json()).provenance).toBe('showcase')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toContain('cookie')
  })

  it('keeps visitor discoveries cacheable', async () => {
    const response = await get(createApp('demo', createStore().store), '/rift/discoveries')
    expect(response.headers.get('cache-control')).toContain('public')
  })
})

describe('anonymous load is memoized', () => {
  const countingStore = () => {
    const { store } = createStore({ owner: ownerRecords, publication: true })
    const counts = { publication: 0, owner: 0 }
    const counting: RiftStoreShape = {
      ...store,
      getPublicationState: Effect.suspend(() => {
        counts.publication += 1
        return store.getPublicationState
      }).pipe(Effect.delay('5 millis')),
      loadOwnerRecords: Effect.suspend(() => {
        counts.owner += 1
        return store.loadOwnerRecords
      }).pipe(Effect.delay('5 millis')),
    }
    return { store: counting, counts }
  }

  it('reads the publication flag and owner records once for concurrent visitors (single flight)', async () => {
    const { store, counts } = countingStore()
    const app = createApp('demo', store)
    const bodies = await Promise.all(
      Array.from({ length: 10 }, async () => (await get(app, '/rift/overview')).json())
    )
    expect(bodies.every(body => body.provenance === 'published')).toBe(true)
    expect(counts).toEqual({ publication: 1, owner: 1 })
    for (const path of ['/rift/games', '/rift/identity', '/rift/progression']) await get(app, path)
    expect(counts).toEqual({ publication: 1, owner: 1 })
  })

  it('the publication PUT drops the memoized flag', async () => {
    const { store, counts } = countingStore()
    const shared = createRiftRoutes({ store })
    const appAs = (mode: 'admin' | 'demo') =>
      new Elysia()
        .derive(() => ({
          auth: { mode } as const,
          internalAuth: { hasValidToken: false, tokenSource: null },
          requestMeta: { requestId: 'req-rift', startedAtMs: 0 },
        }))
        .use(shared)
    await appAs('demo').handle(new Request('http://finance-os.local/rift/overview'))
    expect(counts.publication).toBe(1)
    await appAs('admin').handle(
      new Request('http://finance-os.local/rift/owner/publication', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      })
    )
    await appAs('demo').handle(new Request('http://finance-os.local/rift/overview'))
    expect(counts.publication).toBe(2)
  })
})

describe('network isolation', () => {
  it('never called fetch', () => {
    expect(fetchCalls).toBe(0)
  })
})
