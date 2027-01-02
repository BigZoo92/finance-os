import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { ChessAnalysisRecord, ChessGameRecord } from '../contracts/records'
import { buildGameView } from '../game-view'
import type { ChessDataset } from '../public-dto'

/**
 * Server-only loader of the synthetic showcase (`data/showcase`, produced by
 * `crates/chess-core/scripts/build-showcase.sh`). Games are synthetic and labelled;
 * analyses come from the real engine named in each record.
 */

export const SHOWCASE_PLAYER = 'ivoire_lab'

const readJsonLines = <T>(file: string): T[] => {
  const url = new URL(`../../data/showcase/${file}`, import.meta.url)
  const text = gunzipSync(readFileSync(url)).toString('utf8')
  return text
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => JSON.parse(line) as T)
}

export const loadShowcaseRecords = () => {
  const games = readJsonLines<ChessGameRecord | { kind: 'error' }>('games.jsonl.gz').filter(
    (record): record is ChessGameRecord => record.kind === 'game'
  )
  const analyses = readJsonLines<ChessAnalysisRecord>('analysis.jsonl.gz')
  return { games, analyses }
}

let cached: ChessDataset | null = null

/** Builds (once) the showcase dataset. `generatedAt` is the last game date, so it is stable. */
export const loadShowcaseDataset = (): ChessDataset => {
  if (cached) return cached
  const { games, analyses } = loadShowcaseRecords()
  const byIndex = new Map(analyses.map(a => [a.gameIndex, a]))
  const views = games.map(game =>
    buildGameView({ game, analysis: byIndex.get(game.index) ?? null, player: SHOWCASE_PLAYER })
  )
  const last =
    views
      .map(v => v.playedAt ?? '')
      .sort()
      .at(-1) ?? '1970-01-01T00:00:00Z'
  cached = { provenance: 'showcase', player: SHOWCASE_PLAYER, generatedAt: last, views }
  return cached
}
