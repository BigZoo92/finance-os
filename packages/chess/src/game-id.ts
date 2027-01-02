/**
 * Chess.com names a game by its address. The app uses a short id that fits in one URL segment:
 * `live-1910776` for `https://www.chess.com/game/live/1910776`.
 */

const ADDRESS = /^https:\/\/www\.chess\.com\/game\/(live|daily)\/(\w+)$/
const GAME_ID = /^(live|daily)-(\w+)$/

/** Null when the address is not one of a Chess.com game. */
export const chessComGameId = (address: string): string | null => {
  const [, kind, id] = ADDRESS.exec(address) ?? []
  return kind && id ? `${kind}-${id}` : null
}

/** Address that opens the game, null for a game that is not on Chess.com (showcase). */
export const chessComGameUrl = (gameId: string): string | null => {
  const [, kind, id] = GAME_ID.exec(gameId) ?? []
  return kind && id ? `https://www.chess.com/game/${kind}/${id}` : null
}
