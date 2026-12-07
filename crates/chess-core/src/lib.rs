//! CHESS LAB core (BigZoo-OS).
//!
//! - [`pgn`]: PGN tokenizer and parser (tags, SAN, comments with `[%clk]`, NAGs,
//!   variations skipped, multi-game files, malformed input errors).
//! - [`game`]: legal reconstruction (castling, en passant, promotion, mate,
//!   stalemate, repetition, 50-move rule, insufficient material) and explicit
//!   rejection of non-standard variants.
//! - [`position`]: transposition-aware position keys and static features.
//! - [`uci`]: UCI engine driver with timeouts and kill on drop.
//! - [`analysis`]: progressive analysis budgets and exact cache keys.
//! - [`showcase`]: synthetic showcase games for the fictional player.
//!
//! JSON produced here follows `contracts/chess-game.schema.json` and
//! `contracts/chess-analysis.schema.json`.

#![forbid(unsafe_code)]

pub mod analysis;
pub mod error;
pub mod game;
pub mod pgn;
pub mod position;
pub mod showcase;
pub mod uci;

use error::GameError;
use game::{BuildOptions, Game};

/// Parses and reconstructs every game of a PGN file, in file order.
pub fn parse_games(input: &str, options: BuildOptions) -> Vec<Result<Game, GameError>> {
    pgn::parse_pgn(input)
        .into_iter()
        .enumerate()
        .map(|(index, raw)| raw.and_then(|raw| game::build_game(&raw, index, options)))
        .collect()
}
