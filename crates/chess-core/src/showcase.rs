//! Synthetic showcase games for the fictional player `ivoire_lab`.
//!
//! Moves come from a real engine (MultiPV, fixed node budget, one thread, hash
//! cleared per search) and a seeded behaviour model picks among them: a
//! "human" error rate that rises with fatigue, late hours, a loss earlier in the
//! session and time pressure, and falls slowly over the months. Clocks are
//! synthesized from a seeded time-management model. Every game carries
//! `[Provenance "synthetic-showcase"]`. The games are labelled synthetic in the
//! product and never presented as real games.

use std::fmt::Write as _;
use std::time::Duration;

use cozy_chess::{Board, Color, GameStatus, Move, util};

use crate::error::EngineError;
use crate::position;
use crate::uci::{Budget, Engine, Score};

pub const PLAYER: &str = "ivoire_lab";

const OPPONENTS: [&str; 12] = [
    "basalt_rook",
    "mistral_pawn",
    "cobalt_knight",
    "onyx_gambit",
    "sable_bishop",
    "quartz_tempo",
    "argent_file",
    "nocturne_fork",
    "graphite_king",
    "opal_endgame",
    "ferro_castle",
    "lumen_zugzwang",
];

/// Opening seeds in UCI, including move-order transpositions.
const OPENINGS: [&[&str]; 12] = [
    &["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"],
    &["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6"],
    &["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4", "f3d4"],
    &["e2e4", "c7c6", "d2d4", "d7d5"],
    &["e2e4", "e7e6", "d2d4", "d7d5"],
    &["d2d4", "d7d5", "c2c4", "e7e6", "b1c3", "g8f6"],
    // Same Queen's Gambit Declined position by another move order.
    &["g1f3", "d7d5", "d2d4", "g8f6", "c2c4", "e7e6", "b1c3"],
    &["d2d4", "d7d5", "c1f4", "g8f6", "e2e3"],
    &["d2d4", "g8f6", "c2c4", "g7g6", "b1c3", "f8g7"],
    &["c2c4", "e7e5", "b1c3"],
    &["e2e4", "d7d5", "e4d5", "d8d5"],
    &["d2d4", "g8f6", "c2c4", "e7e6", "g1f3", "d7d5", "b1c3"],
];

/// SplitMix64: tiny, seedable, reproducible.
#[derive(Debug, Clone)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed)
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Uniform in [0, 1).
    pub fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    pub fn below(&mut self, bound: usize) -> usize {
        if bound == 0 {
            return 0;
        }
        (self.next_u64() % bound as u64) as usize
    }
}

#[derive(Debug, Clone, Copy)]
struct TimeControlSpec {
    base: u32,
    increment: u32,
}

#[derive(Debug, Clone)]
pub struct ShowcaseConfig {
    pub games: usize,
    pub seed: u64,
    pub nodes: u64,
    pub timeout: Duration,
}

struct GameContext {
    player_white: bool,
    tc: TimeControlSpec,
    /// Base error probability for the showcase player this game.
    player_error: f64,
    opponent_error: f64,
    opening: &'static [&'static str],
}

fn score_for_side(score: Score, white: bool) -> i32 {
    let cp = match score {
        Score::Cp(cp) => cp,
        Score::Mate(plies) if plies > 0 => 10_000 - plies,
        Score::Mate(plies) => -10_000 - plies,
    };
    if white { cp } else { -cp }
}

fn format_clock(ms: u64) -> String {
    let tenths = ms / 100;
    let hours = tenths / 36_000;
    let minutes = (tenths / 600) % 60;
    let seconds = (tenths / 10) % 60;
    let fraction = tenths % 10;
    format!("{hours}:{minutes:02}:{seconds:02}.{fraction}")
}

struct Played {
    sans: Vec<String>,
    clocks: Vec<u64>,
    result: &'static str,
    termination: String,
}

fn play_game(
    engine: &mut Engine,
    rng: &mut Rng,
    ctx: &GameContext,
    config: &ShowcaseConfig,
) -> Result<Played, EngineError> {
    let mut board = Board::default();
    let mut sans = Vec::new();
    let mut clocks = Vec::new();
    let base_ms = u64::from(ctx.tc.base) * 1000;
    let inc_ms = u64::from(ctx.tc.increment) * 1000;
    let mut clock = [base_ms, base_ms];
    let mut seen = std::collections::HashMap::<String, u32>::new();
    let mut losing_streak = [0u32; 2];

    loop {
        let side = board.side_to_move();
        let side_index = usize::from(side == Color::Black);
        let player_turn = (side == Color::White) == ctx.player_white;
        let ply = sans.len();

        let fen = format!("{} 0 1", position::position_key(&board));
        let search = engine.search(&fen, Budget::Nodes(config.nodes), 4, config.timeout)?;
        let Some(best) = search.lines.first() else {
            break;
        };
        let best_cp = score_for_side(best.score, side == Color::White);
        let close = search
            .lines
            .iter()
            .filter(|line| best_cp - score_for_side(line.score, side == Color::White) <= 50)
            .count();

        // Time spent: more in complex middlegames, overthinking in the opening for the
        // showcase player, hurried when low on time.
        let remaining = clock[side_index];
        let budget_ms = (remaining / 30).max(300) + inc_ms * 3 / 4;
        let complexity = 0.6 + 0.35 * close as f64;
        let style = if player_turn && (8..24).contains(&ply) {
            1.5
        } else {
            1.0
        };
        let mut spent = (budget_ms as f64 * complexity * style * (0.4 + 1.2 * rng.unit())) as u64;
        if ply < 2 {
            spent = 300 + rng.below(1500) as u64;
        }
        let low_time = remaining < base_ms / 10;
        if low_time {
            // The showcase player manages a low clock less safely than the opponents.
            spent = if player_turn {
                spent.min(remaining / 3 + 300)
            } else {
                spent.min(remaining / 6 + 200)
            };
        }

        // Error model.
        let base_error = if player_turn {
            ctx.player_error
        } else {
            ctx.opponent_error
        };
        let pressure = if low_time { 0.12 } else { 0.0 };
        let error_rate = (base_error + pressure).min(0.6);

        let book = ctx.opening.get(ply).copied();
        let chosen: Move = if let Some(book_move) = book {
            util::parse_uci_move(&board, book_move)
                .ok()
                .filter(|mv| board.is_legal(*mv))
                .map_or_else(|| first_move(best, &board), Ok)?
        } else if rng.unit() < error_rate {
            if rng.unit() < 0.22 {
                random_legal_move(&board, rng).map_or_else(|| first_move(best, &board), Ok)?
            } else {
                let alternatives = &search.lines[1.min(search.lines.len() - 1)..];
                let pick = &alternatives[rng.below(alternatives.len())];
                first_move(pick, &board)?
            }
        } else {
            first_move(best, &board)?
        };

        if spent >= clock[side_index] {
            // Flag fall while thinking: the move is never played.
            let winner_white = side == Color::Black;
            return Ok(Played {
                sans,
                clocks,
                result: if winner_white { "1-0" } else { "0-1" },
                termination: "won on time".into(),
            });
        }
        clock[side_index] = clock[side_index] - spent + inc_ms;
        clocks.push(clock[side_index]);
        sans.push(util::display_san_move(&board, chosen).to_string());
        board.play_unchecked(chosen);

        // Resignation (sometimes) when clearly lost for three own moves after the opening;
        // otherwise the game is played out, often to mate.
        losing_streak[side_index] = if best_cp < -900 {
            losing_streak[side_index] + 1
        } else {
            0
        };
        if ply > 20
            && losing_streak[side_index] >= 3
            && rng.unit() < 0.35
            && board.status() == GameStatus::Ongoing
        {
            let winner_white = side == Color::Black;
            return Ok(Played {
                sans,
                clocks,
                result: if winner_white { "1-0" } else { "0-1" },
                termination: "won by resignation".into(),
            });
        }

        let key = position::position_key(&board);
        let count = seen.entry(key).or_insert(0);
        *count += 1;
        match board.status() {
            GameStatus::Won => {
                let result = if side == Color::White { "1-0" } else { "0-1" };
                return Ok(Played {
                    sans,
                    clocks,
                    result,
                    termination: "won by checkmate".into(),
                });
            }
            GameStatus::Drawn => {
                return Ok(Played {
                    sans,
                    clocks,
                    result: "1/2-1/2",
                    termination: "drawn by stalemate or 50-move rule".into(),
                });
            }
            GameStatus::Ongoing => {}
        }
        if *count >= 3 {
            return Ok(Played {
                sans,
                clocks,
                result: "1/2-1/2",
                termination: "drawn by repetition".into(),
            });
        }
        if position::insufficient_material(&board) {
            return Ok(Played {
                sans,
                clocks,
                result: "1/2-1/2",
                termination: "drawn by insufficient material".into(),
            });
        }
        if sans.len() > 70 && best_cp.abs() < 25 && board.occupied().len() <= 12 {
            return Ok(Played {
                sans,
                clocks,
                result: "1/2-1/2",
                termination: "drawn by agreement".into(),
            });
        }
        if sans.len() >= 220 {
            return Ok(Played {
                sans,
                clocks,
                result: "1/2-1/2",
                termination: "drawn by agreement".into(),
            });
        }
    }
    Ok(Played {
        sans,
        clocks,
        result: "*",
        termination: "unterminated".into(),
    })
}

fn first_move(line: &crate::uci::Line, board: &Board) -> Result<Move, EngineError> {
    let text = line
        .pv
        .first()
        .ok_or_else(|| EngineError::Protocol("empty principal variation".into()))?;
    util::parse_uci_move(board, text).map_err(|_| EngineError::Protocol(format!("bad move {text}")))
}

fn random_legal_move(board: &Board, rng: &mut Rng) -> Option<Move> {
    let mut moves = Vec::new();
    board.generate_moves(|piece_moves| {
        moves.extend(piece_moves);
        false
    });
    if moves.is_empty() {
        return None;
    }
    Some(moves[rng.below(moves.len())])
}

/// Civil date from days since 1970-01-01 (proleptic Gregorian).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Generates the showcase PGN. Returns the PGN text.
pub fn generate(engine: &mut Engine, config: &ShowcaseConfig) -> Result<String, EngineError> {
    let mut rng = Rng::new(config.seed);
    let mut pgn = String::new();
    // 2025-09-01 = day 20332 since the epoch.
    let mut day: i64 = 20_332;
    let mut rating: f64 = 1460.0;
    let mut generated = 0usize;
    let total = config.games.max(1);

    while generated < total {
        day += 2 + rng.below(4) as i64;
        let session_games = 2 + rng.below(4);
        let hour_roll = rng.unit();
        let mut minute_of_day: u32 = if hour_roll < 0.2 {
            9 * 60 + rng.below(120) as u32
        } else if hour_roll < 0.75 {
            19 * 60 + rng.below(180) as u32
        } else {
            23 * 60 + rng.below(90) as u32
        };
        let tc_roll = rng.unit();
        let tc = if tc_roll < 0.6 {
            TimeControlSpec {
                base: 180,
                increment: 2,
            }
        } else if tc_roll < 0.9 {
            TimeControlSpec {
                base: 600,
                increment: 0,
            }
        } else {
            TimeControlSpec {
                base: 60,
                increment: 0,
            }
        };
        let mut lost_in_session = 0u32;
        for game_in_session in 0..session_games {
            if generated >= total {
                break;
            }
            let progress = generated as f64 / total as f64;
            let late = minute_of_day % 1440 >= 23 * 60 || minute_of_day % 1440 < 2 * 60;
            let player_error = (0.13 - 0.05 * progress
                + 0.025 * game_in_session as f64
                + if late { 0.05 } else { 0.0 }
                + 0.06 * f64::from(lost_in_session.min(2)))
            .max(0.03);
            let opponent_index = rng.below(OPPONENTS.len());
            let opponent_rating = rating + (rng.unit() - 0.5) * 300.0;
            let opponent_error = (0.12 - (opponent_rating - 1450.0) / 3000.0).clamp(0.04, 0.2);
            let ctx = GameContext {
                player_white: rng.unit() < 0.5,
                tc,
                player_error,
                opponent_error,
                opening: OPENINGS[rng.below(OPENINGS.len())],
            };
            let played = play_game(engine, &mut rng, &ctx, config)?;

            let player_score = match (played.result, ctx.player_white) {
                ("1-0", true) | ("0-1", false) => 1.0,
                ("1/2-1/2", _) => 0.5,
                _ => 0.0,
            };
            if player_score == 0.0 {
                lost_in_session += 1;
            }
            let expected = 1.0 / (1.0 + 10f64.powf((opponent_rating - rating) / 400.0));
            let player_rating_before = rating.round() as i64;
            rating += 16.0 * (player_score - expected);

            let (year, month, dom) = civil_from_days(day + i64::from(minute_of_day / 1440));
            let start = minute_of_day % 1440;
            let (white, black, white_elo, black_elo) = if ctx.player_white {
                (
                    PLAYER,
                    OPPONENTS[opponent_index],
                    player_rating_before,
                    opponent_rating.round() as i64,
                )
            } else {
                (
                    OPPONENTS[opponent_index],
                    PLAYER,
                    opponent_rating.round() as i64,
                    player_rating_before,
                )
            };
            let winner = match played.result {
                "1-0" => Some(white),
                "0-1" => Some(black),
                _ => None,
            };
            let termination = match winner {
                Some(name) => format!("{name} {}", played.termination),
                None => format!("Game {}", played.termination),
            };
            let tc_text = if tc.increment > 0 {
                format!("{}+{}", tc.base, tc.increment)
            } else {
                tc.base.to_string()
            };
            let _ = writeln!(pgn, "[Event \"CHESS LAB showcase (synthetic)\"]");
            let _ = writeln!(pgn, "[Site \"BigZoo-OS synthetic dataset\"]");
            let _ = writeln!(pgn, "[Date \"{year}.{month:02}.{dom:02}\"]");
            let _ = writeln!(pgn, "[Round \"-\"]");
            let _ = writeln!(pgn, "[White \"{white}\"]");
            let _ = writeln!(pgn, "[Black \"{black}\"]");
            let _ = writeln!(pgn, "[Result \"{}\"]", played.result);
            let _ = writeln!(pgn, "[WhiteElo \"{white_elo}\"]");
            let _ = writeln!(pgn, "[BlackElo \"{black_elo}\"]");
            let _ = writeln!(pgn, "[TimeControl \"{tc_text}\"]");
            let _ = writeln!(pgn, "[UTCDate \"{year}.{month:02}.{dom:02}\"]");
            let _ = writeln!(pgn, "[UTCTime \"{:02}:{:02}:00\"]", start / 60, start % 60);
            let _ = writeln!(pgn, "[Termination \"{termination}\"]");
            let _ = writeln!(pgn, "[Provenance \"synthetic-showcase\"]");
            let _ = writeln!(pgn, "[ShowcaseId \"showcase-{:03}\"]", generated + 1);
            pgn.push('\n');
            let mut movetext = String::new();
            for (index, san) in played.sans.iter().enumerate() {
                if index % 2 == 0 {
                    let _ = write!(movetext, "{}. ", index / 2 + 1);
                }
                let clock = played.clocks.get(index).copied().unwrap_or_default();
                let _ = write!(movetext, "{san} {{[%clk {}]}} ", format_clock(clock));
            }
            movetext.push_str(played.result);
            pgn.push_str(&movetext);
            pgn.push_str("\n\n");

            let duration_minutes = (tc.base * 2 / 60).max(2) + 1;
            minute_of_day += duration_minutes + 1 + rng.below(4) as u32;
            generated += 1;
            eprintln!(
                "showcase game {generated}/{total}: {} plies {}",
                played.sans.len(),
                played.result
            );
        }
    }
    Ok(pgn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rng_is_reproducible() {
        let mut a = Rng::new(7);
        let mut b = Rng::new(7);
        for _ in 0..10 {
            assert_eq!(a.next_u64(), b.next_u64());
        }
        assert!(Rng::new(1).unit() < 1.0);
    }

    #[test]
    fn formats_clock_and_dates() {
        assert_eq!(format_clock(179_900), "0:02:59.9");
        assert_eq!(civil_from_days(20_332), (2025, 9, 1));
        assert_eq!(civil_from_days(0), (1970, 1, 1));
    }

    #[test]
    fn openings_are_legal() {
        for line in OPENINGS {
            let mut board = Board::default();
            for text in line {
                let mv = util::parse_uci_move(&board, text).expect("book move parses");
                assert!(board.is_legal(mv), "{text} legal");
                board.play(mv);
            }
        }
    }
}
