//! Property tests for the PGN parser: arbitrary input never panics, and random
//! legal games survive a PGN round trip move for move.

use chess_core::game::BuildOptions;
use cozy_chess::{Board, GameStatus, util};
use proptest::prelude::*;

fn random_game(seed: Vec<u16>) -> (String, Vec<String>) {
    let mut board = Board::default();
    let mut text = String::new();
    let mut ucis = Vec::new();
    for (index, pick) in seed.into_iter().enumerate() {
        if board.status() != GameStatus::Ongoing {
            break;
        }
        let mut moves = Vec::new();
        board.generate_moves(|piece_moves| {
            moves.extend(piece_moves);
            false
        });
        let mv = moves[usize::from(pick) % moves.len()];
        if index % 2 == 0 {
            text.push_str(&format!("{}. ", index / 2 + 1));
        }
        text.push_str(&format!(
            "{} {{[%clk 0:01:{:02}]}} ",
            util::display_san_move(&board, mv),
            index % 60
        ));
        ucis.push(util::display_uci_move(&board, mv).to_string());
        board.play(mv);
    }
    text.push('*');
    (text, ucis)
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 256,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    #[test]
    fn never_panics_on_arbitrary_text(input in "\\PC{0,400}") {
        let _ = chess_core::parse_games(&input, BuildOptions::default());
    }

    #[test]
    fn never_panics_on_pgn_like_text(input in "[\\[\\]{}()\"0-9a-hNBRQKOx+#=.\\-/ *$!?;%\\n]{0,300}") {
        let _ = chess_core::parse_games(&input, BuildOptions { features: true });
    }

    #[test]
    fn random_legal_games_round_trip(seed in proptest::collection::vec(any::<u16>(), 0..160)) {
        let (pgn, ucis) = random_game(seed);
        prop_assume!(!ucis.is_empty());
        let games = chess_core::parse_games(&pgn, BuildOptions::default());
        prop_assert_eq!(games.len(), 1);
        let game = games[0].as_ref().map_err(|e| TestCaseError::fail(e.to_string()))?;
        let parsed: Vec<&str> = game.plies.iter().map(|p| p.uci.as_str()).collect();
        prop_assert_eq!(parsed, ucis.iter().map(String::as_str).collect::<Vec<_>>());
        prop_assert!(game.plies.iter().all(|p| p.clock_ms.is_some()));
    }
}
