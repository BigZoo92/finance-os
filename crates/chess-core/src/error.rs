//! Domain errors. Each variant maps to a stable contract code (`contracts/chess-*.schema.json`).

use thiserror::Error;

/// Errors raised while turning PGN text into a validated game.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum GameError {
    #[error("malformed PGN at line {line}: {detail}")]
    Malformed { line: usize, detail: String },
    #[error("unsupported variant: {variant}")]
    UnsupportedVariant { variant: String },
    #[error("invalid FEN tag: {detail}")]
    InvalidFen { detail: String },
    #[error("illegal move {san:?} at ply {ply}")]
    IllegalMove { ply: u32, san: String },
    #[error("empty game")]
    Empty,
}

impl GameError {
    /// Stable machine code used in JSON error lines.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Malformed { .. } => "MALFORMED_PGN",
            Self::UnsupportedVariant { .. } => "UNSUPPORTED_VARIANT",
            Self::InvalidFen { .. } => "INVALID_FEN",
            Self::IllegalMove { .. } => "ILLEGAL_MOVE",
            Self::Empty => "EMPTY_GAME",
        }
    }

    pub fn ply(&self) -> Option<u32> {
        match self {
            Self::IllegalMove { ply, .. } => Some(*ply),
            _ => None,
        }
    }
}

/// Errors raised by the UCI engine driver.
#[derive(Debug, Error)]
pub enum EngineError {
    #[error("engine could not be started: {0}")]
    Spawn(#[source] std::io::Error),
    #[error("engine I/O failed: {0}")]
    Io(#[source] std::io::Error),
    #[error("engine did not answer {expected:?} within {timeout_ms} ms")]
    Timeout {
        expected: &'static str,
        timeout_ms: u64,
    },
    #[error("engine exited unexpectedly")]
    Exited,
    #[error("engine protocol violation: {0}")]
    Protocol(String),
    #[error("invalid position for analysis: {0}")]
    InvalidPosition(String),
}

impl EngineError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Spawn(_) => "ENGINE_SPAWN_FAILED",
            Self::Io(_) => "ENGINE_IO",
            Self::Timeout { .. } => "ENGINE_TIMEOUT",
            Self::Exited => "ENGINE_EXITED",
            Self::Protocol(_) => "ENGINE_PROTOCOL",
            Self::InvalidPosition(_) => "INVALID_POSITION",
        }
    }

    /// A timeout or a crash may succeed on a fresh engine process; a protocol or
    /// position error will not.
    pub fn retryable(&self) -> bool {
        matches!(self, Self::Timeout { .. } | Self::Exited | Self::Io(_))
    }
}
