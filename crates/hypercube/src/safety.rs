//! HARD SAFETY lane: exact checks in i128 cents. Integers only — no float
//! appears in this module (enforced by the clippy lints below; run
//! `cargo clippy`). Amounts travel as decimal integer strings so no JSON
//! number ever passes through a binary float.
//!
//! Per candidate:
//! - CASH_EXCEEDED: Σ buy amounts + Σ fees of an account ≤ its settled cash
//!   (sale proceeds are not counted: conservative, they may not be settled);
//! - NEGATIVE_POSITION: holding before + buys − sells ≥ 0 per (account, instrument);
//! - CAPITAL_ENVELOPE_EXCEEDED: Σ buy amounts over all accounts ≤ the envelope;
//! - INVALID_AMOUNT / INVALID_ACCOUNT / ARITHMETIC_OVERFLOW: malformed orders
//!   are violations, never silently ignored; overflow is detected, never wraps.
#![deny(
    clippy::float_arithmetic,
    clippy::float_cmp,
    clippy::cast_precision_loss,
    clippy::as_conversions
)]

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyInput {
    /// Settled cash available per account, in cents.
    pub available_cash_cents: Vec<String>,
    /// Upper bound on gross buys across all accounts, in cents.
    pub capital_envelope_cents: String,
    #[serde(default)]
    pub holdings_before: Vec<HoldingCents>,
    pub candidates: Vec<SafetyCandidate>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldingCents {
    pub account: usize,
    pub instrument: usize,
    pub value_cents: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Side {
    Buy,
    Sell,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderCents {
    pub account: usize,
    pub instrument: usize,
    pub side: Side,
    pub amount_cents: String,
    #[serde(default)]
    pub fee_cents: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyCandidate {
    pub label: String,
    pub orders: Vec<OrderCents>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ViolationCode {
    InvalidAmount,
    InvalidAccount,
    CashExceeded,
    NegativePosition,
    CapitalEnvelopeExceeded,
    ArithmeticOverflow,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Violation {
    pub code: ViolationCode,
    pub account: Option<usize>,
    pub instrument: Option<usize>,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Verdict {
    pub label: String,
    pub passed: bool,
    /// Σ buy amounts in cents (decimal string), when computable.
    pub gross_buys_cents: Option<String>,
    pub violations: Vec<Violation>,
}

/// Parses a canonical decimal integer: optional '-', ASCII digits, no leading
/// zero (except "0"), no '+', no '.', no exponent, no whitespace, no "-0".
pub fn parse_cents(text: &str) -> Result<i128, String> {
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let canonical = !digits.is_empty()
        && digits.bytes().all(|byte| byte.is_ascii_digit())
        && (digits == "0" || !digits.starts_with('0'))
        && !(negative && digits == "0");
    if !canonical {
        return Err(format!("not a canonical integer amount in cents: {text:?}"));
    }
    let mut value: i128 = 0;
    for byte in digits.bytes() {
        value = value
            .checked_mul(10)
            .and_then(|scaled| scaled.checked_add(i128::from(byte - b'0')))
            .ok_or_else(|| format!("amount out of i128 range: {text:?}"))?;
    }
    Ok(if negative { -value } else { value })
}

fn violation(
    code: ViolationCode,
    account: Option<usize>,
    instrument: Option<usize>,
    detail: String,
) -> Violation {
    Violation {
        code,
        account,
        instrument,
        detail,
    }
}

/// Parsed, validated limits shared by every candidate.
struct Limits {
    cash: Vec<i128>,
    envelope: i128,
    holdings: BTreeMap<(usize, usize), i128>,
}

fn parse_limits(input: &SafetyInput) -> Result<Limits, String> {
    let cash = input
        .available_cash_cents
        .iter()
        .map(|text| parse_cents(text))
        .collect::<Result<Vec<_>, _>>()?;
    if cash.iter().any(|value| *value < 0) {
        return Err("availableCashCents must be ≥ 0.".into());
    }
    let envelope = parse_cents(&input.capital_envelope_cents)?;
    if envelope < 0 {
        return Err("capitalEnvelopeCents must be ≥ 0.".into());
    }
    let mut holdings = BTreeMap::new();
    for holding in &input.holdings_before {
        if holding.account >= cash.len() {
            return Err("holdingsBefore account out of range.".into());
        }
        let value = parse_cents(&holding.value_cents)?;
        if value < 0 {
            return Err("holdingsBefore values must be ≥ 0.".into());
        }
        let slot = holdings
            .entry((holding.account, holding.instrument))
            .or_insert(0i128);
        *slot = slot.checked_add(value).ok_or("holdingsBefore overflow.")?;
    }
    Ok(Limits {
        cash,
        envelope,
        holdings,
    })
}

fn check_candidate(limits: &Limits, candidate: &SafetyCandidate) -> Verdict {
    let mut violations = Vec::new();
    let mut spent = vec![0i128; limits.cash.len()];
    let mut gross: Option<i128> = Some(0);
    let mut deltas: BTreeMap<(usize, usize), Option<i128>> = BTreeMap::new();
    let mut overflow = false;

    for (index, order) in candidate.orders.iter().enumerate() {
        let (account, instrument) = (order.account, order.instrument);
        if account >= limits.cash.len() {
            violations.push(violation(
                ViolationCode::InvalidAccount,
                Some(account),
                Some(instrument),
                format!("order {index}: unknown account"),
            ));
            continue;
        }
        let amount = match parse_cents(&order.amount_cents) {
            Ok(value) if value > 0 => value,
            _ => {
                violations.push(violation(
                    ViolationCode::InvalidAmount,
                    Some(account),
                    Some(instrument),
                    format!("order {index}: amount must be a positive integer in cents"),
                ));
                continue;
            }
        };
        let fee = match order.fee_cents.as_deref().map(parse_cents).unwrap_or(Ok(0)) {
            Ok(value) if value >= 0 => value,
            _ => {
                violations.push(violation(
                    ViolationCode::InvalidAmount,
                    Some(account),
                    Some(instrument),
                    format!("order {index}: fee must be a non-negative integer in cents"),
                ));
                continue;
            }
        };
        let outflow = match order.side {
            Side::Buy => amount.checked_add(fee),
            Side::Sell => Some(fee),
        };
        let signed = match order.side {
            Side::Buy => Some(amount),
            Side::Sell => amount.checked_neg(),
        };
        let new_spent = outflow.and_then(|value| spent[account].checked_add(value));
        let delta = deltas.entry((account, instrument)).or_insert(Some(0));
        *delta = delta.and_then(|value| signed.and_then(|change| value.checked_add(change)));
        if order.side == Side::Buy {
            gross = gross.and_then(|value| value.checked_add(amount));
        }
        match new_spent {
            Some(value) if delta.is_some() && gross.is_some() => spent[account] = value,
            _ => {
                overflow = true;
                violations.push(violation(
                    ViolationCode::ArithmeticOverflow,
                    Some(account),
                    Some(instrument),
                    format!("order {index}: i128 overflow"),
                ));
                break;
            }
        }
    }

    if !overflow {
        for (account, (&used, &available)) in spent.iter().zip(&limits.cash).enumerate() {
            if used > available {
                violations.push(violation(
                    ViolationCode::CashExceeded,
                    Some(account),
                    None,
                    format!("buys + fees {used} > available cash {available} (cents)"),
                ));
            }
        }
        for (&(account, instrument), delta) in &deltas {
            let before = limits
                .holdings
                .get(&(account, instrument))
                .copied()
                .unwrap_or(0);
            match delta.and_then(|change| before.checked_add(change)) {
                Some(after) if after < 0 => violations.push(violation(
                    ViolationCode::NegativePosition,
                    Some(account),
                    Some(instrument),
                    format!("position after {after} < 0 (held {before}) (cents)"),
                )),
                Some(_) => {}
                None => violations.push(violation(
                    ViolationCode::ArithmeticOverflow,
                    Some(account),
                    Some(instrument),
                    "position i128 overflow".into(),
                )),
            }
        }
        if let Some(total) = gross
            && total > limits.envelope
        {
            violations.push(violation(
                ViolationCode::CapitalEnvelopeExceeded,
                None,
                None,
                format!(
                    "gross buys {total} > capital envelope {} (cents)",
                    limits.envelope
                ),
            ));
        }
    }

    Verdict {
        label: candidate.label.clone(),
        passed: violations.is_empty(),
        gross_buys_cents: if overflow {
            None
        } else {
            gross.map(|value| value.to_string())
        },
        violations,
    }
}

/// Checks every candidate; `Err` only when the limits themselves are malformed.
pub fn check(input: &SafetyInput) -> Result<Vec<Verdict>, String> {
    let limits = parse_limits(input)?;
    Ok(input
        .candidates
        .iter()
        .map(|candidate| check_candidate(&limits, candidate))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn order(
        account: usize,
        instrument: usize,
        side: Side,
        amount: &str,
        fee: Option<&str>,
    ) -> OrderCents {
        OrderCents {
            account,
            instrument,
            side,
            amount_cents: amount.into(),
            fee_cents: fee.map(Into::into),
        }
    }

    fn input(
        cash: &[&str],
        envelope: &str,
        holdings: &[(usize, usize, &str)],
        orders: Vec<OrderCents>,
    ) -> SafetyInput {
        SafetyInput {
            available_cash_cents: cash.iter().map(|value| value.to_string()).collect(),
            capital_envelope_cents: envelope.into(),
            holdings_before: holdings
                .iter()
                .map(|(account, instrument, value)| HoldingCents {
                    account: *account,
                    instrument: *instrument,
                    value_cents: value.to_string(),
                })
                .collect(),
            candidates: vec![SafetyCandidate {
                label: "C".into(),
                orders,
            }],
        }
    }

    fn codes(input: &SafetyInput) -> Vec<ViolationCode> {
        check(input).unwrap()[0]
            .violations
            .iter()
            .map(|v| v.code)
            .collect()
    }

    #[test]
    fn parses_canonical_integers_only() {
        assert_eq!(parse_cents("0"), Ok(0));
        assert_eq!(parse_cents("123456"), Ok(123_456));
        assert_eq!(parse_cents("-5"), Ok(-5));
        assert_eq!(
            parse_cents("170141183460469231731687303715884105727"),
            Ok(i128::MAX)
        );
        for bad in [
            "",
            "-",
            "1.5",
            "1e3",
            "+5",
            " 5",
            "5 ",
            "05",
            "-0",
            "١٢",
            "0x10",
            "170141183460469231731687303715884105728",
        ] {
            assert!(parse_cents(bad).is_err(), "{bad:?} must be rejected");
        }
    }

    #[test]
    fn cash_bound_is_inclusive_and_exact_beyond_f64_precision() {
        // 2^53 + 1 is not representable as an f64; integers keep it exact.
        let exact = input(
            &["9007199254740993"],
            "9007199254740993",
            &[],
            vec![order(0, 0, Side::Buy, "9007199254740993", None)],
        );
        assert!(codes(&exact).is_empty());
        let over = input(
            &["9007199254740993"],
            "99999999999999999",
            &[],
            vec![order(0, 0, Side::Buy, "9007199254740992", Some("2"))],
        );
        assert_eq!(codes(&over), vec![ViolationCode::CashExceeded]);
    }

    #[test]
    fn sale_proceeds_do_not_fund_buys_but_fees_count() {
        let case = input(
            &["1000", "0"],
            "100000",
            &[(0, 1, "5000")],
            vec![
                order(0, 1, Side::Sell, "5000", Some("10")),
                order(0, 2, Side::Buy, "995", None),
            ],
        );
        assert_eq!(codes(&case), vec![ViolationCode::CashExceeded]);
        let ok = input(
            &["1000", "0"],
            "100000",
            &[(0, 1, "5000")],
            vec![
                order(0, 1, Side::Sell, "5000", Some("10")),
                order(0, 2, Side::Buy, "990", None),
            ],
        );
        assert!(codes(&ok).is_empty());
    }

    #[test]
    fn rejects_negative_positions() {
        let oversold = input(
            &["0"],
            "0",
            &[(0, 3, "700")],
            vec![order(0, 3, Side::Sell, "701", None)],
        );
        assert_eq!(codes(&oversold), vec![ViolationCode::NegativePosition]);
        let exact = input(
            &["0"],
            "0",
            &[(0, 3, "700")],
            vec![order(0, 3, Side::Sell, "700", None)],
        );
        assert!(codes(&exact).is_empty());
        let naked = input(&["0"], "0", &[], vec![order(0, 4, Side::Sell, "1", None)]);
        assert_eq!(codes(&naked), vec![ViolationCode::NegativePosition]);
        // Buying then selling the same line nets within the candidate.
        let netted = input(
            &["500"],
            "500",
            &[],
            vec![
                order(0, 5, Side::Buy, "500", None),
                order(0, 5, Side::Sell, "500", None),
            ],
        );
        assert!(codes(&netted).is_empty());
    }

    #[test]
    fn enforces_the_capital_envelope_across_accounts() {
        let case = input(
            &["600", "600"],
            "1000",
            &[],
            vec![
                order(0, 0, Side::Buy, "500", None),
                order(1, 0, Side::Buy, "501", None),
            ],
        );
        assert_eq!(codes(&case), vec![ViolationCode::CapitalEnvelopeExceeded]);
        let verdict = &check(&case).unwrap()[0];
        assert_eq!(verdict.gross_buys_cents.as_deref(), Some("1001"));
        assert!(!verdict.passed);
    }

    #[test]
    fn malformed_orders_are_violations() {
        let case = input(
            &["100"],
            "100",
            &[],
            vec![
                order(1, 0, Side::Buy, "1", None),
                order(0, 0, Side::Buy, "0", None),
                order(0, 0, Side::Buy, "1.5", None),
                order(0, 0, Side::Buy, "1", Some("-1")),
            ],
        );
        assert_eq!(
            codes(&case),
            vec![
                ViolationCode::InvalidAccount,
                ViolationCode::InvalidAmount,
                ViolationCode::InvalidAmount,
                ViolationCode::InvalidAmount
            ]
        );
    }

    #[test]
    fn overflow_is_detected_never_wrapped() {
        let max = i128::MAX.to_string();
        let case = input(
            &[&max],
            &max,
            &[],
            vec![
                order(0, 0, Side::Buy, &max, None),
                order(0, 1, Side::Buy, "1", None),
            ],
        );
        assert_eq!(codes(&case), vec![ViolationCode::ArithmeticOverflow]);
        assert_eq!(check(&case).unwrap()[0].gross_buys_cents, None);
    }

    #[test]
    fn malformed_limits_are_errors() {
        assert!(check(&input(&["-1"], "0", &[], vec![])).is_err());
        assert!(check(&input(&["1"], "-1", &[], vec![])).is_err());
        assert!(check(&input(&["1"], "0", &[(3, 0, "1")], vec![])).is_err());
        assert!(check(&input(&["1"], "0", &[(0, 0, "-1")], vec![])).is_err());
    }
}
