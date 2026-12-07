//! UCI driver contract tests against the scripted fake engine (`src/bin/fake-uci.rs`).
//! The fake engine's numbers are fixed test values, not analysis.

use std::time::{Duration, Instant};

use chess_core::analysis::{self, AnalysisCache, AnalysisPlan, GameInput, UciSearcher};
use chess_core::error::EngineError;
use chess_core::uci::{Budget, Engine, EngineConfig, Score};

const START: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const BLACK_TO_MOVE: &str = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

fn fake() -> Engine {
    let config = EngineConfig::new(env!("CARGO_BIN_EXE_fake-uci"));
    Engine::spawn(&config).expect("fake engine starts")
}

#[test]
fn handshake_reads_engine_identity() {
    assert_eq!(fake().name(), "FakeUCI 1.0");
}

#[test]
fn scores_are_white_perspective() {
    let mut engine = fake();
    let white = engine
        .search(START, Budget::Nodes(10), 2, Duration::from_secs(5))
        .expect("search");
    assert_eq!(white.lines.len(), 2);
    assert_eq!(white.lines[0].score, Score::Cp(25));
    assert_eq!(white.lines[0].pv, vec!["a2a3"]);
    assert_eq!(white.lines[0].pv_san, vec!["a3"]);
    assert_eq!(white.lines[1].score, Score::Cp(10));
    let wdl = white.lines[0].wdl.expect("wdl");
    assert_eq!((wdl.win, wdl.loss), (500, 100));

    let black = engine
        .search(BLACK_TO_MOVE, Budget::Depth(3), 1, Duration::from_secs(5))
        .expect("search");
    assert_eq!(black.lines[0].score, Score::Cp(-25));
    let wdl = black.lines[0].wdl.expect("wdl");
    assert_eq!((wdl.win, wdl.loss), (100, 500));
}

#[test]
fn mate_scores_become_signed_plies() {
    let mut engine = fake();
    engine.set_option("Mode", "mate").expect("option");
    let result = engine
        .search(
            BLACK_TO_MOVE,
            Budget::Movetime(10),
            2,
            Duration::from_secs(5),
        )
        .expect("search");
    // Black mates in 2 moves (3 plies) -> negative for White.
    assert_eq!(result.lines[0].score, Score::Mate(-3));
    // Black is mated in 3 moves (6 plies) -> positive for White.
    assert_eq!(result.lines[1].score, Score::Mate(6));
}

#[test]
fn illegal_pv_is_truncated_and_bounds_ignored() {
    let mut engine = fake();
    engine.set_option("Mode", "illegal").expect("option");
    let result = engine
        .search(START, Budget::Nodes(10), 1, Duration::from_secs(5))
        .expect("search");
    assert!(result.lines[0].pv_truncated);
    assert_eq!(result.lines[0].pv.len(), 1);

    engine.set_option("Mode", "bound").expect("option");
    let result = engine
        .search(START, Budget::Nodes(10), 1, Duration::from_secs(5))
        .expect("search");
    assert_eq!(result.lines[0].score, Score::Cp(25));
}

#[test]
fn hung_engine_times_out_and_is_killed() {
    let mut engine = fake();
    engine.set_option("Mode", "hang").expect("option");
    let started = Instant::now();
    let error = engine
        .search(START, Budget::Nodes(10), 1, Duration::from_millis(200))
        .expect_err("timeout");
    assert!(matches!(error, EngineError::Timeout { .. }));
    assert!(error.retryable());
    assert!(started.elapsed() < Duration::from_secs(3));
    drop(engine);
}

#[test]
fn terminal_positions_are_not_searched() {
    let mut engine = fake();
    let mated = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";
    let error = engine
        .search(mated, Budget::Nodes(10), 1, Duration::from_secs(5))
        .expect_err("terminal");
    assert!(matches!(error, EngineError::InvalidPosition(_)));
}

#[test]
fn missing_binary_is_a_spawn_error() {
    let config = EngineConfig::new("/nonexistent/engine");
    assert!(matches!(Engine::spawn(&config), Err(EngineError::Spawn(_))));
}

#[test]
fn progressive_plan_caches_by_exact_key() {
    let games = chess_core::parse_games(
        "1. f3 e5 2. g4 Qh4# 0-1",
        chess_core::game::BuildOptions::default(),
    );
    let game = games[0].as_ref().expect("game");
    let value = serde_json::to_value(game).expect("json");
    let input: GameInput = serde_json::from_value(value).expect("input");
    let mut searcher = UciSearcher {
        engine: fake(),
        threads: 1,
        hash_mb: 16,
    };
    let mut cache = AnalysisCache::default();
    let plan = AnalysisPlan {
        fast: Budget::Nodes(10),
        deep: Budget::Nodes(20),
        ..AnalysisPlan::default()
    };
    let first = analysis::analyze_game(&mut searcher, &mut cache, &input, &plan);
    assert_eq!(first.engine.name, "FakeUCI 1.0");
    // 5 positions, the last one is checkmate and is not searched.
    let fast: Vec<_> = first
        .positions
        .iter()
        .filter(|p| p.pass == analysis::Pass::Fast)
        .collect();
    assert_eq!(fast.len(), 5);
    assert_eq!(fast[4].terminal, Some(analysis::Terminal::Checkmate));
    assert!(fast[4].lines.is_empty());
    assert!(fast.iter().all(|p| !p.cached));

    let second = analysis::analyze_game(&mut searcher, &mut cache, &input, &plan);
    assert!(second.positions.iter().all(|p| p.cached));
    // A different budget is a different key.
    let other = analysis::cache_key(&first.engine, Budget::Nodes(11), 1, &fast[0].position_key);
    assert_ne!(other, fast[0].cache_key);
}
