//! Scripted UCI engine for contract tests. It is NOT a chess engine: its scores
//! are fixed test values and must never be presented as analysis.
//!
//! `setoption name Mode value <normal|mate|illegal|hang|bound>` selects a script.

#![forbid(unsafe_code)]

use std::io::{BufRead, Write};

use cozy_chess::{Board, util};

fn main() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    let mut mode = String::from("normal");
    let mut multipv = 1usize;
    let mut board = Board::default();
    let mut hung = false;

    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let line = line.trim().to_owned();
        let mut reply = Vec::<String>::new();
        if line == "uci" {
            reply.push("id name FakeUCI 1.0".into());
            reply.push("id author chess-core contract tests".into());
            reply.push("option name Threads type spin default 1 min 1 max 8".into());
            reply.push("option name Hash type spin default 16 min 1 max 1024".into());
            reply.push("option name MultiPV type spin default 1 min 1 max 8".into());
            reply.push("option name UCI_ShowWDL type check default false".into());
            reply.push("option name Mode type string default normal".into());
            reply.push("uciok".into());
        } else if line == "isready" {
            if !hung {
                reply.push("readyok".into());
            }
        } else if let Some(rest) = line.strip_prefix("setoption name ") {
            if let Some((name, value)) = rest.split_once(" value ") {
                match name {
                    "Mode" => mode = value.to_owned(),
                    "MultiPV" => multipv = value.parse().unwrap_or(1),
                    _ => {}
                }
            }
        } else if let Some(fen) = line.strip_prefix("position fen ") {
            board = Board::from_fen(fen.trim(), false).unwrap_or_default();
        } else if line.starts_with("go") {
            let mut moves = Vec::new();
            board.generate_moves(|piece_moves| {
                moves.extend(piece_moves);
                false
            });
            let mut ucis: Vec<String> = moves
                .iter()
                .map(|mv| util::display_uci_move(&board, *mv).to_string())
                .collect();
            ucis.sort();
            match mode.as_str() {
                "hang" => hung = true,
                _ => {
                    for rank in 1..=multipv.min(ucis.len()).max(1) {
                        let first = ucis.get(rank - 1).cloned().unwrap_or_default();
                        let score = match (mode.as_str(), rank) {
                            ("mate", 1) => "mate 2".to_owned(),
                            ("mate", _) => "mate -3".to_owned(),
                            _ => format!("cp {}", 40 - 15 * rank as i32),
                        };
                        let pv = if mode == "illegal" {
                            format!("{first} a1a1")
                        } else {
                            first
                        };
                        if mode == "bound" {
                            reply.push(format!(
                                "info depth 5 multipv {rank} score cp 999 lowerbound pv {pv}"
                            ));
                        }
                        reply.push(format!(
                            "info depth 7 seldepth 9 multipv {rank} score {score} wdl 500 400 100 nodes 1234 nps 1000 pv {pv}"
                        ));
                    }
                    if !hung {
                        reply.push(format!(
                            "bestmove {}",
                            ucis.first().cloned().unwrap_or_else(|| "(none)".into())
                        ));
                    }
                }
            }
        } else if line == "stop" {
            // A hung engine ignores stop on purpose (kill path test).
        } else if line == "quit" {
            break;
        }
        for text in reply {
            if writeln!(out, "{text}").is_err() {
                return;
            }
        }
        if out.flush().is_err() {
            return;
        }
    }
}
