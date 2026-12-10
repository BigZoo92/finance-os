//! Legal reconstruction of a parsed game, matching `contracts/chess-game.schema.json`.

use std::collections::{BTreeMap, HashMap};

use cozy_chess::{Board, Color, GameStatus, Move, Piece, util};
use serde::Serialize;

use crate::error::GameError;
use crate::pgn::RawGame;
use crate::position::{self, PositionFeatures};

pub const SCHEMA_VERSION: u32 = 1;
pub const STANDARD_START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    White,
    Black,
}

impl From<Color> for Side {
    fn from(color: Color) -> Self {
        match color {
            Color::White => Self::White,
            Color::Black => Self::Black,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Castle {
    Short,
    Long,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TerminationKind {
    Checkmate,
    Stalemate,
    ThreefoldRepetition,
    FivefoldRepetition,
    FiftyMoveRule,
    InsufficientMaterial,
    /// A result was recorded (resignation, timeout, agreement); see the Termination tag.
    Declared,
    Unterminated,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeControl {
    /// `None` for correspondence ("1/86400") controls.
    pub base_seconds: Option<u32>,
    pub increment_seconds: Option<u32>,
    pub seconds_per_move: Option<u32>,
    pub raw: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ply {
    /// 1-based half-move index.
    pub ply: u32,
    pub color: Side,
    /// Canonical SAN regenerated from the legal move.
    pub san: String,
    /// Standard UCI (castling as king two squares).
    pub uci: String,
    pub piece: char,
    pub capture: Option<char>,
    pub check: bool,
    pub mate: bool,
    pub castle: Option<Castle>,
    pub promotion: Option<char>,
    pub en_passant: bool,
    /// Normalized FEN after the move.
    pub fen: String,
    /// Position key after the move (see [`position::position_key`]).
    pub position_key: String,
    /// Remaining clock after the move in ms. `None` when the PGN has no clock.
    pub clock_ms: Option<u64>,
    pub nags: Vec<u8>,
    pub comment: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub features: Option<PositionFeatures>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub schema_version: u32,
    pub kind: &'static str,
    /// 0-based position of the game in the input file.
    pub index: usize,
    pub tags: BTreeMap<String, String>,
    pub variant: &'static str,
    pub initial_fen: String,
    pub initial_position_key: String,
    pub result: String,
    pub termination: TerminationKind,
    /// Plies at which a position occurred for the third time.
    pub repetition_plies: Vec<u32>,
    pub time_control: Option<TimeControl>,
    pub warnings: Vec<String>,
    pub plies: Vec<Ply>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub initial_features: Option<PositionFeatures>,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct BuildOptions {
    pub features: bool,
}

const STANDARD_VARIANTS: [&str; 4] = ["standard", "chess", "normal", "from position"];

/// Detects the variant from the tags. Anything that is not standard chess is
/// rejected explicitly, never reconstructed approximately.
fn check_variant(raw: &RawGame) -> Result<(), GameError> {
    if let Some(variant) = raw.tag("Variant") {
        let lowered = variant.trim().to_ascii_lowercase();
        if !STANDARD_VARIANTS.contains(&lowered.as_str()) {
            return Err(GameError::UnsupportedVariant {
                variant: variant.to_owned(),
            });
        }
    }
    Ok(())
}

fn initial_board(raw: &RawGame) -> Result<Board, GameError> {
    let setup = raw.tag("SetUp").is_some_and(|value| value.trim() == "1");
    match raw.tag("FEN") {
        Some(fen) if setup || raw.tag("SetUp").is_none() => Board::from_fen(fen.trim(), false)
            .map_err(|error| GameError::InvalidFen {
                detail: error.to_string(),
            }),
        _ => Ok(Board::default()),
    }
}

pub fn parse_time_control(raw: &str) -> Option<TimeControl> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "-" || trimmed == "?" {
        return None;
    }
    if let Some((_, per_move)) = trimmed.split_once('/') {
        return Some(TimeControl {
            base_seconds: None,
            increment_seconds: None,
            seconds_per_move: per_move.parse().ok(),
            raw: trimmed.to_owned(),
        });
    }
    let (base, increment) = match trimmed.split_once('+') {
        Some((base, increment)) => (base, Some(increment)),
        None => (trimmed, None),
    };
    let base_seconds = base.parse().ok()?;
    let increment_seconds = match increment {
        Some(value) => Some(value.parse().ok()?),
        None => Some(0),
    };
    Some(TimeControl {
        base_seconds: Some(base_seconds),
        increment_seconds,
        seconds_per_move: None,
        raw: trimmed.to_owned(),
    })
}

fn normalize_san(san: &str) -> String {
    let mut text = san.trim().to_owned();
    if let Some(stripped) = text.strip_suffix("e.p.") {
        text = stripped.to_owned();
    }
    if text.starts_with("0-0") {
        text = text.replace('0', "O");
    }
    text
}

fn piece_char(piece: Piece) -> char {
    match piece {
        Piece::Pawn => 'p',
        Piece::Knight => 'n',
        Piece::Bishop => 'b',
        Piece::Rook => 'r',
        Piece::Queen => 'q',
        Piece::King => 'k',
    }
}

struct MoveFacts {
    piece: Piece,
    capture: Option<Piece>,
    castle: Option<Castle>,
    en_passant: bool,
}

fn move_facts(board: &Board, mv: Move) -> Option<MoveFacts> {
    let piece = board.piece_on(mv.from)?;
    let mover = board.side_to_move();
    let target_color = board.color_on(mv.to);
    let castle = (piece == Piece::King && target_color == Some(mover)).then(|| {
        if mv.to.file() > mv.from.file() {
            Castle::Short
        } else {
            Castle::Long
        }
    });
    let en_passant =
        piece == Piece::Pawn && mv.from.file() != mv.to.file() && board.piece_on(mv.to).is_none();
    let capture = if en_passant {
        Some(Piece::Pawn)
    } else if target_color == Some(!mover) {
        board.piece_on(mv.to)
    } else {
        None
    };
    Some(MoveFacts {
        piece,
        capture,
        castle,
        en_passant,
    })
}

/// Rebuilds a parsed game move by move, rejecting the first illegal move.
pub fn build_game(raw: &RawGame, index: usize, options: BuildOptions) -> Result<Game, GameError> {
    check_variant(raw)?;
    let mut board = initial_board(raw)?;
    let initial_fen = position::normalized_fen(&board);
    let initial_position_key = position::position_key(&board);
    let initial_features = options.features.then(|| position::features(&board));

    let mut seen: HashMap<String, u32> = HashMap::new();
    seen.insert(initial_position_key.clone(), 1);
    let mut repetition_plies = Vec::new();
    let mut plies = Vec::with_capacity(raw.moves.len());
    let mut warnings = Vec::new();

    for (offset, raw_move) in raw.moves.iter().enumerate() {
        let ply = u32::try_from(offset + 1).unwrap_or(u32::MAX);
        let illegal = || GameError::IllegalMove {
            ply,
            san: raw_move.san.clone(),
        };
        if board.status() != GameStatus::Ongoing && board.halfmove_clock() < 100 {
            // A move after checkmate or stalemate.
            return Err(illegal());
        }
        let mv =
            util::parse_san_move(&board, &normalize_san(&raw_move.san)).map_err(|_| illegal())?;
        let facts = move_facts(&board, mv).ok_or_else(illegal)?;
        let san = util::display_san_move(&board, mv).to_string();
        let uci = util::display_uci_move(&board, mv).to_string();
        let color = board.side_to_move();
        board.try_play(mv).map_err(|_| illegal())?;

        let key = position::position_key(&board);
        let count = seen.entry(key.clone()).or_insert(0);
        *count += 1;
        if *count == 3 {
            repetition_plies.push(ply);
        }

        let check = !board.checkers().is_empty();
        let mate = check && board.status() == GameStatus::Won;
        plies.push(Ply {
            ply,
            color: color.into(),
            san,
            uci,
            piece: piece_char(facts.piece),
            capture: facts.capture.map(piece_char),
            check,
            mate,
            castle: facts.castle,
            promotion: mv.promotion.map(piece_char),
            en_passant: facts.en_passant,
            fen: position::normalized_fen(&board),
            position_key: key,
            clock_ms: raw_move.clock_ms,
            nags: raw_move.nags.clone(),
            comment: raw_move.comment.clone(),
            features: options.features.then(|| position::features(&board)),
        });
    }

    let final_key = plies
        .last()
        .map_or(initial_position_key.as_str(), |p| p.position_key.as_str());
    let final_repetitions = seen.get(final_key).copied().unwrap_or(1);
    let recorded = raw
        .result
        .clone()
        .or_else(|| raw.tag("Result").map(str::to_owned))
        .unwrap_or_else(|| "*".to_owned());

    let termination = match board.status() {
        GameStatus::Won => TerminationKind::Checkmate,
        GameStatus::Drawn if !board.generate_moves(|_| true) => TerminationKind::Stalemate,
        _ if final_repetitions >= 5 => TerminationKind::FivefoldRepetition,
        _ if position::insufficient_material(&board) => TerminationKind::InsufficientMaterial,
        GameStatus::Drawn if recorded == "1/2-1/2" => TerminationKind::FiftyMoveRule,
        _ if recorded == "1/2-1/2" && final_repetitions >= 3 => {
            TerminationKind::ThreefoldRepetition
        }
        _ if recorded == "*" => TerminationKind::Unterminated,
        _ => TerminationKind::Declared,
    };

    let expected = match termination {
        TerminationKind::Checkmate => Some(match board.side_to_move() {
            Color::White => "0-1",
            Color::Black => "1-0",
        }),
        TerminationKind::Stalemate
        | TerminationKind::FivefoldRepetition
        | TerminationKind::InsufficientMaterial
        | TerminationKind::FiftyMoveRule
        | TerminationKind::ThreefoldRepetition => Some("1/2-1/2"),
        TerminationKind::Declared | TerminationKind::Unterminated => None,
    };
    if let Some(expected) = expected
        && recorded != expected
    {
        warnings.push(format!("RESULT_MISMATCH:{recorded}->{expected}"));
    }
    if let Some(tag_result) = raw.tag("Result")
        && raw
            .result
            .as_deref()
            .is_some_and(|movetext| movetext != tag_result)
    {
        warnings.push("RESULT_TAG_DIFFERS_FROM_MOVETEXT".to_owned());
    }

    let time_control = raw.tag("TimeControl").and_then(parse_time_control);
    let mut tags = BTreeMap::new();
    for (key, value) in &raw.tags {
        tags.insert(key.clone(), value.clone());
    }

    Ok(Game {
        schema_version: SCHEMA_VERSION,
        kind: "game",
        index,
        tags,
        variant: "standard",
        initial_fen,
        initial_position_key,
        result: recorded,
        termination,
        repetition_plies,
        time_control,
        warnings,
        plies,
        initial_features,
    })
}

/// Board at a given ply (0 = initial position) by replaying UCI moves.
pub fn board_from_fen(fen: &str) -> Result<Board, GameError> {
    Board::from_fen(fen, false).map_err(|error| GameError::InvalidFen {
        detail: error.to_string(),
    })
}
