//! PGN tokenizer and parser (export format and the usual relaxations).
//!
//! The parser is syntactic only: it splits a multi-game file into chunks, then
//! turns each chunk into tags plus a mainline of SAN tokens with their comments,
//! NAGs and `[%clk]` clocks. Variations are skipped. Legality is checked later by
//! [`crate::game`]. Malformed input returns [`GameError::Malformed`] for that game
//! only; the other games of the file are unaffected.

use crate::error::GameError;

/// One mainline move as written in the PGN.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawMove {
    pub san: String,
    pub nags: Vec<u8>,
    pub comment: Option<String>,
    /// Remaining clock after the move, from a `[%clk h:mm:ss(.f)]` command.
    pub clock_ms: Option<u64>,
}

/// One game before legal reconstruction.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct RawGame {
    pub tags: Vec<(String, String)>,
    pub moves: Vec<RawMove>,
    /// Game termination marker found in the movetext (`1-0`, `0-1`, `1/2-1/2`, `*`).
    pub result: Option<String>,
    /// 1-based line of the first character of the game in the source file.
    pub line: usize,
}

impl RawGame {
    pub fn tag(&self, name: &str) -> Option<&str> {
        self.tags
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

/// A game chunk: its starting line and text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Chunk<'a> {
    pub line: usize,
    pub text: &'a str,
}

/// Splits a PGN file into game chunks. A new game starts at a line beginning with
/// `[` (outside a comment) once the current game already has movetext.
pub fn split_games(input: &str) -> Vec<Chunk<'_>> {
    let mut chunks = Vec::new();
    let mut start = 0usize;
    let mut start_line = 1usize;
    let mut line = 1usize;
    let mut in_brace = false;
    let mut in_tag = false;
    let mut in_quote = false;
    let mut escaped = false;
    let mut seen_movetext = false;
    let mut seen_content = false;
    let mut at_line_start = true;
    let mut skip_line = false;

    for (index, ch) in input.char_indices() {
        if ch == '\n' {
            line += 1;
            at_line_start = true;
            skip_line = false;
            in_tag = false;
            continue;
        }
        if skip_line {
            continue;
        }
        if in_brace {
            if ch == '}' {
                in_brace = false;
            }
            at_line_start = false;
            continue;
        }
        if at_line_start && ch == '%' {
            skip_line = true;
            continue;
        }
        if ch.is_whitespace() {
            continue;
        }
        let line_start = at_line_start;
        at_line_start = false;
        if in_tag {
            if escaped {
                escaped = false;
            } else if in_quote && ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_quote = !in_quote;
            } else if ch == ']' && !in_quote {
                in_tag = false;
            }
            continue;
        }
        match ch {
            '[' if line_start => {
                if seen_movetext {
                    chunks.push(Chunk {
                        line: start_line,
                        text: &input[start..index],
                    });
                    seen_movetext = false;
                    start = index;
                    start_line = line;
                }
                if !seen_content {
                    start = index;
                    start_line = line;
                }
                seen_content = true;
                in_tag = true;
                in_quote = false;
            }
            '{' => {
                in_brace = true;
                seen_movetext = true;
                if !seen_content {
                    start = index;
                    start_line = line;
                }
                seen_content = true;
            }
            ';' => {
                skip_line = true;
            }
            _ => {
                if !seen_content {
                    start = index;
                    start_line = line;
                }
                seen_content = true;
                seen_movetext = true;
            }
        }
    }
    if seen_content {
        let text = &input[start..];
        if !text.trim().is_empty() {
            chunks.push(Chunk {
                line: start_line,
                text,
            });
        }
    }
    chunks
}

/// Parses every game of a PGN file. One result per game chunk, in file order.
pub fn parse_pgn(input: &str) -> Vec<Result<RawGame, GameError>> {
    split_games(input).into_iter().map(parse_chunk).collect()
}

struct Cursor<'a> {
    chars: std::iter::Peekable<std::str::CharIndices<'a>>,
    text: &'a str,
    line: usize,
}

impl<'a> Cursor<'a> {
    fn new(text: &'a str, line: usize) -> Self {
        Self {
            chars: text.char_indices().peekable(),
            text,
            line,
        }
    }

    fn peek(&mut self) -> Option<char> {
        self.chars.peek().map(|&(_, ch)| ch)
    }

    fn bump(&mut self) -> Option<char> {
        let (_, ch) = self.chars.next()?;
        if ch == '\n' {
            self.line += 1;
        }
        Some(ch)
    }

    fn offset(&mut self) -> usize {
        self.chars
            .peek()
            .map_or(self.text.len(), |&(index, _)| index)
    }

    fn malformed(&self, detail: impl Into<String>) -> GameError {
        GameError::Malformed {
            line: self.line,
            detail: detail.into(),
        }
    }

    fn skip_whitespace(&mut self) {
        while self.peek().is_some_and(char::is_whitespace) {
            self.bump();
        }
    }

    fn skip_line(&mut self) {
        while let Some(ch) = self.bump() {
            if ch == '\n' {
                break;
            }
        }
    }
}

fn is_symbol_char(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || matches!(ch, '_' | '+' | '#' | '=' | ':' | '-' | '/' | '.')
}

fn parse_chunk(chunk: Chunk<'_>) -> Result<RawGame, GameError> {
    let mut cursor = Cursor::new(chunk.text, chunk.line);
    let mut game = RawGame {
        line: chunk.line,
        ..RawGame::default()
    };
    let mut variation_depth = 0usize;
    let mut at_line_start = true;

    loop {
        // Track line starts for `%` escapes.
        while let Some(ch) = cursor.peek() {
            if ch == '\n' {
                at_line_start = true;
                cursor.bump();
            } else if ch.is_whitespace() {
                cursor.bump();
            } else {
                break;
            }
        }
        let Some(ch) = cursor.peek() else { break };
        let line_start = at_line_start;
        at_line_start = false;

        match ch {
            '%' if line_start => cursor.skip_line(),
            ';' => {
                let start = cursor.offset();
                cursor.skip_line();
                let end = cursor.offset();
                if variation_depth == 0 {
                    attach_comment(&mut game, chunk.text[start + 1..end].trim());
                }
                at_line_start = true;
            }
            '{' => {
                cursor.bump();
                let start = cursor.offset();
                let mut closed = false;
                while let Some(inner) = cursor.bump() {
                    if inner == '}' {
                        closed = true;
                        break;
                    }
                }
                if !closed {
                    return Err(cursor.malformed("unterminated comment"));
                }
                let end = cursor.offset().saturating_sub(1);
                if variation_depth == 0 {
                    attach_comment(&mut game, chunk.text[start..end].trim());
                }
            }
            '[' => {
                if !game.moves.is_empty() || variation_depth > 0 {
                    return Err(cursor.malformed("tag pair inside movetext"));
                }
                let tag = parse_tag(&mut cursor)?;
                game.tags.push(tag);
            }
            '(' => {
                cursor.bump();
                variation_depth += 1;
            }
            ')' => {
                cursor.bump();
                if variation_depth == 0 {
                    return Err(cursor.malformed("unbalanced ')'"));
                }
                variation_depth -= 1;
            }
            '$' => {
                cursor.bump();
                let start = cursor.offset();
                while cursor.peek().is_some_and(|c| c.is_ascii_digit()) {
                    cursor.bump();
                }
                let end = cursor.offset();
                let nag: u8 = chunk.text[start..end]
                    .parse()
                    .map_err(|_| cursor.malformed("invalid NAG"))?;
                if variation_depth == 0 {
                    push_nag(&mut game, nag, &cursor)?;
                }
            }
            '!' | '?' => {
                let start = cursor.offset();
                while cursor.peek().is_some_and(|c| c == '!' || c == '?') {
                    cursor.bump();
                }
                let end = cursor.offset();
                let nag = suffix_to_nag(&chunk.text[start..end])
                    .ok_or_else(|| cursor.malformed("invalid move suffix"))?;
                if variation_depth == 0 {
                    push_nag(&mut game, nag, &cursor)?;
                }
            }
            '*' => {
                cursor.bump();
                if variation_depth == 0 {
                    game.result = Some("*".to_owned());
                    break;
                }
            }
            c if is_symbol_char(c) => {
                let start = cursor.offset();
                while cursor.peek().is_some_and(is_symbol_char) {
                    cursor.bump();
                }
                let end = cursor.offset();
                let mut token = &chunk.text[start..end];
                // Annotation suffix glued to the move ("e4!?"): handled on the next loop turn.
                if matches!(token, "1-0" | "0-1" | "1/2-1/2") {
                    if variation_depth == 0 {
                        game.result = Some(token.to_owned());
                        break;
                    }
                    continue;
                }
                // Move numbers: "12." "12..." or a number glued to a move ("12.e4").
                let digits = token.chars().take_while(char::is_ascii_digit).count();
                // "0-0" and "0-0-0" are a common castling spelling, not move numbers.
                if digits > 0 && !token.starts_with("0-0") {
                    let rest = &token[digits..];
                    let dots = rest.chars().take_while(|&c| c == '.').count();
                    if dots == 0 && !rest.is_empty() {
                        return Err(cursor.malformed(format!("unexpected token {token:?}")));
                    }
                    token = &rest[dots..];
                    if token.is_empty() {
                        continue;
                    }
                }
                // "exd6 e.p." spelled with a space: the marker belongs to the previous move.
                if token == "e.p." {
                    continue;
                }
                if variation_depth == 0 {
                    if token == "--" || token == "Z0" {
                        return Err(cursor.malformed("null move is not supported"));
                    }
                    game.moves.push(RawMove {
                        san: token.to_owned(),
                        nags: Vec::new(),
                        comment: None,
                        clock_ms: None,
                    });
                }
            }
            other => {
                return Err(cursor.malformed(format!("unexpected character {other:?}")));
            }
        }
    }

    if variation_depth > 0 {
        return Err(cursor.malformed("unterminated variation"));
    }
    cursor.skip_whitespace();
    if game.tags.is_empty() && game.moves.is_empty() {
        return Err(GameError::Empty);
    }
    Ok(game)
}

fn parse_tag(cursor: &mut Cursor<'_>) -> Result<(String, String), GameError> {
    cursor.bump(); // '['
    cursor.skip_whitespace();
    let mut name = String::new();
    while let Some(ch) = cursor.peek() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            name.push(ch);
            cursor.bump();
        } else {
            break;
        }
    }
    if name.is_empty() {
        return Err(cursor.malformed("tag without a name"));
    }
    cursor.skip_whitespace();
    if cursor.bump() != Some('"') {
        return Err(cursor.malformed(format!("tag {name} without a quoted value")));
    }
    let mut value = String::new();
    loop {
        match cursor.bump() {
            Some('\\') => match cursor.bump() {
                Some(escaped @ ('"' | '\\')) => value.push(escaped),
                Some(other) => {
                    value.push('\\');
                    value.push(other);
                }
                None => return Err(cursor.malformed("unterminated tag value")),
            },
            Some('"') => break,
            Some('\n') | None => return Err(cursor.malformed("unterminated tag value")),
            Some(ch) => value.push(ch),
        }
    }
    cursor.skip_whitespace();
    if cursor.bump() != Some(']') {
        return Err(cursor.malformed(format!("tag {name} is not closed")));
    }
    Ok((name, value))
}

fn suffix_to_nag(suffix: &str) -> Option<u8> {
    match suffix {
        "!" => Some(1),
        "?" => Some(2),
        "!!" => Some(3),
        "??" => Some(4),
        "!?" => Some(5),
        "?!" => Some(6),
        _ => None,
    }
}

fn push_nag(game: &mut RawGame, nag: u8, cursor: &Cursor<'_>) -> Result<(), GameError> {
    match game.moves.last_mut() {
        Some(last) => {
            if !last.nags.contains(&nag) {
                last.nags.push(nag);
            }
            Ok(())
        }
        None => Err(cursor.malformed("annotation before the first move")),
    }
}

fn attach_comment(game: &mut RawGame, text: &str) {
    let Some(last) = game.moves.last_mut() else {
        // A comment before the first move carries no clock for any move.
        return;
    };
    if let Some(clock) = parse_clock_command(text) {
        last.clock_ms = Some(clock);
    }
    let visible = strip_commands(text);
    if !visible.is_empty() {
        last.comment = Some(match last.comment.take() {
            Some(previous) => format!("{previous} {visible}"),
            None => visible,
        });
    }
}

/// Extracts `[%clk h:mm:ss]`, `[%clk h:mm:ss.f]` or `[%clk m:ss]` as milliseconds.
pub fn parse_clock_command(comment: &str) -> Option<u64> {
    let start = comment.find("[%clk")?;
    let rest = &comment[start + 5..];
    let end = rest.find(']')?;
    parse_clock_value(rest[..end].trim())
}

/// Parses `h:mm:ss(.fff)` or `m:ss(.fff)` into milliseconds.
pub fn parse_clock_value(value: &str) -> Option<u64> {
    let mut parts = value.split(':').collect::<Vec<_>>();
    if parts.is_empty() || parts.len() > 3 {
        return None;
    }
    let seconds_part = parts.pop()?;
    let (whole, fraction) = match seconds_part.split_once('.') {
        Some((whole, fraction)) => (whole, fraction),
        None => (seconds_part, ""),
    };
    let seconds: u64 = whole.parse().ok()?;
    if seconds >= 60 && !parts.is_empty() {
        return None;
    }
    let mut millis = 0u64;
    if !fraction.is_empty() {
        if fraction.len() > 3 || !fraction.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let padded = format!("{fraction:0<3}");
        millis = padded.parse().ok()?;
    }
    let mut total_seconds = seconds;
    let mut multiplier = 60u64;
    while let Some(part) = parts.pop() {
        let value: u64 = part.parse().ok()?;
        total_seconds = total_seconds.checked_add(value.checked_mul(multiplier)?)?;
        multiplier = multiplier.checked_mul(60)?;
    }
    total_seconds.checked_mul(1000)?.checked_add(millis)
}

fn strip_commands(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("[%") {
        out.push_str(&rest[..start]);
        match rest[start..].find(']') {
            Some(end) => rest = &rest[start + end + 1..],
            None => {
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_clock_formats() {
        assert_eq!(parse_clock_value("0:02:59.9"), Some(179_900));
        assert_eq!(parse_clock_value("1:00:00"), Some(3_600_000));
        assert_eq!(parse_clock_value("2:05"), Some(125_000));
        assert_eq!(parse_clock_value("0:00:00.05"), Some(50));
        assert_eq!(parse_clock_value("x:00"), None);
        assert_eq!(parse_clock_value("0:75"), None);
        assert_eq!(parse_clock_command("{[%clk 0:00:10.1]}"), Some(10_100));
        assert_eq!(parse_clock_command("no clock"), None);
    }

    #[test]
    fn splits_multi_game_files() {
        let input = "[Event \"a\"]\n\n1. e4 e5 1-0\n\n[Event \"b\"]\n1. d4 { [x] } d5 0-1\n";
        let chunks = split_games(input);
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[1].line, 5);
    }

    #[test]
    fn skips_variations_and_reads_nags() {
        let games = parse_pgn("1. e4 (1. d4 d5 (1... Nf6)) e5!? $14 2. Nf3 {[%clk 0:01:00]} *");
        let game = games[0].as_ref().expect("valid game");
        let sans: Vec<_> = game.moves.iter().map(|m| m.san.as_str()).collect();
        assert_eq!(sans, ["e4", "e5", "Nf3"]);
        assert_eq!(game.moves[1].nags, vec![5, 14]);
        assert_eq!(game.moves[2].clock_ms, Some(60_000));
        assert_eq!(game.result.as_deref(), Some("*"));
    }

    #[test]
    fn reports_malformed_input() {
        let games = parse_pgn("[Event \"x\"]\n1. e4 { never closed");
        assert!(matches!(games[0], Err(GameError::Malformed { .. })));
        let games = parse_pgn("[Event \"x]\n1. e4 *");
        assert!(matches!(games[0], Err(GameError::Malformed { .. })));
        let games = parse_pgn("1. e4 ) *");
        assert!(matches!(games[0], Err(GameError::Malformed { .. })));
    }
}
