/**
 * Defense-in-depth privacy guard for Discord notifications
 * (docs/finance-os-intelligence/07 §8). The API already writes P0/P1 text
 * without amounts; this guard refuses anything that slipped through.
 *
 * Discord carries P0 (system) and P1 (decision without amount) only. P2, or an
 * unknown level, is always refused: sending P2 to Discord is an owner opt-in
 * that does not exist.
 *
 * Decisions, pinned by `privacy-guard.test.ts`:
 * - Money in any written form is private: `900 €`, `€900`, `EUR 900`,
 *   `900 euros`, `7,6 k€`, `7.6k EUR`, `1 200,50 €`, `$50`, `USD 50`, `120k`.
 * - Crypto quantities (`0,5 BTC`) and security quantities (`12 titres`) are
 *   positions, so private. Plain counts (`4 actions`, `3 anomalies`) stay.
 * - Percentages are refused in P1: in a decision they describe the owner's
 *   allocation, drawdown or performance. P0 system messages may carry
 *   technical percentages (`Données 92 %`, the 07 §8 digest).
 * - IBANs and account or card numbers are refused.
 * - An ISIN names a held line (P1 allows a wrapper and an asset class, never a
 *   named position), so it is refused alone, and a fortiori with an amount.
 * - The short ids messages must cite (`épisode 3f2a9c1d`, `Empreinte du
 *   journal : 13cf465c53b5`) are exempt from the long-number rule only, so a
 *   hash made of digits is not taken for an account number.
 * Only the rule name is ever logged, never the matched text.
 */

export type PrivacyRule =
  | 'privacy_level'
  | 'currency_amount'
  | 'magnitude_amount'
  | 'money_format'
  | 'crypto_quantity'
  | 'security_quantity'
  | 'percentage'
  | 'iban'
  | 'account_number'
  | 'isin'

const CURRENCY_SIGN = String.raw`[€$£¥₿]`
const CURRENCY_WORD = String.raw`(?:eur|euros?|usd|us\$|dollars?|gbp|chf|jpy|yens?)(?!\p{L})`
/** After a number the word may be glued to a magnitude (`7.6kEUR`). */
const CURRENCY_AFTER = `(?:${CURRENCY_SIGN}|${CURRENCY_WORD})`
/** Before a number the word must start a word (`malheur 9` is not money). */
const CURRENCY_BEFORE = String.raw`(?:${CURRENCY_SIGN}|(?<!\p{L})${CURRENCY_WORD})`
const MAGNITUDE = String.raw`(?:k|m|mn|md|mds|mrd|mrds|mille|millions?|milliards?|thousand|billion)`
/** Tickers that are never ordinary words: matched in any case. */
const CRYPTO_TICKER = String.raw`(?:btc|xbt|eth|usdt|usdc|eurc|eurt|busd|fdusd|tusd|pyusd|bnb|xrp|doge|avax|matic|ltc|shib|xlm|xmr|bch|sats?|satoshis?|gwei|bitcoins?|ethers?)`
/** Tickers that are also words (`sol`, `dot`, `ton`): matched in upper case only. */
const CRYPTO_TICKER_UPPER = String.raw`(?:SOL|ADA|DOT|LINK|ATOM|TRX|DAI|TON|NEAR|ARB|SUI|APT|UNI|AAVE|PEPE)`
const IDENTIFIER_CONTEXT = String.raw`(?:épisode|episode|empreinte du journal|empreinte|hash|fingerprint)\s*:?\s*`

/**
 * Between a figure and its currency or magnitude: spaces, but also the
 * punctuation and markup that do not change the meaning (`€:900`, `900 *€*`,
 * `900 · €`). Letters, digits and line breaks still separate.
 */
const AMOUNT_GAP = String.raw`[^\p{L}\p{N}\n]{0,3}`

const rule = (source: string, flags = 'iu') => new RegExp(source, flags)

const RULES: ReadonlyArray<{
  rule: PrivacyRule
  levels: ReadonlyArray<'P0' | 'P1'>
  patterns: RegExp[]
  /** Extra check on each match (IBAN: the body must be mostly digits). */
  accept?: (match: string) => boolean
}> = [
  {
    rule: 'currency_amount',
    levels: ['P0', 'P1'],
    patterns: [
      // 900 €, 900€, 900 euros, 7,6 k€, 7.6k EUR, 2 millions d'euros, 50 $, 900 *€*
      rule(String.raw`\d${AMOUNT_GAP}(?:${MAGNITUDE}${AMOUNT_GAP})?(?:d['’]\s?)?${CURRENCY_AFTER}`),
      // €900, € 900, EUR 900, USD 50, $50, US$50, €:900
      rule(String.raw`${CURRENCY_BEFORE}${AMOUNT_GAP}\d`),
      // mille euros, deux millions d'euros, cent €
      rule(
        String.raw`(?<!\p{L})(?:cents?|mille|millions?|milliards?)\s{0,2}(?:d['’]\s?)?${CURRENCY_AFTER}`
      ),
    ],
  },
  {
    rule: 'magnitude_amount',
    levels: ['P0', 'P1'],
    // 120k, 7,6 k, 1,2 M, 3 Md: thousands or millions without a currency.
    patterns: [rule(String.raw`\d\s?(?:k|K|M|Mn|Md|Mds|Mrd|Mrds)(?![\p{L}\p{N}])`, 'u')],
  },
  {
    rule: 'money_format',
    levels: ['P0', 'P1'],
    // 1 200,50 and 1,200.50: thousands separators with cents.
    patterns: [
      rule(String.raw`\d{1,3}(?:[\s.’']\d{3})+,\d{2}(?!\d)`),
      rule(String.raw`\d{1,3}(?:,\d{3})+\.\d{2}(?!\d)`),
    ],
  },
  {
    rule: 'crypto_quantity',
    levels: ['P0', 'P1'],
    patterns: [
      rule(String.raw`\d\s{0,2}${CRYPTO_TICKER}(?![\p{L}\p{N}])`),
      rule(String.raw`(?<![\p{L}\p{N}])${CRYPTO_TICKER}\s{0,2}\d`),
      rule(String.raw`\d\s{0,2}${CRYPTO_TICKER_UPPER}(?![\p{L}\p{N}])`, 'u'),
      rule(String.raw`(?<![\p{L}\p{N}])${CRYPTO_TICKER_UPPER}\s{0,2}\d`, 'u'),
    ],
  },
  {
    rule: 'security_quantity',
    levels: ['P0', 'P1'],
    patterns: [rule(String.raw`\d\s{0,2}(?:titres?|parts?|shares?)(?![\p{L}\p{N}])`)],
  },
  {
    rule: 'percentage',
    levels: ['P1'],
    patterns: [
      rule(String.raw`\d\s{0,2}[%‰]`),
      rule(String.raw`\d\s{0,2}(?:pour\s?cents?|pourcents?|percent|pct)(?![\p{L}\p{N}])`),
    ],
  },
  {
    rule: 'iban',
    levels: ['P0', 'P1'],
    // Compact or grouped by four: FR76 3000 6000 0112 3456 7890 189.
    patterns: [
      rule(
        String.raw`(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:[  ]?[A-Z0-9]{4}){2,7}(?:[  ]?[A-Z0-9]{1,4})?(?![\p{L}\p{N}])`,
        'gu'
      ),
    ],
    // An IBAN has 15 to 34 characters, most of them digits; an ISIN has 12.
    accept: match =>
      match.replace(/\s/g, '').length >= 15 && (match.match(/\d/g)?.length ?? 0) >= 10,
  },
  {
    rule: 'account_number',
    levels: ['P0', 'P1'],
    patterns: [
      // compte n° 12345678901, RIB 30006 00001, carte 4970101234567890
      rule(
        String.raw`(?<!\p{L})(?:comptes?|account|acct|iban|rib|carte|card|contrat|n°|nº|no\.|numéro|numero)(?!\p{L})[^\d\n]{0,16}\d(?:[  ]?\d){4,}`
      ),
      // 4970 1012 3456 7890, 4970-1012-3456-7890
      rule(String.raw`(?<!\p{N})\d{4}(?:[  -]\d{4}){2,}(?!\p{N})`),
      // Ten digits or more on their own, except the cited short ids.
      rule(String.raw`(?<!${IDENTIFIER_CONTEXT})(?<![\p{L}\p{N}])\d{10,}(?![\p{L}\p{N}])`),
      // Brokerage account ids (IBKR: U…, DU… for paper, F…/DF… for advisors).
      rule(String.raw`(?<![\p{L}\p{N}])(?:DU|DF|U|F)\d{6,}(?![\p{L}\p{N}])`, 'u'),
    ],
  },
  {
    rule: 'money_format',
    levels: ['P1'],
    // 1 234 567 or 12.345: a number grouped by thousands, even without currency or cents.
    patterns: [rule(String.raw`(?<![\p{N}.,])\d{1,3}(?:[\s.’']\d{3})+(?!\p{N}|[.,]\d)`, 'u')],
  },
  {
    rule: 'isin',
    levels: ['P0', 'P1'],
    patterns: [rule(String.raw`(?<![\p{L}\p{N}])[A-Z]{2}[A-Z0-9]{9}\d(?![\p{L}\p{N}])`, 'u')],
  },
]

const DECIMAL_DIGIT = /\p{Nd}/u

/**
 * Every decimal digit of any script (Arabic-Indic `٩٠٠`, Devanagari `९००`, …)
 * as its ASCII digit: the rules' `\d` matches 0-9 only. Unicode lays each
 * script's digits out as a run starting at its zero.
 */
const asciiDigits = (text: string) =>
  text.replace(/\p{Nd}/gu, char => {
    if (char >= '0' && char <= '9') return char
    const code = char.codePointAt(0) ?? 0
    let zero = code
    while (DECIMAL_DIGIT.test(String.fromCodePoint(zero - 1))) zero -= 1
    return String((code - zero) % 10)
  })

/**
 * Compatibility forms folded (fullwidth digits, non-breaking spaces),
 * invisible format characters (zero-width spaces, joiners) removed and digits
 * of every script made ASCII, so that none can hide a figure from the rules.
 */
const canonical = (text: string) => asciiDigits(text.normalize('NFKC').replace(/\p{Cf}/gu, ''))

/** The first privacy rule the message breaks at this level, or null when it may go to Discord. */
export const findPrivacyViolation = (privacyLevel: string, text: string): PrivacyRule | null => {
  if (privacyLevel !== 'P0' && privacyLevel !== 'P1') return 'privacy_level'
  const forms = [...new Set([text, canonical(text)])]
  for (const { rule: name, levels, patterns, accept } of RULES) {
    if (!levels.includes(privacyLevel)) continue
    for (const pattern of patterns) {
      for (const form of forms) {
        if (!accept) {
          if (pattern.test(form)) return name
          continue
        }
        for (const match of form.matchAll(pattern)) {
          if (accept(match[0])) return name
        }
      }
    }
  }
  return null
}

export const violatesPrivacy = (privacyLevel: string, text: string) =>
  findPrivacyViolation(privacyLevel, text) !== null
