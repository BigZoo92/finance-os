import { describe, expect, it } from 'bun:test'
import type { CardState, ChessDataset } from '@finance-os/chess'
import { loadShowcaseDataset } from '@finance-os/chess/showcase'
import { chessStorySchema } from '@finance-os/chess/story-contract'
import { Elysia } from 'elysia'
import { type ChessRouteDeps, createChessRoutes } from './router'
import type { ChessJournalEntryView, ChessOwnerStore, ChessSettingsView } from './store'

const showcase = loadShowcaseDataset()

const createMemoryStore = (options: { published?: ChessDataset | null } = {}) => {
  let settings: ChessSettingsView = {
    chesscomUsername: null,
    syncEnabled: false,
    publicationEnabled: false,
    timezone: 'UTC',
    updatedAt: null,
  }
  const journal: ChessJournalEntryView[] = []
  const cards = new Map<string, CardState>()
  const calls: string[] = []
  const store: ChessOwnerStore = {
    getSettings: async () => settings,
    saveSettings: async input => {
      calls.push('saveSettings')
      settings = {
        ...settings,
        chesscomUsername: input.chesscomUsername,
        syncEnabled: input.syncEnabled,
        timezone: input.timezone,
      }
      return settings
    },
    setPublication: async enabled => {
      settings = { ...settings, publicationEnabled: enabled }
      return settings
    },
    publishedVersion: async () => (settings.publicationEnabled && options.published ? 'v1' : null),
    loadPublishedDataset: async () =>
      settings.publicationEnabled ? (options.published ?? null) : null,
    loadOwnerDataset: async () => options.published ?? null,
    listJournal: async () => journal,
    addJournal: async input => {
      const entry = {
        id: String(journal.length + 1),
        entryDate: input.entryDate,
        gameId: input.gameId,
        note: input.note,
        tags: input.tags,
        createdAt: '2026-12-07T10:00:00.000Z',
      }
      journal.push(entry)
      return entry
    },
    deleteJournal: async id => {
      const index = journal.findIndex(entry => entry.id === id)
      if (index === -1) return false
      journal.splice(index, 1)
      return true
    },
    listTrainingCards: async () => [...cards.values()],
    saveTrainingCard: async card => {
      cards.set(card.exerciseId, card)
    },
    requestAnalysis: async gameId => {
      calls.push(`requestAnalysis:${gameId}`)
      return gameId === 'known' ? { status: 'queued', jobId: '1' } : { status: 'game_not_found' }
    },
  }
  return { store, calls }
}

const createApp = (
  mode: 'admin' | 'demo',
  store?: ChessOwnerStore | null,
  log?: ChessRouteDeps['log']
) =>
  new Elysia()
    .derive(() => ({
      auth: { mode } as const,
      requestMeta: { requestId: 'req-chess-test', startedAtMs: 0 },
    }))
    .use(
      createChessRoutes({
        loadShowcase: () => showcase,
        store: store ?? null,
        today: () => '2026-12-07',
        ...(log ? { log } : {}),
      })
    )

// biome-ignore lint: test payloads are read loosely
const readJson = async (response: Response | Promise<Response>): Promise<any> =>
  (await response).json()

const get = (app: ReturnType<typeof createApp>, path: string) =>
  app.handle(new Request(`http://chess.local${path}`))
const send = (app: ReturnType<typeof createApp>, method: string, path: string, body: unknown) =>
  app.handle(
    new Request(`http://chess.local${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  )

describe('chess public routes', () => {
  for (const mode of ['demo', 'admin'] as const) {
    it(`serves the labelled showcase in ${mode} mode without owner data`, async () => {
      const response = await get(createApp(mode), '/chess/overview')
      const payload = await readJson(response)
      expect(response.status).toBe(200)
      expect(payload.provenance).toBe('showcase')
      expect(payload.summary.games).toBe(showcase.views.length)
      expect(response.headers.get('cache-control')).toBe('public, max-age=60')
    })
  }

  it('serves the story of the showcase to a visitor with the public cache header', async () => {
    const response = await get(createApp('demo'), '/chess/story')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=60')
    expect(chessStorySchema.parse(await response.json()).provenance).toBe('showcase')
  })

  it('applies validated cross-filters and rejects invalid ones', async () => {
    const app = createApp('demo')
    const blitz = await readJson(get(app, '/chess/games?timeClass=blitz&limit=5'))
    expect(blitz.items.every((g: { timeClass: string }) => g.timeClass === 'blitz')).toBe(true)
    expect(blitz.items.length).toBeLessThanOrEqual(5)
    expect((await get(app, '/chess/overview?timeClass=hyper')).status).toBe(400)
  })

  it('returns a game detail, a poster and a 404', async () => {
    const app = createApp('demo')
    const id = showcase.views[0]?.id ?? ''
    const detail = await readJson(get(app, `/chess/games/${id}`))
    expect(detail.moves.length).toBeGreaterThan(0)
    const poster = await get(app, `/chess/games/${id}/poster.svg`)
    expect(poster.headers.get('content-type')).toContain('image/svg+xml')
    expect(await poster.text()).toStartWith('<svg')
    expect((await get(app, '/chess/games/nope')).status).toBe(404)
  })

  it('serves every section with provenance', async () => {
    const app = createApp('demo')
    for (const path of [
      'identity',
      'mind',
      'openings',
      'space?piece=n',
      'endgames',
      'discoveries',
      'training',
      'journey',
      'gallery',
    ]) {
      const payload = await readJson(get(app, `/chess/${path}`))
      expect(payload.provenance).toBe('showcase')
    }
  })

  it('serves published owner data when publication is enabled', async () => {
    const published: ChessDataset = { ...showcase, provenance: 'published', player: 'owner' }
    const { store } = createMemoryStore({ published })
    const app = createApp('demo', store)
    expect((await readJson(get(app, '/chess/overview'))).provenance).toBe('showcase')
    await store.setPublication(true)
    // The memo is per process: a direct store write shows on a fresh process (or after the
    // TTL); the publication PUT invalidates it immediately (see the memo tests below).
    expect((await readJson(get(createApp('demo', store), '/chess/overview'))).provenance).toBe(
      'published'
    )
    expect((await readJson(get(app, '/chess/overview'))).provenance).toBe('showcase')
  })

  it('falls back to the showcase when published data fails', async () => {
    const { store } = createMemoryStore()
    const failing: ChessOwnerStore = {
      ...store,
      loadPublishedDataset: async () => Promise.reject(new Error('db down')),
    }
    const payload = await readJson(get(createApp('demo', failing), '/chess/overview'))
    expect(payload.provenance).toBe('showcase')
  })

  it('logs only the error class and request id when published data fails', async () => {
    const { store } = createMemoryStore()
    const failing: ChessOwnerStore = {
      ...store,
      publishedVersion: async () => 'v1',
      loadPublishedDataset: async () =>
        Promise.reject(new Error('Failed query: select secret from chess_owner_settings')),
    }
    const logs: Record<string, unknown>[] = []
    const app = createApp('demo', failing, entry => logs.push(entry as Record<string, unknown>))
    await get(app, '/chess/overview')
    expect(logs).toHaveLength(1)
    expect(Object.keys(logs[0] ?? {}).sort()).toEqual(['errName', 'level', 'msg', 'requestId'])
    expect(logs[0]?.errName).toBe('Error')
    expect(logs[0]?.requestId).toBe('req-chess-test')
    expect(JSON.stringify(logs)).not.toContain('Failed query')
  })
})

describe('chess owner routes', () => {
  it('rejects every owner route outside the admin session', async () => {
    const { store, calls } = createMemoryStore()
    const app = createApp('demo', store)
    const attempts = [
      get(app, '/chess/owner/settings'),
      get(app, '/chess/owner/journal'),
      get(app, '/chess/owner/coach'),
      send(app, 'PUT', '/chess/owner/settings', {
        chesscomUsername: 'someone',
        syncEnabled: true,
        timezone: 'UTC',
      }),
      send(app, 'POST', '/chess/owner/analysis-requests', { gameId: 'known', depth: 'fast' }),
    ]
    for (const response of await Promise.all(attempts)) {
      expect(response.status).toBe(403)
      expect((await readJson(response)).code).toBe('DEMO_MODE_FORBIDDEN')
      expect(response.headers.get('cache-control')).toBe('private, no-store')
    }
    expect(calls).toEqual([])
  })

  it('answers 503 for the owner when storage is not wired', async () => {
    const response = await get(createApp('admin', null), '/chess/owner/settings')
    expect(response.status).toBe(503)
    expect((await readJson(response)).code).toBe('CHESS_STORAGE_NOT_CONFIGURED')
  })

  it('answers a retryable 503 without leaking the error when storage fails (database down)', async () => {
    class PostgresError extends Error {
      override name = 'PostgresError'
    }
    const down = () =>
      Promise.reject(new PostgresError('Failed query: select secret from chess_owner_settings'))
    const { store } = createMemoryStore()
    const failing = Object.fromEntries(
      Object.keys(store).map(key => [key, down])
    ) as unknown as ChessOwnerStore
    const logs: Record<string, unknown>[] = []
    const app = createApp('admin', failing, entry => logs.push(entry as Record<string, unknown>))
    const attempts = [
      get(app, '/chess/owner/settings'),
      get(app, '/chess/owner/journal'),
      get(app, '/chess/owner/training'),
      get(app, '/chess/owner/coach'),
      send(app, 'PUT', '/chess/owner/settings', {
        chesscomUsername: 'someone',
        syncEnabled: true,
        timezone: 'UTC',
      }),
      send(app, 'PUT', '/chess/owner/publication', { enabled: true }),
      send(app, 'POST', '/chess/owner/journal', {
        entryDate: '2026-12-07',
        gameId: null,
        note: 'n',
        tags: [],
      }),
      app.handle(new Request('http://chess.local/chess/owner/journal/1', { method: 'DELETE' })),
      send(app, 'POST', '/chess/owner/training/review', { exerciseId: 'ex-1', grade: 4 }),
      send(app, 'POST', '/chess/owner/analysis-requests', { gameId: 'known', depth: 'fast' }),
    ]
    for (const response of await Promise.all(attempts)) {
      const text = await response.text()
      expect(response.status).toBe(503)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(JSON.parse(text)).toEqual({
        ok: false,
        code: 'CHESS_STORAGE_UNAVAILABLE',
        message: 'Chess storage is temporarily unavailable',
        retryable: true,
        requestId: 'req-chess-test',
      })
      expect(text).not.toContain('Failed query')
    }
    expect(logs.length).toBeGreaterThan(0)
    for (const entry of logs) {
      expect(Object.keys(entry).sort()).toEqual([
        'errName',
        'level',
        'msg',
        'operation',
        'requestId',
      ])
      expect(entry.errName).toBe('PostgresError')
      expect(entry.requestId).toBe('req-chess-test')
    }
  })

  it('lets the owner manage settings, journal, training and analysis requests', async () => {
    const { store, calls } = createMemoryStore()
    const app = createApp('admin', store)
    const settings = await send(app, 'PUT', '/chess/owner/settings', {
      chesscomUsername: 'Owner_Name',
      syncEnabled: true,
      timezone: 'Europe/Paris',
    })
    expect(settings.status).toBe(200)
    expect(calls).toContain('saveSettings')

    const created = await send(app, 'POST', '/chess/owner/journal', {
      entryDate: '2026-12-01',
      gameId: null,
      note: 'Fatigué ce soir',
      tags: ['fatigue'],
    })
    expect(created.status).toBe(201)
    const journal = await readJson(get(app, '/chess/owner/journal'))
    expect(journal.items).toHaveLength(1)

    const training = await readJson(get(app, '/chess/owner/training'))
    const exerciseId = training.due[0]?.id as string
    const reviewed = await readJson(
      send(app, 'POST', '/chess/owner/training/review', { exerciseId, grade: 5 })
    )
    expect(reviewed.intervalDays).toBe(1)

    const queued = await send(app, 'POST', '/chess/owner/analysis-requests', {
      gameId: 'known',
      depth: 'deep',
    })
    expect(queued.status).toBe(202)
    expect(
      (
        await send(app, 'POST', '/chess/owner/analysis-requests', {
          gameId: 'other',
          depth: 'fast',
        })
      ).status
    ).toBe(404)

    const coach = await readJson(get(app, '/chess/owner/coach'))
    expect(coach.llm).toBe('disabled')
    expect(coach.answers.length).toBeGreaterThan(5)

    // The journal never leaks into public payloads.
    const overview = await (await get(app, '/chess/overview')).text()
    expect(overview).not.toContain('Fatigué ce soir')
  })
})

describe('published dataset memo (anonymous load)', () => {
  const published: ChessDataset = { ...showcase, provenance: 'published', player: 'owner' }

  const createCountingApp = () => {
    const { store } = createMemoryStore({ published })
    let version = 'v1'
    const counts = { version: 0, dataset: 0 }
    const counting: ChessOwnerStore = {
      ...store,
      publishedVersion: async () => {
        counts.version += 1
        return (await store.getSettings()).publicationEnabled ? version : null
      },
      loadPublishedDataset: async () => {
        counts.dataset += 1
        await new Promise(resolve => setTimeout(resolve, 5))
        return store.loadPublishedDataset()
      },
    }
    let clock = 0
    let mode: 'admin' | 'demo' = 'demo'
    const app = new Elysia()
      .derive(() => ({
        auth: { mode },
        requestMeta: { requestId: 'req-chess-memo', startedAtMs: 0 },
      }))
      .use(
        createChessRoutes({
          loadShowcase: () => showcase,
          store: counting,
          today: () => '2026-12-07',
          now: () => clock,
        })
      )
    return {
      app,
      store,
      counts,
      advance: (ms: number) => {
        clock += ms
      },
      bump: () => {
        version = `${version}+`
      },
      as: (next: 'admin' | 'demo') => {
        mode = next
      },
    }
  }

  it('rebuilds the published dataset once for concurrent visitors (single flight) and serves the memo within the TTL', async () => {
    const harness = createCountingApp()
    await harness.store.setPublication(true)
    const bodies = await Promise.all(
      Array.from({ length: 10 }, () =>
        readJson(harness.app.handle(new Request('http://chess.local/chess/overview')))
      )
    )
    expect(bodies.every(body => body.provenance === 'published')).toBe(true)
    expect(harness.counts).toEqual({ version: 1, dataset: 1 })
    for (const path of ['games', 'identity', 'openings', 'gallery'])
      await harness.app.handle(new Request(`http://chess.local/chess/${path}`))
    expect(harness.counts).toEqual({ version: 1, dataset: 1 })
  })

  it('after the TTL re-checks the cheap version and reloads only when it changed', async () => {
    const harness = createCountingApp()
    const overview = () => harness.app.handle(new Request('http://chess.local/chess/overview'))
    await harness.store.setPublication(true)
    await overview()
    harness.advance(60_000)
    await overview()
    expect(harness.counts).toEqual({ version: 2, dataset: 1 })
    harness.bump()
    harness.advance(60_000)
    await overview()
    expect(harness.counts).toEqual({ version: 3, dataset: 2 })
  })

  it('the publication PUT invalidates the memo immediately', async () => {
    const harness = createCountingApp()
    const overview = () =>
      readJson(harness.app.handle(new Request('http://chess.local/chess/overview')))
    await harness.store.setPublication(true)
    expect((await overview()).provenance).toBe('published')
    harness.as('admin')
    const put = await harness.app.handle(
      new Request('http://chess.local/chess/owner/publication', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      })
    )
    expect(put.status).toBe(200)
    harness.as('demo')
    expect((await overview()).provenance).toBe('showcase')
  })
})

describe('chess main pages for the owner', () => {
  const ownerDataset: ChessDataset = { ...showcase, provenance: 'private', player: 'owner' }
  const withOwner = (loadOwnerDataset: ChessOwnerStore['loadOwnerDataset']): ChessOwnerStore => ({
    ...createMemoryStore().store,
    loadOwnerDataset,
  })

  it('serves the admin their own games, private and uncached', async () => {
    const app = createApp(
      'admin',
      withOwner(async () => ownerDataset)
    )
    for (const path of ['overview', 'games', 'identity', 'gallery']) {
      const response = await get(app, `/chess/${path}`)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(response.headers.get('vary')).toBe('cookie')
      expect((await readJson(response)).provenance).toBe('private')
    }
  })

  it('serves the admin the story of their own games, private and uncached', async () => {
    const app = createApp(
      'admin',
      withOwner(async () => ownerDataset)
    )
    const response = await get(app, '/chess/story')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(chessStorySchema.parse(await response.json()).provenance).toBe('private')
  })

  it('serves the showcase story when the owner store fails', async () => {
    const failing = withOwner(async () => Promise.reject(new Error('db down')))
    const app = createApp('admin', failing, () => {})
    const response = await get(app, '/chess/story')
    expect(response.status).toBe(200)
    expect((await readJson(response)).provenance).toBe('showcase')
  })

  it('serves the showcase to an admin without any game', async () => {
    for (const empty of [null, { ...ownerDataset, views: [] }]) {
      const app = createApp(
        'admin',
        withOwner(async () => empty)
      )
      expect((await readJson(get(app, '/chess/overview'))).provenance).toBe('showcase')
    }
  })

  it('fails soft to the showcase and logs the class and request id only', async () => {
    const logs: Record<string, unknown>[] = []
    const failing = withOwner(async () => Promise.reject(new Error('select secret from x')))
    const app = createApp('admin', failing, entry => logs.push(entry as Record<string, unknown>))
    const response = await get(app, '/chess/overview')
    expect(response.status).toBe(200)
    expect((await readJson(response)).provenance).toBe('showcase')
    expect(logs).toHaveLength(1)
    expect(Object.keys(logs[0] ?? {}).sort()).toEqual(['errName', 'level', 'msg', 'requestId'])
    expect(JSON.stringify(logs)).not.toContain('secret')
  })

  it('never serves owner data to a visitor', async () => {
    const app = createApp(
      'demo',
      withOwner(async () => ownerDataset)
    )
    const response = await get(app, '/chess/overview')
    expect((await readJson(response)).provenance).toBe('showcase')
    expect(response.headers.get('cache-control')).toBe('public, max-age=60')
  })
})

describe('fair play (contract §9)', () => {
  it('has no endpoint that accepts an arbitrary position', async () => {
    const { store, calls } = createMemoryStore()
    const app = createApp('admin', store)
    for (const path of ['/chess/analyze', '/chess/engine', '/chess/positions/analyze']) {
      expect(
        (
          await send(app, 'POST', path, {
            fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          })
        ).status
      ).toBe(404)
    }
    const withFen = await send(app, 'POST', '/chess/owner/analysis-requests', {
      gameId: 'known',
      depth: 'fast',
      fen: '8/8/8/8/8/8/8/8 w - - 0 1',
    })
    expect(withFen.status).toBe(400)
    expect(calls).toEqual([])
  })
})
