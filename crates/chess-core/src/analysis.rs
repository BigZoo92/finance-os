//! Progressive engine analysis of reconstructed games
//! (`contracts/chess-analysis.schema.json`).
//!
//! Pass 1 ("fast") searches every non-terminal position with a small budget and
//! one line. Pass 2 ("deep") re-searches the decision points where the played
//! move lost the most expected score, with a larger budget and several lines.
//! Every search is keyed by engine identity + options + budget + lines + position
//! key, so a cached result is reused only when all of them match.

use std::collections::HashMap;
use std::time::Duration;

use cozy_chess::Board;
use serde::{Deserialize, Serialize};

use crate::error::EngineError;
use crate::uci::{Budget, Engine, Line, Score};

pub const ANALYSIS_SCHEMA_VERSION: u32 = 1;

/// Slope of the logistic expected-score curve (per centipawn). Shared with the
/// TypeScript metrics (`packages/chess/src/metrics/expected-score.ts`).
pub const EXPECTED_SCORE_SLOPE: f64 = 0.003_682_08;

/// Input subset of a `chess-game` record needed for analysis.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameInput {
    pub index: usize,
    #[serde(default)]
    pub tags: HashMap<String, String>,
    pub initial_fen: String,
    pub initial_position_key: String,
    pub plies: Vec<PlyInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlyInput {
    pub ply: u32,
    pub fen: String,
    pub position_key: String,
    pub uci: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Pass {
    Fast,
    Deep,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Terminal {
    Checkmate,
    Stalemate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionAnalysis {
    /// Position after `ply` plies (0 = initial position).
    pub ply: u32,
    pub position_key: String,
    pub pass: Pass,
    pub budget: Budget,
    pub multipv: u32,
    pub terminal: Option<Terminal>,
    pub nodes: Option<u64>,
    pub seldepth: Option<u32>,
    pub lines: Vec<Line>,
    pub cache_key: String,
    pub cached: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnalysisError {
    pub ply: u32,
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineIdentity {
    pub name: String,
    pub threads: u32,
    pub hash_mb: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameAnalysis {
    pub schema_version: u32,
    pub kind: String,
    pub game_index: usize,
    pub source_id: Option<String>,
    pub engine: EngineIdentity,
    pub positions: Vec<PositionAnalysis>,
    pub errors: Vec<AnalysisError>,
}

#[derive(Debug, Clone, Copy)]
pub struct AnalysisPlan {
    pub fast: Budget,
    pub deep: Budget,
    pub deep_multipv: u32,
    /// Maximum deep re-searches per game.
    pub max_deep: usize,
    /// Expected-score drop (0..1) of the played move that marks a decision point.
    pub critical_drop: f64,
    pub timeout: Duration,
    /// Stored PV length cap (plies). The search itself is not limited.
    pub pv_limit: usize,
}

impl Default for AnalysisPlan {
    fn default() -> Self {
        Self {
            fast: Budget::Nodes(150_000),
            deep: Budget::Nodes(1_000_000),
            deep_multipv: 3,
            max_deep: 12,
            critical_drop: 0.10,
            timeout: Duration::from_secs(30),
            pv_limit: 10,
        }
    }
}

/// Exact cache key: engine identity, options, budget, line count and position.
pub fn cache_key(
    engine: &EngineIdentity,
    budget: Budget,
    multipv: u32,
    position_key: &str,
) -> String {
    format!(
        "{}|threads={}|hash={}|{}|multipv={}|{}",
        engine.name,
        engine.threads,
        engine.hash_mb,
        budget.label(),
        multipv,
        position_key
    )
}

/// Expected score for White in [0, 1].
pub fn expected_score(score: Score) -> f64 {
    match score {
        Score::Cp(cp) => 1.0 / (1.0 + (-EXPECTED_SCORE_SLOPE * f64::from(cp)).exp()),
        Score::Mate(plies) if plies > 0 => 1.0,
        Score::Mate(_) => 0.0,
    }
}

/// Search backend, so the planner is testable without a process.
pub trait Searcher {
    fn identity(&self) -> EngineIdentity;
    fn search(
        &mut self,
        fen: &str,
        budget: Budget,
        multipv: u32,
        timeout: Duration,
    ) -> Result<crate::uci::SearchResult, EngineError>;
}

pub struct UciSearcher {
    pub engine: Engine,
    pub threads: u32,
    pub hash_mb: u32,
}

impl Searcher for UciSearcher {
    fn identity(&self) -> EngineIdentity {
        EngineIdentity {
            name: self.engine.name().to_owned(),
            threads: self.threads,
            hash_mb: self.hash_mb,
        }
    }

    fn search(
        &mut self,
        fen: &str,
        budget: Budget,
        multipv: u32,
        timeout: Duration,
    ) -> Result<crate::uci::SearchResult, EngineError> {
        self.engine.search(fen, budget, multipv, timeout)
    }
}

/// In-memory cache of positions keyed by [`cache_key`].
#[derive(Debug, Default)]
pub struct AnalysisCache {
    entries: HashMap<String, PositionAnalysis>,
}

impl AnalysisCache {
    pub fn insert(&mut self, entry: PositionAnalysis) {
        self.entries.insert(entry.cache_key.clone(), entry);
    }

    pub fn get(&self, key: &str) -> Option<&PositionAnalysis> {
        self.entries.get(key)
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn entries(&self) -> impl Iterator<Item = &PositionAnalysis> {
        self.entries.values()
    }
}

#[derive(Debug, Clone, Copy)]
struct SearchSpec {
    pass: Pass,
    budget: Budget,
    multipv: u32,
    timeout: Duration,
    pv_limit: usize,
}

struct Node<'a> {
    ply: u32,
    fen: &'a str,
    key: &'a str,
}

fn terminal_of(fen: &str) -> Result<Option<Terminal>, EngineError> {
    let board = Board::from_fen(fen, false)
        .map_err(|error| EngineError::InvalidPosition(error.to_string()))?;
    if board.generate_moves(|_| true) {
        return Ok(None);
    }
    Ok(Some(if board.checkers().is_empty() {
        Terminal::Stalemate
    } else {
        Terminal::Checkmate
    }))
}

fn analyze_node(
    searcher: &mut dyn Searcher,
    cache: &mut AnalysisCache,
    identity: &EngineIdentity,
    node: &Node<'_>,
    spec: SearchSpec,
) -> Result<PositionAnalysis, EngineError> {
    let SearchSpec {
        pass,
        budget,
        multipv,
        timeout,
        pv_limit,
    } = spec;
    let key = cache_key(identity, budget, multipv, node.key);
    if let Some(hit) = cache.get(&key) {
        let mut entry = hit.clone();
        entry.ply = node.ply;
        entry.pass = pass;
        entry.cached = true;
        return Ok(entry);
    }
    let terminal = terminal_of(node.fen)?;
    let entry = if let Some(terminal) = terminal {
        PositionAnalysis {
            ply: node.ply,
            position_key: node.key.to_owned(),
            pass,
            budget,
            multipv,
            terminal: Some(terminal),
            nodes: None,
            seldepth: None,
            lines: Vec::new(),
            cache_key: key,
            cached: false,
        }
    } else {
        // Searched from the position key only: the result is a pure function of the cache key.
        let fen = format!("{} 0 1", node.key);
        let mut result = searcher.search(&fen, budget, multipv, timeout)?;
        for line in &mut result.lines {
            line.pv.truncate(pv_limit);
            line.pv_san.truncate(pv_limit);
        }
        PositionAnalysis {
            ply: node.ply,
            position_key: node.key.to_owned(),
            pass,
            budget,
            multipv,
            terminal: None,
            nodes: result.nodes,
            seldepth: result.seldepth,
            lines: result.lines,
            cache_key: key,
            cached: false,
        }
    };
    cache.insert(entry.clone());
    Ok(entry)
}

fn white_to_move(position_key: &str) -> bool {
    position_key.split_whitespace().nth(1) != Some("b")
}

fn white_expected(entry: &PositionAnalysis, white_to_move: bool) -> Option<f64> {
    match entry.terminal {
        Some(Terminal::Stalemate) => Some(0.5),
        // The side to move is mated.
        Some(Terminal::Checkmate) => Some(if white_to_move { 0.0 } else { 1.0 }),
        None => entry.lines.first().map(|line| expected_score(line.score)),
    }
}

/// Runs the fast pass on every position, then the deep pass on decision points.
pub fn analyze_game(
    searcher: &mut dyn Searcher,
    cache: &mut AnalysisCache,
    game: &GameInput,
    plan: &AnalysisPlan,
) -> GameAnalysis {
    let identity = searcher.identity();
    let mut nodes = Vec::with_capacity(game.plies.len() + 1);
    nodes.push(Node {
        ply: 0,
        fen: &game.initial_fen,
        key: &game.initial_position_key,
    });
    for ply in &game.plies {
        nodes.push(Node {
            ply: ply.ply,
            fen: &ply.fen,
            key: &ply.position_key,
        });
    }
    let mut positions = Vec::with_capacity(nodes.len());
    let mut errors = Vec::new();
    let mut fast: Vec<Option<f64>> = Vec::with_capacity(nodes.len());
    for node in &nodes {
        let white_to_move = white_to_move(node.key);
        match analyze_node(
            searcher,
            cache,
            &identity,
            node,
            SearchSpec {
                pass: Pass::Fast,
                budget: plan.fast,
                multipv: 1,
                timeout: plan.timeout,
                pv_limit: plan.pv_limit,
            },
        ) {
            Ok(entry) => {
                fast.push(white_expected(&entry, white_to_move));
                positions.push(entry);
            }
            Err(error) => {
                fast.push(None);
                errors.push(AnalysisError {
                    ply: node.ply,
                    code: error.code().to_owned(),
                    message: error.to_string(),
                    retryable: error.retryable(),
                });
            }
        }
    }

    // Decision points: position before a move whose expected score dropped the most
    // for the player who made it.
    let mut drops: Vec<(usize, f64)> = Vec::new();
    for offset in 1..nodes.len() {
        let (Some(before), Some(after)) = (fast[offset - 1], fast[offset]) else {
            continue;
        };
        let mover_is_white = nodes
            .get(offset - 1)
            .is_some_and(|node| white_to_move(node.key));
        let drop = if mover_is_white {
            before - after
        } else {
            after - before
        };
        if drop >= plan.critical_drop {
            drops.push((offset - 1, drop));
        }
    }
    drops.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    drops.truncate(plan.max_deep);
    drops.sort_by_key(|(offset, _)| *offset);

    for (offset, _) in drops {
        let Some(node) = nodes.get(offset) else {
            continue;
        };
        match analyze_node(
            searcher,
            cache,
            &identity,
            node,
            SearchSpec {
                pass: Pass::Deep,
                budget: plan.deep,
                multipv: plan.deep_multipv,
                timeout: plan.timeout,
                pv_limit: plan.pv_limit,
            },
        ) {
            Ok(entry) => positions.push(entry),
            Err(error) => errors.push(AnalysisError {
                ply: node.ply,
                code: error.code().to_owned(),
                message: error.to_string(),
                retryable: error.retryable(),
            }),
        }
    }

    GameAnalysis {
        schema_version: ANALYSIS_SCHEMA_VERSION,
        kind: "analysis".to_owned(),
        game_index: game.index,
        source_id: game.tags.get("Link").cloned(),
        engine: identity,
        positions,
        errors,
    }
}
