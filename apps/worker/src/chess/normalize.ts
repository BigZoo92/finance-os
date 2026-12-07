import { createHash } from 'node:crypto'

/**
 * Pure helpers that turn a Chess.com monthly archive payload (as stored by the Go
 * collector in `ingest_raw_document.payload`) into normalized game inputs.
 * Only completed standard games are kept; other rules are counted, never guessed.
 */

export interface ChesscomArchiveGame {
  readonly url: string
  readonly pgn: string
  readonly rules: string
  readonly timeClass: string
  readonly endTime: number | null
  readonly white: string
  readonly black: string
}

const asString = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)

export const extractArchiveGames = (
  payload: unknown
): { readonly games: ChesscomArchiveGame[]; readonly skipped: number } => {
  const list = (payload as { games?: unknown } | null)?.games
  if (!Array.isArray(list)) return { games: [], skipped: 0 }
  const games: ChesscomArchiveGame[] = []
  let skipped = 0
  for (const raw of list) {
    const item = raw as Record<string, unknown>
    const url = asString(item.url)
    const pgn = asString(item.pgn)
    const rules = asString(item.rules) ?? 'chess'
    const white = asString((item.white as Record<string, unknown> | undefined)?.username)
    const black = asString((item.black as Record<string, unknown> | undefined)?.username)
    if (!url || !pgn || !white || !black || rules !== 'chess') {
      skipped += 1
      continue
    }
    games.push({
      url,
      pgn,
      rules,
      timeClass: asString(item.time_class) ?? 'unknown',
      endTime: typeof item.end_time === 'number' ? item.end_time : null,
      white,
      black,
    })
  }
  return { games, skipped }
}

export const pgnSha256 = (pgn: string) => createHash('sha256').update(pgn).digest('hex')

/** Splits `chess-core parse` output into game and error records, in input order. */
export const parseJsonLines = <T>(text: string): T[] =>
  text
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => JSON.parse(line) as T)
