//! Minimal synchronous UCI driver.
//!
//! The engine is a separate process (Stockfish is GPL-3.0 and is never linked).
//! A reader thread forwards stdout lines over a channel so every wait has a
//! timeout. Dropping [`Engine`] sends `quit` and kills the process if it does not
//! exit promptly.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use cozy_chess::{Board, Color, util};
use serde::{Deserialize, Serialize};

use crate::error::EngineError;

/// Search budget for one position.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub enum Budget {
    Nodes(u64),
    Depth(u32),
    Movetime(u64),
}

impl Budget {
    fn go_command(self) -> String {
        match self {
            Self::Nodes(nodes) => format!("go nodes {nodes}"),
            Self::Depth(depth) => format!("go depth {depth}"),
            Self::Movetime(ms) => format!("go movetime {ms}"),
        }
    }

    pub fn label(self) -> String {
        match self {
            Self::Nodes(nodes) => format!("nodes={nodes}"),
            Self::Depth(depth) => format!("depth={depth}"),
            Self::Movetime(ms) => format!("movetime={ms}"),
        }
    }
}

/// Engine score from White's perspective (contract §7): centipawns or signed
/// plies to mate, never both. Positive favours White.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Score {
    Cp(i32),
    Mate(i32),
}

/// Win/draw/loss in permille from White's perspective.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Wdl {
    pub win: u32,
    pub draw: u32,
    pub loss: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub rank: u32,
    pub depth: u32,
    pub score: Score,
    pub wdl: Option<Wdl>,
    /// Principal variation in standard UCI, validated move by move.
    pub pv: Vec<String>,
    /// The same PV in SAN, for display.
    pub pv_san: Vec<String>,
    /// True when the engine PV contained a move that is illegal in our model.
    pub pv_truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchResult {
    pub lines: Vec<Line>,
    pub nodes: Option<u64>,
    pub seldepth: Option<u32>,
    pub best_move: Option<String>,
}

#[derive(Debug, Clone)]
pub struct EngineConfig {
    pub path: PathBuf,
    pub threads: u32,
    pub hash_mb: u32,
    pub handshake_timeout: Duration,
}

impl EngineConfig {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
            threads: 1,
            hash_mb: 16,
            handshake_timeout: Duration::from_secs(10),
        }
    }
}

pub struct Engine {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    name: String,
    supports_wdl: bool,
    multipv: u32,
}

/// Converts a side-to-move UCI score into the White-perspective contract score.
/// UCI `mate N` counts moves; the contract counts plies.
pub fn normalize_score(kind: &str, value: i32, side_to_move: Color) -> Option<Score> {
    let sign = if side_to_move == Color::White { 1 } else { -1 };
    match kind {
        "cp" => Some(Score::Cp(value.saturating_mul(sign))),
        "mate" => {
            let plies = if value > 0 {
                value.saturating_mul(2).saturating_sub(1)
            } else {
                value.saturating_mul(2)
            };
            Some(Score::Mate(plies.saturating_mul(sign)))
        }
        _ => None,
    }
}

pub fn normalize_wdl(win: u32, draw: u32, loss: u32, side_to_move: Color) -> Wdl {
    match side_to_move {
        Color::White => Wdl { win, draw, loss },
        Color::Black => Wdl {
            win: loss,
            draw,
            loss: win,
        },
    }
}

/// Replays a PV on `board`; returns the legal prefix in standard UCI and whether
/// the PV was truncated.
pub fn validate_pv(board: &Board, pv: &[&str]) -> (Vec<String>, bool) {
    let mut current = board.clone();
    let mut legal = Vec::with_capacity(pv.len());
    for text in pv {
        let Ok(mv) = util::parse_uci_move(&current, text) else {
            return (legal, true);
        };
        if !current.is_legal(mv) {
            return (legal, true);
        }
        legal.push(util::display_uci_move(&current, mv).to_string());
        current.play_unchecked(mv);
    }
    (legal, false)
}

/// SAN of a PV already validated by [`validate_pv`] (stops at the first move
/// that does not parse, which cannot happen for a validated PV).
pub fn pv_to_san(board: &Board, pv: &[String]) -> Vec<String> {
    let mut current = board.clone();
    let mut sans = Vec::with_capacity(pv.len());
    for text in pv {
        let Ok(mv) = util::parse_uci_move(&current, text) else {
            break;
        };
        if !current.is_legal(mv) {
            break;
        }
        sans.push(util::display_san_move(&current, mv).to_string());
        current.play_unchecked(mv);
    }
    sans
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct InfoLine<'a> {
    depth: Option<u32>,
    seldepth: Option<u32>,
    multipv: Option<u32>,
    score: Option<(&'a str, i32)>,
    bound: bool,
    wdl: Option<(u32, u32, u32)>,
    nodes: Option<u64>,
    pv: Vec<&'a str>,
}

fn parse_info(line: &str) -> Option<InfoLine<'_>> {
    let mut tokens = line.split_whitespace();
    if tokens.next()? != "info" {
        return None;
    }
    let mut info = InfoLine::default();
    while let Some(token) = tokens.next() {
        match token {
            "depth" => info.depth = tokens.next().and_then(|t| t.parse().ok()),
            "seldepth" => info.seldepth = tokens.next().and_then(|t| t.parse().ok()),
            "multipv" => info.multipv = tokens.next().and_then(|t| t.parse().ok()),
            "nodes" => info.nodes = tokens.next().and_then(|t| t.parse().ok()),
            "score" => {
                let kind = tokens.next()?;
                let value = tokens.next()?.parse().ok()?;
                info.score = Some((kind, value));
            }
            "lowerbound" | "upperbound" => info.bound = true,
            "wdl" => {
                let w = tokens.next()?.parse().ok()?;
                let d = tokens.next()?.parse().ok()?;
                let l = tokens.next()?.parse().ok()?;
                info.wdl = Some((w, d, l));
            }
            "pv" => {
                info.pv = tokens.by_ref().collect();
            }
            "string" => return None,
            _ => {}
        }
    }
    Some(info)
}

impl Engine {
    pub fn spawn(config: &EngineConfig) -> Result<Self, EngineError> {
        let mut child = Command::new(&config.path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(EngineError::Spawn)?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| EngineError::Protocol("no stdin".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| EngineError::Protocol("no stdout".into()))?;
        let (sender, lines) = mpsc::channel();
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                let Ok(line) = line else { break };
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        let mut engine = Self {
            child,
            stdin,
            lines,
            name: String::new(),
            supports_wdl: false,
            multipv: 1,
        };
        engine.send("uci")?;
        let mut name = None;
        let mut supports_wdl = false;
        engine.wait_until("uciok", config.handshake_timeout, |line| {
            if let Some(rest) = line.strip_prefix("id name ") {
                name = Some(rest.trim().to_owned());
            }
            if line.starts_with("option name UCI_ShowWDL ") {
                supports_wdl = true;
            }
            line == "uciok"
        })?;
        engine.name = name.unwrap_or_else(|| "unknown engine".to_owned());
        engine.supports_wdl = supports_wdl;
        engine.set_option("Threads", &config.threads.to_string())?;
        engine.set_option("Hash", &config.hash_mb.to_string())?;
        if supports_wdl {
            engine.set_option("UCI_ShowWDL", "true")?;
        }
        engine.ready(config.handshake_timeout)?;
        Ok(engine)
    }

    /// Engine identity from `id name`, e.g. "Stockfish 19".
    pub fn name(&self) -> &str {
        &self.name
    }

    fn send(&mut self, command: &str) -> Result<(), EngineError> {
        writeln!(self.stdin, "{command}").map_err(EngineError::Io)?;
        self.stdin.flush().map_err(EngineError::Io)
    }

    fn wait_until(
        &mut self,
        expected: &'static str,
        timeout: Duration,
        mut on_line: impl FnMut(&str) -> bool,
    ) -> Result<(), EngineError> {
        let deadline = Instant::now() + timeout;
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(remaining) {
                Ok(line) => {
                    if on_line(&line) {
                        return Ok(());
                    }
                }
                Err(RecvTimeoutError::Timeout) => {
                    return Err(EngineError::Timeout {
                        expected,
                        timeout_ms: u64::try_from(timeout.as_millis()).unwrap_or(u64::MAX),
                    });
                }
                Err(RecvTimeoutError::Disconnected) => return Err(EngineError::Exited),
            }
        }
    }

    pub fn set_option(&mut self, name: &str, value: &str) -> Result<(), EngineError> {
        self.send(&format!("setoption name {name} value {value}"))
    }

    pub fn ready(&mut self, timeout: Duration) -> Result<(), EngineError> {
        self.send("isready")?;
        self.wait_until("readyok", timeout, |line| line == "readyok")
    }

    fn set_multipv(&mut self, multipv: u32) -> Result<(), EngineError> {
        if multipv != self.multipv {
            self.set_option("MultiPV", &multipv.to_string())?;
            self.multipv = multipv;
        }
        Ok(())
    }

    /// Searches one position (no move history, so the result depends only on the
    /// FEN, the options and the budget). Clears the hash first for determinism.
    pub fn search(
        &mut self,
        fen: &str,
        budget: Budget,
        multipv: u32,
        timeout: Duration,
    ) -> Result<SearchResult, EngineError> {
        let board = Board::from_fen(fen, false)
            .map_err(|error| EngineError::InvalidPosition(error.to_string()))?;
        if !board.generate_moves(|_| true) {
            return Err(EngineError::InvalidPosition(
                "terminal position has no legal move".into(),
            ));
        }
        let multipv = multipv.max(1);
        self.set_multipv(multipv)?;
        self.send("ucinewgame")?;
        self.ready(timeout)?;
        self.send(&format!("position fen {fen}"))?;
        self.send(&budget.go_command())?;

        let stm = board.side_to_move();
        let mut slots: Vec<Option<Line>> = vec![None; multipv as usize];
        let mut nodes = None;
        let mut seldepth = None;
        let deadline = Instant::now() + timeout;
        let best_move = loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            let line = match self.lines.recv_timeout(remaining) {
                Ok(line) => line,
                Err(RecvTimeoutError::Timeout) => {
                    // Ask for the best move found so far, with a short grace period.
                    self.send("stop")?;
                    return self
                        .collect_after_stop(&board, slots, nodes, seldepth)
                        .and_then(|partial| {
                            if partial.lines.is_empty() {
                                Err(EngineError::Timeout {
                                    expected: "bestmove",
                                    timeout_ms: u64::try_from(timeout.as_millis())
                                        .unwrap_or(u64::MAX),
                                })
                            } else {
                                Ok(partial)
                            }
                        });
                }
                Err(RecvTimeoutError::Disconnected) => return Err(EngineError::Exited),
            };
            if let Some(rest) = line.strip_prefix("bestmove") {
                break rest.split_whitespace().next().map(str::to_owned);
            }
            absorb_info(&line, &board, stm, &mut slots, &mut nodes, &mut seldepth);
        };
        Ok(SearchResult {
            lines: slots.into_iter().flatten().collect(),
            nodes,
            seldepth,
            best_move: best_move.filter(|m| m != "(none)"),
        })
    }

    fn collect_after_stop(
        &mut self,
        board: &Board,
        mut slots: Vec<Option<Line>>,
        mut nodes: Option<u64>,
        mut seldepth: Option<u32>,
    ) -> Result<SearchResult, EngineError> {
        let stm = board.side_to_move();
        let grace = Instant::now() + Duration::from_millis(500);
        loop {
            let remaining = grace.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(remaining) {
                Ok(line) => {
                    if let Some(rest) = line.strip_prefix("bestmove") {
                        let best_move = rest
                            .split_whitespace()
                            .next()
                            .filter(|m| *m != "(none)")
                            .map(str::to_owned);
                        return Ok(SearchResult {
                            lines: slots.into_iter().flatten().collect(),
                            nodes,
                            seldepth,
                            best_move,
                        });
                    }
                    absorb_info(&line, board, stm, &mut slots, &mut nodes, &mut seldepth);
                }
                Err(_) => {
                    // The engine ignores `stop`: it is unusable, kill it now.
                    let _ = self.child.kill();
                    return Err(EngineError::Timeout {
                        expected: "bestmove",
                        timeout_ms: 500,
                    });
                }
            }
        }
    }
}

fn absorb_info(
    line: &str,
    board: &Board,
    stm: Color,
    slots: &mut [Option<Line>],
    nodes: &mut Option<u64>,
    seldepth: &mut Option<u32>,
) {
    let Some(info) = parse_info(line) else { return };
    if info.nodes.is_some() {
        *nodes = info.nodes;
    }
    if info.seldepth.is_some() {
        *seldepth = info.seldepth;
    }
    let (Some((kind, value)), false, false) = (info.score, info.bound, info.pv.is_empty()) else {
        return;
    };
    let Some(score) = normalize_score(kind, value, stm) else {
        return;
    };
    let rank = info.multipv.unwrap_or(1);
    let Some(slot) = slots.get_mut((rank as usize).saturating_sub(1)) else {
        return;
    };
    let (pv, pv_truncated) = validate_pv(board, &info.pv);
    let pv_san = pv_to_san(board, &pv);
    *slot = Some(Line {
        rank,
        depth: info.depth.unwrap_or(0),
        score,
        wdl: info.wdl.map(|(w, d, l)| normalize_wdl(w, d, l, stm)),
        pv,
        pv_san,
        pv_truncated,
    });
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = writeln!(self.stdin, "quit");
        let _ = self.stdin.flush();
        let deadline = Instant::now() + Duration::from_millis(300);
        while Instant::now() < deadline {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(Duration::from_millis(10));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_scores_to_white_perspective() {
        assert_eq!(normalize_score("cp", 35, Color::White), Some(Score::Cp(35)));
        assert_eq!(
            normalize_score("cp", 35, Color::Black),
            Some(Score::Cp(-35))
        );
        // Side to move mates in 2 moves = 3 plies.
        assert_eq!(
            normalize_score("mate", 2, Color::White),
            Some(Score::Mate(3))
        );
        assert_eq!(
            normalize_score("mate", 2, Color::Black),
            Some(Score::Mate(-3))
        );
        // Side to move is mated in 1 move = 2 plies.
        assert_eq!(
            normalize_score("mate", -1, Color::White),
            Some(Score::Mate(-2))
        );
        assert_eq!(
            normalize_score("mate", -1, Color::Black),
            Some(Score::Mate(2))
        );
        assert_eq!(normalize_score("weird", 1, Color::White), None);
    }

    #[test]
    fn normalizes_wdl_to_white_perspective() {
        let w = normalize_wdl(600, 300, 100, Color::Black);
        assert_eq!((w.win, w.draw, w.loss), (100, 300, 600));
    }

    #[test]
    fn parses_info_lines() {
        let info = parse_info(
            "info depth 14 seldepth 17 multipv 2 score cp -27 wdl 52 942 6 nodes 43275 nps 1 pv e2e4 c7c5",
        )
        .expect("info line");
        assert_eq!(info.depth, Some(14));
        assert_eq!(info.multipv, Some(2));
        assert_eq!(info.score, Some(("cp", -27)));
        assert_eq!(info.wdl, Some((52, 942, 6)));
        assert_eq!(info.pv, vec!["e2e4", "c7c5"]);
        assert!(parse_info("info string NNUE evaluation").is_none());
        assert!(
            parse_info("info depth 3 score cp 10 lowerbound pv e2e4")
                .is_some_and(|info| info.bound)
        );
    }

    #[test]
    fn truncates_illegal_pv() {
        let board = Board::default();
        let (pv, truncated) = validate_pv(&board, &["e2e4", "e7e5", "e1g1"]);
        assert_eq!(pv, vec!["e2e4", "e7e5"]);
        assert!(truncated);
        let (pv, truncated) = validate_pv(&board, &["g1f3", "g8f6"]);
        assert_eq!(pv.len(), 2);
        assert!(!truncated);
    }
}
