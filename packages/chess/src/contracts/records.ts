/**
 * TypeScript mirror of the cross-language contracts produced by `crates/chess-core`:
 * `contracts/chess-game.schema.json` and `contracts/chess-analysis.schema.json`.
 * The fixtures are validated against the JSON Schemas in `contracts.test.ts`.
 */

export type Side = 'white' | 'black'
export type PieceChar = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'

/** Contract §7: White's perspective, centipawns or signed plies to mate, never both. */
export type EngineScore = { readonly cp: number } | { readonly mate: number }

export interface SideFeatures {
  readonly material: number
  readonly mobility: number | null
  readonly kingShield: number
  readonly kingAttackers: number
  readonly kingOpenFiles: number
  readonly passedPawns: number
  readonly isolatedPawns: number
  readonly doubledPawns: number
}

export interface PositionFeatures {
  readonly phase: number
  readonly inCheck: boolean
  readonly white: SideFeatures
  readonly black: SideFeatures
}

export interface PlyRecord {
  readonly ply: number
  readonly color: Side
  readonly san: string
  readonly uci: string
  readonly piece: PieceChar
  readonly capture: PieceChar | null
  readonly check: boolean
  readonly mate: boolean
  readonly castle: 'short' | 'long' | null
  readonly promotion: 'n' | 'b' | 'r' | 'q' | null
  readonly enPassant: boolean
  readonly fen: string
  readonly positionKey: string
  readonly clockMs: number | null
  readonly nags: readonly number[]
  readonly comment: string | null
  readonly features?: PositionFeatures
}

export type Termination =
  | 'checkmate'
  | 'stalemate'
  | 'threefold_repetition'
  | 'fivefold_repetition'
  | 'fifty_move_rule'
  | 'insufficient_material'
  | 'declared'
  | 'unterminated'

export interface TimeControlRecord {
  readonly baseSeconds: number | null
  readonly incrementSeconds: number | null
  readonly secondsPerMove: number | null
  readonly raw: string
}

export interface ChessGameRecord {
  readonly schemaVersion: 1
  readonly kind: 'game'
  readonly index: number
  readonly tags: Readonly<Record<string, string>>
  readonly variant: 'standard'
  readonly initialFen: string
  readonly initialPositionKey: string
  readonly result: '1-0' | '0-1' | '1/2-1/2' | '*'
  readonly termination: Termination
  readonly repetitionPlies: readonly number[]
  readonly timeControl: TimeControlRecord | null
  readonly warnings: readonly string[]
  readonly plies: readonly PlyRecord[]
  readonly initialFeatures?: PositionFeatures
}

export interface ChessGameErrorRecord {
  readonly schemaVersion: 1
  readonly kind: 'error'
  readonly index: number
  readonly code:
    | 'MALFORMED_PGN'
    | 'UNSUPPORTED_VARIANT'
    | 'INVALID_FEN'
    | 'ILLEGAL_MOVE'
    | 'EMPTY_GAME'
  readonly message: string
  readonly retryable: false
  readonly ply: number | null
}

export interface EngineLine {
  readonly rank: number
  readonly depth: number
  readonly score: EngineScore
  readonly wdl: { readonly win: number; readonly draw: number; readonly loss: number } | null
  readonly pv: readonly string[]
  readonly pvSan: readonly string[]
  readonly pvTruncated: boolean
}

export interface PositionAnalysisRecord {
  readonly ply: number
  readonly positionKey: string
  readonly pass: 'fast' | 'deep'
  readonly budget: { readonly kind: 'nodes' | 'depth' | 'movetime'; readonly value: number }
  readonly multipv: number
  readonly terminal: 'checkmate' | 'stalemate' | null
  readonly nodes: number | null
  readonly seldepth: number | null
  readonly lines: readonly EngineLine[]
  readonly cacheKey: string
  readonly cached: boolean
}

export interface ChessAnalysisRecord {
  readonly schemaVersion: 1
  readonly kind: 'analysis'
  readonly gameIndex: number
  readonly sourceId: string | null
  readonly engine: { readonly name: string; readonly threads: number; readonly hashMb: number }
  readonly positions: readonly PositionAnalysisRecord[]
  readonly errors: readonly {
    readonly ply: number
    readonly code: string
    readonly message: string
    readonly retryable: boolean
  }[]
}
