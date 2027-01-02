# chess-core

Rust core of CHESS LAB (BigZoo-OS chess domain): PGN parsing, legal reconstruction,
position keys and features, a UCI engine driver and progressive engine analysis.
JSON output follows `contracts/chess-game.schema.json` and
`contracts/chess-analysis.schema.json`; the shared fixtures in `contracts/fixtures/`
are validated by `tests/contracts.rs` and by `packages/chess/src/contracts.test.ts`.

```sh
export PATH=/opt/homebrew/opt/rustup/bin:$PATH   # keg-only rustup on macOS
cargo run --release -- parse --features --input games.pgn > games.jsonl
cargo run --release -- analyze --engine .engines/stockfish --input games.jsonl > analysis.jsonl
```

## Contracts

- Position key: placement, side to move, castling, en passant square only when an
  en passant capture is legal. Move counters are excluded, so transpositions share a key.
- Scores (contract §7): White's perspective, `{ "cp": n }` or `{ "mate": signed plies }`,
  never both. UCI `mate N` (moves, side to move) becomes `2N-1` plies when the side
  to move mates and `-2N` when it is mated, then the sign is flipped for Black to move.
  WDL permille is swapped for Black to move.
- Non-standard variants (`[Variant "..."]` other than standard) return
  `UNSUPPORTED_VARIANT`; nothing is reconstructed approximately.
- Missing clocks stay `null`.

## Engine analysis

- Fast pass: every non-terminal position, one line, fixed node budget.
- Deep pass: up to `--max-deep` decision points per game where the played move lost
  at least `--critical-drop` expected score (logistic slope 0.00368208 per cp, shared
  with `packages/chess`), several lines (`--deep-multipv`).
- Each search uses only the position key (`<key> 0 1`), clears the hash first, and is
  keyed by `engine name | threads | hash | budget | multipv | position key`.
- The driver times out with `stop` and a 500 ms grace, then kills the process; drop
  sends `quit` and kills after 300 ms. PVs are replayed and truncated at the first
  illegal move (`pvTruncated`).
- Tests use `src/bin/fake-uci.rs`, a scripted engine whose numbers are test values only.

## Stockfish (GPL-3.0)

The engine is an external process, never linked. Local binary: official release
`sf_19` (`stockfish-macos-universal.tar.gz`, sha256
`a1f0e3bcc5a6927a11fe6fc8e54a779754645f3c2bae2cf13420fd1957adaa77`) extracted to the
gitignored `.engines/`. Shipping it in an image requires the GPL-3.0 text and an
offer of the corresponding source (see the third-party notices request).

## Showcase

`scripts/build-showcase.sh` generates the synthetic games of the fictional player
`ivoire_lab` (seeded behaviour model choosing among Stockfish MultiPV moves, synthesized
clocks) and analyses them with the same engine. Output: `packages/chess/data/showcase`.

## Benchmark (Q-03)

Same corpus: `packages/chess/data/showcase/showcase.pgn` (72 games, 5 720 plies),
parse plus legal replay, median of 30 iterations after one warm-up, single thread.
Machine: Apple M5, 10 cores, 24 GB, macOS (Darwin 27.2), no engine
running during the measurement, other background load not controlled. Rust 1.96.1 release (`lto = "thin"`, `codegen-units = 1`);
Bun 1.4.2 with chess.js 1.4.0.

| Tool | Median | Plies per second |
|---|---|---|
| `chess-core bench` | 9.96 ms | 574 000 |
| `chess-core bench --features` (keys + features) | 11.52 ms | 497 000 |
| `bun packages/chess/scripts/bench-chessjs.ts` | 174.1 ms | 32 900 |

chess-core also computes normalized FENs and position keys on every ply; chess.js
only validates and records the moves. Reproduce with the two commands above.
