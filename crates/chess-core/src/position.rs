//! Normalized position keys and static position features.
//!
//! The position key is the first four FEN fields (placement, side to move,
//! castling rights, en passant square). The en passant square is kept only when
//! an en passant capture is legal, so two move orders that reach the same
//! position share one key (FIDE identity, transposition-aware). Move counters
//! are excluded.

use cozy_chess::{
    BitBoard, Board, Color, File, Piece, Rank, Square, get_bishop_moves, get_king_moves,
    get_knight_moves, get_pawn_attacks, get_rook_moves,
};
use serde::Serialize;

/// Legal en passant target square, if any.
pub fn legal_en_passant(board: &Board) -> Option<Square> {
    let file = board.en_passant()?;
    let stm = board.side_to_move();
    let target = Square::new(file, Rank::Sixth.relative_to(stm));
    let pawns = board.colored_pieces(stm, Piece::Pawn);
    let mut legal = false;
    board.generate_moves_for(pawns, |moves| {
        if moves.to.has(target) {
            legal = true;
        }
        legal
    });
    legal.then_some(target)
}

/// Normalized, transposition-aware key (four FEN fields).
pub fn position_key(board: &Board) -> String {
    let fen = board.to_string();
    let mut fields = fen.split_whitespace();
    let placement = fields.next().unwrap_or_default();
    let stm = fields.next().unwrap_or_default();
    let castling = fields.next().unwrap_or("-");
    let ep = legal_en_passant(board).map_or_else(|| "-".to_owned(), |sq| sq.to_string());
    format!("{placement} {stm} {castling} {ep}")
}

/// Full FEN with the en passant field normalized like [`position_key`].
pub fn normalized_fen(board: &Board) -> String {
    format!(
        "{} {} {}",
        position_key(board),
        board.halfmove_clock(),
        board.fullmove_number()
    )
}

pub fn piece_value(piece: Piece) -> u32 {
    match piece {
        Piece::Pawn => 1,
        Piece::Knight | Piece::Bishop => 3,
        Piece::Rook => 5,
        Piece::Queen => 9,
        Piece::King => 0,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SideFeatures {
    /// Material in pawn units (P=1, N=B=3, R=5, Q=9).
    pub material: u32,
    /// Legal moves for this side; `None` when it cannot be measured (the
    /// opponent is to move while this side gives check).
    pub mobility: Option<u32>,
    /// Own pawns on the three files around the king, one or two ranks ahead.
    pub king_shield: u32,
    /// Enemy pieces attacking the king or a square next to it.
    pub king_attackers: u32,
    /// Files around the king without an own pawn.
    pub king_open_files: u32,
    pub passed_pawns: u32,
    pub isolated_pawns: u32,
    pub doubled_pawns: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionFeatures {
    /// Non-pawn material phase: 24 = all pieces, 0 = bare kings and pawns.
    pub phase: u32,
    pub in_check: bool,
    pub white: SideFeatures,
    pub black: SideFeatures,
}

fn attacks(board: &Board, piece: Piece, square: Square, color: Color) -> BitBoard {
    let blockers = board.occupied();
    match piece {
        Piece::Pawn => get_pawn_attacks(square, color),
        Piece::Knight => get_knight_moves(square),
        Piece::Bishop => get_bishop_moves(square, blockers),
        Piece::Rook => get_rook_moves(square, blockers),
        Piece::Queen => get_bishop_moves(square, blockers) | get_rook_moves(square, blockers),
        Piece::King => get_king_moves(square),
    }
}

fn count_legal_moves(board: &Board) -> u32 {
    let mut count = 0u32;
    board.generate_moves(|moves| {
        count += moves.len() as u32;
        false
    });
    count
}

fn file_mask_around(file: File) -> BitBoard {
    file.bitboard() | file.adjacent()
}

/// Ranks strictly ahead of `rank` from `color`'s point of view.
fn ranks_ahead(rank: Rank, color: Color) -> BitBoard {
    let mut mask = BitBoard::EMPTY;
    for index in 0..8usize {
        let candidate = Rank::index(index);
        let ahead = match color {
            Color::White => index > rank as usize,
            Color::Black => index < rank as usize,
        };
        if ahead {
            mask |= candidate.bitboard();
        }
    }
    mask
}

fn side_features(board: &Board, color: Color) -> SideFeatures {
    let own = board.colors(color);
    let enemy = board.colors(!color);
    let material = Piece::ALL
        .iter()
        .map(|&piece| (board.pieces(piece) & own).len() * piece_value(piece))
        .sum();

    let mobility = if board.side_to_move() == color {
        Some(count_legal_moves(board))
    } else {
        board.null_move().map(|after| count_legal_moves(&after))
    };

    let king = board.king(color);
    let own_pawns = board.colored_pieces(color, Piece::Pawn);
    let enemy_pawns = board.colored_pieces(!color, Piece::Pawn);

    let around = file_mask_around(king.file());
    let near_ranks = ranks_ahead(king.rank(), color)
        & !ranks_ahead(
            Rank::index(match color {
                Color::White => (king.rank() as usize + 2).min(7),
                Color::Black => (king.rank() as usize).saturating_sub(2),
            }),
            color,
        );
    let king_shield = (own_pawns & around & near_ranks).len();

    let zone = get_king_moves(king) | king.bitboard();
    let mut king_attackers = 0u32;
    for square in enemy {
        if let Some(piece) = board.piece_on(square)
            && piece != Piece::King
            && !(attacks(board, piece, square, !color) & zone).is_empty()
        {
            king_attackers += 1;
        }
    }

    let king_open_files = (0..8usize)
        .map(File::index)
        .filter(|file| around.has(Square::new(*file, Rank::First)))
        .filter(|file| (file.bitboard() & own_pawns).is_empty())
        .count() as u32;

    let mut passed_pawns = 0u32;
    let mut isolated_pawns = 0u32;
    for pawn in own_pawns {
        let front = file_mask_around(pawn.file()) & ranks_ahead(pawn.rank(), color);
        if (front & enemy_pawns).is_empty() {
            passed_pawns += 1;
        }
        if (pawn.file().adjacent() & own_pawns).is_empty() {
            isolated_pawns += 1;
        }
    }
    let doubled_pawns = (0..8usize)
        .map(|index| (File::index(index).bitboard() & own_pawns).len())
        .map(|count| count.saturating_sub(1))
        .sum();

    SideFeatures {
        material,
        mobility,
        king_shield,
        king_attackers,
        king_open_files,
        passed_pawns,
        isolated_pawns,
        doubled_pawns,
    }
}

pub fn features(board: &Board) -> PositionFeatures {
    let minor = (board.pieces(Piece::Knight) | board.pieces(Piece::Bishop)).len();
    let rooks = board.pieces(Piece::Rook).len();
    let queens = board.pieces(Piece::Queen).len();
    PositionFeatures {
        phase: (minor + rooks * 2 + queens * 4).min(24),
        in_check: !board.checkers().is_empty(),
        white: side_features(board, Color::White),
        black: side_features(board, Color::Black),
    }
}

/// Dead positions by insufficient material (FIDE): K v K, K+minor v K, and
/// K+B v K+B with bishops on the same colour.
pub fn insufficient_material(board: &Board) -> bool {
    let heavy = board.pieces(Piece::Pawn) | board.pieces(Piece::Rook) | board.pieces(Piece::Queen);
    if !heavy.is_empty() {
        return false;
    }
    let knights = board.pieces(Piece::Knight);
    let bishops = board.pieces(Piece::Bishop);
    let minors = (knights | bishops).len();
    if minors <= 1 {
        return true;
    }
    if !knights.is_empty() {
        return false;
    }
    let dark = bishops
        .into_iter()
        .filter(|sq| (sq.file() as usize + sq.rank() as usize).is_multiple_of(2))
        .count();
    dark == 0 || dark == bishops.len() as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    fn board(fen: &str) -> Board {
        Board::from_fen(fen, false).expect("valid test FEN")
    }

    #[test]
    fn drops_illegal_en_passant_square() {
        let b = board("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1");
        assert_eq!(
            position_key(&b),
            "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -"
        );
        let b = board("rnbqkb1r/ppp1pppp/5n2/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3");
        assert!(position_key(&b).ends_with(" d6"));
    }

    #[test]
    fn pawn_structure_counts() {
        // White: doubled c-pawns, isolated a-pawn, passed d-pawn.
        let b = board("4k3/8/8/3P4/8/2P5/P1P5/4K3 w - - 0 1");
        let f = features(&b);
        assert_eq!(f.white.doubled_pawns, 1);
        assert_eq!(f.white.isolated_pawns, 1);
        assert_eq!(f.white.passed_pawns, 4);
        assert_eq!(f.white.material, 4);
        assert_eq!(f.phase, 0);
    }

    #[test]
    fn startpos_features() {
        let f = features(&Board::default());
        assert_eq!(f.phase, 24);
        assert_eq!(f.white.mobility, Some(20));
        assert_eq!(f.black.mobility, Some(20));
        assert_eq!(f.white.king_shield, 3);
        assert_eq!(f.white.material, 39);
    }

    #[test]
    fn insufficient_material_cases() {
        assert!(insufficient_material(&board(
            "8/8/8/4k3/8/8/8/4K3 w - - 0 1"
        )));
        assert!(insufficient_material(&board(
            "8/8/8/4k3/8/8/8/2B1K3 w - - 0 1"
        )));
        assert!(!insufficient_material(&board(
            "8/8/8/4k3/8/8/8/2BBK3 w - - 0 1"
        )));
        assert!(!insufficient_material(&board(
            "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1"
        )));
    }
}
