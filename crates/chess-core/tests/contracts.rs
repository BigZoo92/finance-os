//! Shared contract fixtures (`contracts/`): golden output and JSON Schema validation.
//! The TypeScript side validates the same files (`packages/chess/src/contracts.test.ts`).

use std::path::PathBuf;

use chess_core::game::BuildOptions;
use serde_json::Value;

fn contracts_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../contracts")
}

fn read(path: &str) -> String {
    let full = contracts_dir().join(path);
    std::fs::read_to_string(&full).unwrap_or_else(|e| panic!("{}: {e}", full.display()))
}

fn validator(schema: &str) -> jsonschema::Validator {
    let schema: Value = serde_json::from_str(&read(schema)).expect("schema is JSON");
    jsonschema::validator_for(&schema).expect("schema compiles")
}

fn assert_valid(validator: &jsonschema::Validator, line: &str, context: &str) {
    let value: Value = serde_json::from_str(line).expect("line is JSON");
    let errors: Vec<String> = validator
        .iter_errors(&value)
        .map(|e| format!("{} at {}", e, e.instance_path()))
        .collect();
    assert!(errors.is_empty(), "{context}: {errors:?}");
}

#[test]
fn parse_output_matches_golden_fixture() {
    let golden = read("fixtures/chess-game/rules.jsonl");
    let games = chess_core::parse_games(
        &read("fixtures/chess-game/rules.pgn"),
        BuildOptions::default(),
    );
    let golden_lines: Vec<&str> = golden.lines().collect();
    assert_eq!(golden_lines.len(), games.len());
    for (index, (game, expected)) in games.iter().zip(golden_lines).enumerate() {
        let expected: Value = serde_json::from_str(expected).expect("golden JSON");
        match game {
            Ok(game) => {
                let actual = serde_json::to_value(game).expect("serialize");
                assert_eq!(actual, expected, "game {index}");
            }
            Err(error) => {
                assert_eq!(expected["kind"], "error", "game {index}");
                assert_eq!(expected["code"], error.code(), "game {index}");
            }
        }
    }
}

#[test]
fn game_fixtures_follow_the_schema() {
    let validator = validator("chess-game.schema.json");
    for (index, line) in read("fixtures/chess-game/rules.jsonl").lines().enumerate() {
        assert_valid(&validator, line, &format!("rules.jsonl line {index}"));
    }
    // Features are optional in the schema; check them on generated output too.
    let games = chess_core::parse_games(
        &read("fixtures/chess-game/rules.pgn"),
        BuildOptions { features: true },
    );
    for game in games.iter().flatten() {
        let line = serde_json::to_string(game).expect("serialize");
        assert_valid(&validator, &line, "features");
    }
}

#[test]
fn analysis_fixtures_follow_the_schema() {
    let validator = validator("chess-analysis.schema.json");
    for name in [
        "fixtures/chess-analysis/scholars-mate.stockfish.jsonl",
        "fixtures/chess-analysis/scholars-mate.fake-engine.jsonl",
    ] {
        for line in read(name).lines() {
            assert_valid(&validator, line, name);
            let value: Value = serde_json::from_str(line).expect("JSON");
            // The engine identity is always recorded.
            assert!(
                value["engine"]["name"]
                    .as_str()
                    .is_some_and(|n| !n.is_empty())
            );
        }
    }
}

#[test]
fn analysis_round_trips_through_rust_types() {
    for line in read("fixtures/chess-analysis/scholars-mate.stockfish.jsonl").lines() {
        let parsed: chess_core::analysis::GameAnalysis = serde_json::from_str(line).expect("typed");
        let back = serde_json::to_value(&parsed).expect("serialize");
        let original: Value = serde_json::from_str(line).expect("JSON");
        assert_eq!(back, original);
    }
}
