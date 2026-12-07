/**
 * Q-03 TypeScript baseline: parse and legally replay the same PGN corpus as
 * `chess-core bench` with chess.js (loadPgn validates every move), then report the
 * median of N iterations. Usage: bun scripts/bench-chessjs.ts [file] [iterations]
 */
import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'

const file = process.argv[2] ?? new URL('../data/showcase/showcase.pgn', import.meta.url).pathname
const iterations = Number(process.argv[3] ?? 20)
const text = readFileSync(file, 'utf8')
const games = text.split(/\n\n(?=\[Event )/).filter(chunk => chunk.trim().length > 0)

const run = () => {
  let plies = 0
  for (const pgn of games) {
    const chess = new Chess()
    chess.loadPgn(pgn)
    plies += chess.history().length
  }
  return plies
}

const plies = run()
const samples: number[] = []
for (let i = 0; i < iterations; i += 1) {
  const start = performance.now()
  run()
  samples.push(performance.now() - start)
}
samples.sort((a, b) => a - b)
const median = samples[Math.floor(samples.length / 2)] ?? 0
console.log(
  JSON.stringify({
    tool: `chess.js (${typeof Bun === 'undefined' ? 'node' : `bun ${Bun.version}`})`,
    games: games.length,
    plies,
    iterations,
    medianMs: median,
    minMs: samples[0],
    pliesPerSecond: plies / (median / 1000),
  })
)
