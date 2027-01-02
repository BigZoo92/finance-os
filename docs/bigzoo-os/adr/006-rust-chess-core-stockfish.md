# ADR 006: Rust chess-core with cozy-chess, Stockfish as a subprocess

Date: 2026-12-07. Status: accepted.

## Context

CHESS LAB replays every game legally, computes position keys and features, and runs engine analysis on
completed games. Stockfish is GPL-3.0; the repository is not.

## Decision

`crates/chess-core` (Rust) parses PGN, replays moves with `cozy-chess` (MIT, pinned `=0.3.4`), writes
JSON Lines that follow `contracts/chess-game.schema.json` and `contracts/chess-analysis.schema.json`, and
drives Stockfish over UCI as a separate process. The worker spawns `chess-core` (`CHESS_CORE_BIN`) with
the engine path (`CHESS_ENGINE_PATH`); without both, the chess scheduler stays disabled. Budget per tick:
one engine thread, 16 MB hash, 60 s of analysis, 5 min job timeout.

## Alternatives

- chess.js in TypeScript: 17× slower on the same corpus (evidence below).
- Linking Stockfish as a library: the linked work becomes GPL-3.0.
- Stockfish in the visitor's browser: breaks "no engine run from a visitor" (contract §9).

## Consequences

- An image that ships Stockfish must include the GPL-3.0 text (`Copying.txt`) and a link to the source
  at tag `sf_19` ([third-party notices](../../third-party-notices.md)).
- The worker image ships `chess-core` and Stockfish 19 (`infra/docker/Dockerfile`, `infra/docker/chess/`), with `Copying.txt` and `SOURCE.txt` next to the engine. The scheduler stays off unless `CHESS_ANALYSIS_ENABLED=true`.
- Required CI job `chess-core`: fmt, clippy `-D warnings`, tests, release build.

## Evidence

[chess-core README](../../../crates/chess-core/README.md) benchmark (72 games, 5 720 plies, median of 30,
Apple M5): chess-core 9.96 ms (574 000 plies/s), with features 11.52 ms, chess.js 1.4.0 on Bun 1.4.2
174.1 ms (32 900 plies/s). Shared fixtures are validated by `tests/contracts.rs` and
`packages/chess/src/contracts.test.ts`. Stockfish 19 is the current release and its repository states
GPL-3.0 (https://stockfishchess.org/download/, https://github.com/official-stockfish/Stockfish, read
2026-12-07).
