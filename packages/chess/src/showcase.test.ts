import { describe, expect, it } from 'bun:test'
import { answerAll } from './coach'
import { chessGameDetailSchema, chessOverviewSchema } from './contracts/dto'
import { computeDna } from './dna'
import {
  discoveriesDto,
  endgamesDto,
  galleryDto,
  gameDetailDto,
  identityDto,
  journeyDto,
  mindLabDto,
  openingsDto,
  overviewDto,
  spaceDto,
  trainingDto,
} from './public-dto'
import { loadShowcaseDataset } from './showcase/load'

const dataset = loadShowcaseDataset()
const FORBIDDEN_KEYS = [
  'journal',
  'note',
  'notes',
  'settings',
  'coach',
  'username',
  'token',
  'email',
  'privateNote',
]

const keysOf = (value: unknown, found = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) for (const item of value) keysOf(item, found)
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key)
      keysOf(inner, found)
    }
  }
  return found
}

describe('showcase dataset', () => {
  it('is labelled synthetic and fully engine-analysed', () => {
    expect(dataset.provenance).toBe('showcase')
    expect(dataset.views.length).toBeGreaterThanOrEqual(60)
    expect(dataset.views.every(v => v.source === 'showcase')).toBe(true)
    expect(dataset.views.every(v => v.analysis.engine === 'Stockfish 19')).toBe(true)
    expect(dataset.views.every(v => v.analysis.coverage > 0.99)).toBe(true)
  })

  it('produces DNA dimensions with formula, n and limits', () => {
    const dims = computeDna(dataset.views)
    expect(dims).toHaveLength(9)
    for (const d of dims) {
      expect(d.formula.length).toBeGreaterThan(10)
      expect(d.limits.length).toBeGreaterThan(10)
      if (d.value !== null) expect(d.value).toBeGreaterThanOrEqual(0)
    }
    expect(dims.find(d => d.id === 'precision')?.value).not.toBeNull()
  })

  it('validates the overview and a game detail against the Zod contracts', () => {
    const overview = overviewDto(dataset)
    expect(chessOverviewSchema.safeParse(overview).success).toBe(true)
    expect(overview.summary.games).toBe(dataset.views.length)
    const first = dataset.views[0]
    const detail = first ? gameDetailDto(dataset, first.id) : null
    expect(chessGameDetailSchema.safeParse(detail).success).toBe(true)
    expect(gameDetailDto(dataset, 'missing')).toBeNull()
  })

  it('applies cross-filters', () => {
    const blitz = overviewDto(dataset, { timeClass: 'blitz' })
    expect(blitz.summary.games).toBeLessThan(dataset.views.length)
    expect(blitz.recent.every(g => g.timeClass === 'blitz')).toBe(true)
  })

  it('never exposes private keys in public payloads', () => {
    const first = dataset.views[0]?.id ?? ''
    const payloads = [
      overviewDto(dataset),
      gameDetailDto(dataset, first),
      identityDto(dataset),
      mindLabDto(dataset),
      openingsDto(dataset),
      spaceDto(dataset, { orientation: 'player' }),
      endgamesDto(dataset),
      discoveriesDto(dataset),
      trainingDto(dataset),
      journeyDto(dataset),
      galleryDto(dataset),
    ]
    for (const payload of payloads) {
      const keys = keysOf(payload)
      for (const forbidden of FORBIDDEN_KEYS) expect(keys.has(forbidden)).toBe(false)
      expect((payload as { provenance: string }).provenance).toBe('showcase')
    }
  })

  it('answers every coach question with evidence and limits, without a model', () => {
    for (const answer of answerAll(dataset.views)) {
      expect(answer.source).toBe('computed')
      expect(answer.answer.length).toBeGreaterThan(5)
      expect(answer.answer).not.toMatch(/[;·—]/)
    }
  })

  it('finds transpositions in the opening universe', () => {
    const universe = openingsDto(dataset)
    expect(universe.nodes.some(n => n.isTransposition)).toBe(true)
  })

  it('builds practice exercises only from completed-game positions', () => {
    const { exercises } = trainingDto(dataset)
    const fens = new Set(dataset.views.flatMap(v => v.moves.map(m => m.fenBefore)))
    expect(exercises.length).toBeGreaterThan(10)
    expect(exercises.every(e => fens.has(e.fen))).toBe(true)
  })
})
