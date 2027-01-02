import { describe, expect, it } from 'bun:test'
import { chessComGameId, chessComGameUrl } from './game-id'

describe('Chess.com game ids', () => {
  it('turns an address into one URL segment and back', () => {
    for (const address of [
      'https://www.chess.com/game/live/1',
      'https://www.chess.com/game/daily/42',
    ]) {
      const id = chessComGameId(address)
      expect(id).not.toBeNull()
      expect(encodeURIComponent(id ?? '')).toBe(id ?? '')
      expect(chessComGameUrl(id ?? '')).toBe(address)
    }
  })

  it('refuses anything else', () => {
    expect(chessComGameId('https://www.chess.com.example.org/game/live/1')).toBeNull()
    expect(chessComGameId('https://www.chess.com/game/live/1?next=x')).toBeNull()
    expect(chessComGameUrl('showcase-072')).toBeNull()
    expect(chessComGameUrl('live-1/../../member')).toBeNull()
  })
})
