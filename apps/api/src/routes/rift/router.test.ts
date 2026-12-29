import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { getShowcaseDataset } from '@finance-os/rift/showcase'
import { Effect } from 'effect'
import { Elysia } from 'elysia'
import { isDemoModeForbiddenError } from '../../auth/guard'
import { createRiftRoutes } from './router'
import { type OwnerRecords, RiftStoreError, type RiftStoreShape } from './store'

const showcase = getShowcaseDataset()

/** Start of the first collector run made with a production Riot key (stored on enable). */
const PRODUCTION_KEY_SINCE = '2026-10-01T08:00:00.000Z'
const PRODUCTION_ERA = '2026-11-01T09:00:00.000Z'
const DEVELOPMENT_ERA = '2026-09-01T09:00:00.000Z'

// Reuse showcase matches re-keyed to the owner puuid to simulate collected data.
const ownerMatches = showcase.matches.slice(0, 60).map(match => ({
  ...match,
  participants: match.participants.map(participant =>
    participant.puuid === showcase.account.puuid
      ? { ...participant, puuid: 'owner-puuid-private' }
      : participant
  ),
}))

const fetchedAt = (eraOf: (matchId: string) => string | null): OwnerRecords['sourceFetchedAt'] => {
  const byMatch = (ids: Iterable<string>) =>
    new Map(
      [...ids].flatMap(id => {
        const at = eraOf(id)
        return at === null ? [] : [[id, at] as const]
      })
    )
  return {
    matches: byMatch(ownerMatches.map(match => match.matchId)),
    timelines: byMatch(showcase.timelines.keys()),
    ranks: new Map(showcase.ranks.map(rank => [rank.queueType, PRODUCTION_ERA])),
    masteries: new Map(showcase.masteries.map(mastery => [mastery.championId, PRODUCTION_ERA])),
  }
}

const ownerRecords: OwnerRecords = {
  account: { puuid: 'owner-puuid-private', gameName: 'Owner', tagLine: 'REAL' },
  ranks: showcase.ranks,
  masteries: showcase.masteries,
  matches: ownerMatches,
  timelines: new Map(showcase.timelines),
  consentedDuoPuuids: [],
  duoLabels: {},
  sourceFetchedAt: fetchedAt(() => PRODUCTION_ERA),
}

type Calls = {
  setPublication: boolean[]
  productionKeySince: (string | undefined)[]
  setTarget: unknown[]
  ensureSalt: number
}

const createStore = (
  options: {
    publication?: boolean
    owner?: OwnerRecords | null
    failing?: boolean
    keyType?: string | null
    salt?: string | null
    runStartedAt?: string | null
    productionKeySince?: string | null
  } = {}
) => {
  const calls: Calls = { setPublication: [], productionKeySince: [], setTarget: [], ensureSalt: 0 }
  const fail = (operation: string) => Effect.fail(new RiftStoreError({ operation, cause: 'down' }))
  const ok = <T>(value: T) => (options.failing ? fail('x') : Effect.succeed(value))
  const store: RiftStoreShape = {
    loadOwnerRecords: ok(options.owner ?? null),
    getPublicationState: ok({
      enabled: options.publication ?? false,
      riotKeyType: options.keyType === undefined ? 'production' : options.keyType,
      publicIdSalt: options.salt === undefined ? 'installation-salt' : options.salt,
      riotRunStartedAt:
        options.runStartedAt === undefined ? PRODUCTION_KEY_SINCE : options.runStartedAt,
      productionKeySince:
        options.productionKeySince === undefined
          ? PRODUCTION_KEY_SINCE
          : options.productionKeySince,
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
    setPublication: change => {
      calls.setPublication.push(change.enabled)
      calls.productionKeySince.push(change.enabled ? change.productionKeySince : undefined)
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

  it('serve the story figures with the same provenance and cache rules', async () => {
    const demo = await get(createApp('demo', createStore().store), '/rift/story')
    expect(demo.status).toBe(200)
    expect((await demo.json()).provenance).toBe('showcase')

    const admin = await get(
      createApp('admin', createStore({ owner: ownerRecords }).store),
      '/rift/story'
    )
    expect(admin.headers.get('cache-control')).toBe('private, no-store')
    expect((await admin.json()).provenance).toBe('private')

    const down = await get(createApp('demo', createStore({ failing: true }).store), '/rift/story')
    expect(down.status).toBe(200)
    expect((await down.json()).provenance).toBe('showcase')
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

  it('tell the owner the showcase is a degraded fallback, never a visitor', async () => {
    const admin = await get(
      createApp('admin', createStore({ failing: true }).store),
      '/rift/overview'
    )
    expect(admin.status).toBe(200)
    expect(admin.headers.get('cache-control')).toBe('private, no-store')
    const adminBody = await admin.json()
    expect(adminBody.provenance).toBe('showcase')
    expect(adminBody.degraded).toBe(true)

    const visitorBody = await (
      await get(createApp('demo', createStore({ failing: true }).store), '/rift/overview')
    ).json()
    expect(visitorBody.degraded).toBeUndefined()

    const healthy = await (
      await get(createApp('admin', createStore({ owner: ownerRecords }).store), '/rift/overview')
    ).json()
    expect(healthy.degraded).toBeUndefined()
  })

  it('names owner champions from the Data Dragon catalog, with the static fallback', async () => {
    const withMastery = (championNames?: ReadonlyMap<number, string>): OwnerRecords => ({
      ...ownerRecords,
      masteries: [
        { championId: 9999, championLevel: 5, championPoints: 100, lastPlayTime: '2026-12-01' },
      ],
      ...(championNames ? { championNames } : {}),
    })
    const nameOf = async (owner: OwnerRecords) => {
      const body = await (
        await get(createApp('admin', createStore({ owner }).store), '/rift/champions')
      ).json()
      return body.masteries.find((item: { championId: number }) => item.championId === 9999)?.name
    }
    expect(await nameOf(withMastery(new Map([[9999, 'Vraie Championne']])))).toBe(
      'Vraie Championne'
    )
    expect(await nameOf(withMastery())).toBe('Champion 9999')
    expect(await nameOf(withMastery(new Map()))).toBe('Champion 9999')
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

describe('rift public reads stay up when the source breaks unexpectedly', () => {
  it('serves the labelled showcase to a visitor when the store dies with a defect', async () => {
    const base = createStore({ publication: true, owner: ownerRecords }).store
    const store: RiftStoreShape = {
      ...base,
      getPublicationState: Effect.die(new Error('connection reset')),
    }
    const response = await get(createApp('demo', store), '/rift/overview')
    expect(response.status).toBe(200)
    expect((await response.json()).provenance).toBe('showcase')
  })

  it('serves the labelled showcase to the owner when loading records dies', async () => {
    const base = createStore({ owner: ownerRecords }).store
    const store: RiftStoreShape = { ...base, loadOwnerRecords: Effect.die(new Error('timeout')) }
    const response = await get(createApp('admin', store), '/rift/overview')
    expect(response.status).toBe(200)
    expect((await response.json()).provenance).toBe('showcase')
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

describe('published data is limited to records collected under the production key', () => {
  // First 30 matches collected with a development key, then 25 with the production key;
  // the last 5 have no source document (owner-only, fail closed).
  const era = new Map(
    ownerMatches.map((match, index) => [
      match.matchId,
      index < 30 ? DEVELOPMENT_ERA : index < 55 ? PRODUCTION_ERA : null,
    ])
  )
  const mixed: OwnerRecords = {
    ...ownerRecords,
    sourceFetchedAt: fetchedAt(id => era.get(id) ?? null),
  }
  const productionMatches = ownerMatches.filter(match => era.get(match.matchId) === PRODUCTION_ERA)
  const ownerWins = productionMatches.filter(
    match => match.participants.find(item => item.puuid === 'owner-puuid-private')?.win
  ).length
  const visitorApp = (options: Parameters<typeof createStore>[0] = {}) =>
    createApp('demo', createStore({ owner: mixed, publication: true, ...options }).store)

  it('excludes history collected before the production key and matches without a source document', async () => {
    const games = await (await get(visitorApp(), '/rift/games?limit=100')).json()
    expect(games.provenance).toBe('published')
    expect(games.total).toBe(25)
    expect(games.source.games).toBe(25)
  })

  it('computes visitor aggregates from the same filtered set', async () => {
    const app = visitorApp()
    const overview = await (await get(app, '/rift/overview')).json()
    expect(overview.summary.games).toBe(25)
    expect(overview.summary.wins).toBe(ownerWins)
    expect(overview.dna.every((dimension: { n: number }) => dimension.n <= 25)).toBe(true)
    const meta = await (await get(app, '/rift/meta')).json()
    expect(meta.populationN).toBe(25 * 9)
    const champions = await (await get(app, '/rift/champions')).json()
    expect(
      champions.personal.reduce((sum: number, row: { games: number }) => sum + row.games, 0)
    ).toBe(25)
    for (const path of ['/rift/museum', '/rift/identity', '/rift/lab', '/rift/discoveries']) {
      expect((await (await get(app, path)).json()).source.games).toBe(25)
    }
  })

  it('serves the showcase when every collected match predates the production key', async () => {
    const body = await (
      await get(visitorApp({ productionKeySince: '2026-12-01T00:00:00.000Z' }), '/rift/overview')
    ).json()
    expect(body.provenance).toBe('showcase')
    expect(JSON.stringify(body)).not.toContain('Owner#REAL')
  })

  it('serves the showcase while the production-key start is unknown (column missing or never enabled)', async () => {
    const body = await (
      await get(visitorApp({ productionKeySince: null }), '/rift/overview')
    ).json()
    expect(body.provenance).toBe('showcase')
  })

  it('serves the showcase when no Riot run report exists', async () => {
    const body = await (
      await get(visitorApp({ keyType: null, runStartedAt: null }), '/rift/overview')
    ).json()
    expect(body.provenance).toBe('showcase')
  })

  it('leaves the owner private view unaffected', async () => {
    const games = await (
      await get(createApp('admin', createStore({ owner: mixed }).store), '/rift/games?limit=100')
    ).json()
    expect(games.provenance).toBe('private')
    expect(games.total).toBe(60)
  })

  it('records the production run start time when the owner enables publication', async () => {
    const { store, calls } = createStore({
      owner: mixed,
      runStartedAt: '2026-10-05T07:30:00.000Z',
      productionKeySince: null,
    })
    const app = createApp('admin', store)
    expect((await send(app, 'PUT', '/rift/owner/publication', { enabled: true })).status).toBe(200)
    expect((await send(app, 'PUT', '/rift/owner/publication', { enabled: false })).status).toBe(200)
    expect(calls.setPublication).toEqual([true, false])
    expect(calls.productionKeySince).toEqual(['2026-10-05T07:30:00.000Z', undefined])
  })

  it('refuses to re-enable after a development run and cuts off at a new production run', async () => {
    const afterDevRun = createStore({ owner: mixed, keyType: 'development' })
    const devApp = createApp('admin', afterDevRun.store)
    expect((await send(devApp, 'PUT', '/rift/owner/publication', { enabled: false })).status).toBe(
      200
    )
    expect((await send(devApp, 'PUT', '/rift/owner/publication', { enabled: true })).status).toBe(
      409
    )
    expect(afterDevRun.calls.setPublication).toEqual([false])

    const newRun = createStore({ owner: mixed, runStartedAt: '2026-12-05T10:00:00.000Z' })
    const app = createApp('admin', newRun.store)
    await send(app, 'PUT', '/rift/owner/publication', { enabled: false })
    expect((await send(app, 'PUT', '/rift/owner/publication', { enabled: true })).status).toBe(200)
    expect(newRun.calls.productionKeySince).toEqual([undefined, '2026-12-05T10:00:00.000Z'])
  })

  it('refuses to enable publication when the production run has no start time', async () => {
    const { store, calls } = createStore({ owner: mixed, runStartedAt: null })
    const response = await send(createApp('admin', store), 'PUT', '/rift/owner/publication', {
      enabled: true,
    })
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('RIFT_PRODUCTION_KEY_REQUIRED')
    expect(calls.setPublication).toEqual([])
  })
})

describe('published payloads do not pin a match in time (no re-identification)', () => {
  const paths = [
    '/rift/overview',
    '/rift/games?limit=100',
    '/rift/identity',
    '/rift/champions',
    '/rift/progression',
    '/rift/museum',
    '/rift/lab',
    '/rift/meta',
    '/rift/discoveries',
  ]

  it('coarsen every visitor timestamp to the UTC day and durations to whole minutes', async () => {
    const app = createApp('demo', createStore({ owner: ownerRecords, publication: true }).store)
    const games = await (await get(app, '/rift/games?limit=100')).json()
    expect(games.provenance).toBe('published')
    const detail = await (await get(app, `/rift/games/${games.items[0].matchId}?minute=10`)).json()
    for (const body of [
      detail,
      ...(await Promise.all(paths.map(async path => (await get(app, path)).json()))),
    ]) {
      expect(JSON.stringify(body)).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}/)
    }
    expect(
      games.items.every((game: { durationMin: number }) => Number.isInteger(game.durationMin))
    ).toBe(true)
    expect(detail.replay.durationS % 60).toBe(0)
  })

  it('keep exact times in the owner private view', async () => {
    const games = await (
      await get(
        createApp('admin', createStore({ owner: ownerRecords }).store),
        '/rift/games?limit=100'
      )
    ).json()
    const exact = new Set(ownerRecords.matches.map(match => match.startedAt))
    expect(games.items.every((game: { startedAt: string }) => exact.has(game.startedAt))).toBe(true)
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
