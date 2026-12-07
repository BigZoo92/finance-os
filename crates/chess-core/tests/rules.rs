//! Rule coverage on the shared fixture `contracts/fixtures/chess-game/rules.pgn`.

use chess_core::error::GameError;
use chess_core::game::{BuildOptions, Castle, Game, TerminationKind};

const RULES: &str = include_str!("../../../contracts/fixtures/chess-game/rules.pgn");

fn games() -> Vec<Result<Game, GameError>> {
    chess_core::parse_games(RULES, BuildOptions::default())
}

fn ok(index: usize) -> Game {
    match games().into_iter().nth(index) {
        Some(Ok(game)) => game,
        other => panic!("game {index} should parse: {other:?}"),
    }
}

#[test]
fn fixture_has_ten_games() {
    assert_eq!(games().len(), 10);
}

#[test]
fn checkmate_with_clocks_and_nags() {
    let game = ok(0);
    assert_eq!(game.termination, TerminationKind::Checkmate);
    assert_eq!(game.result, "1-0");
    let last = game.plies.last().expect("plies");
    assert!(last.mate && last.check);
    assert_eq!(last.san, "Qxf7#");
    assert_eq!(last.capture, Some('p'));
    assert_eq!(game.plies[0].clock_ms, Some(181_500));
    assert_eq!(game.plies[5].nags, vec![4]);
    let tc = game.time_control.expect("time control");
    assert_eq!(
        (tc.base_seconds, tc.increment_seconds),
        (Some(180), Some(2))
    );
    assert!(game.warnings.is_empty());
}

#[test]
fn castling_en_passant_promotion() {
    let game = ok(1);
    let ep = &game.plies[4];
    assert_eq!(ep.san, "exf6");
    assert!(ep.en_passant);
    assert_eq!(ep.capture, Some('p'));
    let promotion = &game.plies[8];
    assert_eq!(promotion.san, "gxh8=Q");
    assert_eq!(promotion.promotion, Some('q'));
    assert_eq!(promotion.capture, Some('r'));
    let long = &game.plies[11];
    assert_eq!(long.castle, Some(Castle::Long));
    assert_eq!(long.uci, "e8c8");
    let short = game.plies.last().expect("plies");
    assert_eq!(short.castle, Some(Castle::Short));
    assert_eq!(short.uci, "e1g1");
    assert_eq!(short.san, "O-O");
    assert_eq!(game.termination, TerminationKind::Unterminated);
}

#[test]
fn stalemate_from_setup_position() {
    let game = ok(2);
    assert_eq!(game.initial_fen, "k7/8/2K5/8/8/8/8/1Q6 w - - 0 1");
    assert_eq!(game.termination, TerminationKind::Stalemate);
}

#[test]
fn threefold_repetition_skips_variations() {
    let game = ok(3);
    assert_eq!(game.plies.len(), 8);
    assert_eq!(game.repetition_plies, vec![8]);
    assert_eq!(game.termination, TerminationKind::ThreefoldRepetition);
    let tc = game.time_control.expect("daily control");
    assert_eq!(tc.seconds_per_move, Some(86_400));
    assert_eq!(tc.base_seconds, None);
    // The start position and the position after move 2 share one key.
    assert_eq!(game.plies[3].position_key, game.initial_position_key);
}

#[test]
fn fifty_move_rule_and_insufficient_material() {
    assert_eq!(ok(4).termination, TerminationKind::FiftyMoveRule);
    assert_eq!(ok(5).termination, TerminationKind::InsufficientMaterial);
}

#[test]
fn missing_clocks_stay_missing() {
    let game = ok(6);
    assert!(game.plies.iter().all(|ply| ply.clock_ms.is_none()));
    assert_eq!(game.termination, TerminationKind::Declared);
    assert_eq!(game.plies[2].comment.as_deref(), Some("Queen's Gambit"));
    assert!(game.time_control.is_none());
}

#[test]
fn rejects_variant_illegal_move_and_malformed_input() {
    let all = games();
    assert!(matches!(all[7], Err(GameError::UnsupportedVariant { .. })));
    assert!(matches!(
        all[8],
        Err(GameError::IllegalMove { ply: 3, ref san }) if san == "Ke3"
    ));
    assert!(matches!(all[9], Err(GameError::Malformed { .. })));
}

#[test]
fn transpositions_share_position_keys() {
    // Queen's Gambit Declined reached by two move orders.
    let c = chess_core::parse_games(
        "1. Nf3 d5 2. d4 Nf6 3. c4 e6 4. Nc3 Be7 *",
        BuildOptions::default(),
    );
    let d = chess_core::parse_games(
        "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Nf3 Be7 *",
        BuildOptions::default(),
    );
    let (Ok(c), Ok(d)) = (&c[0], &d[0]) else {
        panic!("both parse")
    };
    assert_eq!(
        c.plies.last().expect("plies").position_key,
        d.plies.last().expect("plies").position_key
    );
}
