import {
  normalizePowensAccountToken,
  type PowensAccountWrapper,
} from '@finance-os/finance-engine/accounts'
import { RESEARCH_UNIVERSE } from '@finance-os/market-data/universe'
import type { PowensInvestment } from '@finance-os/powens'
import {
  addDecimals,
  decimalSign,
  type LedgerInstrumentKindName,
  type LedgerSourceName,
  negateDecimal,
  parseProviderDate,
  toDecimal,
} from './batch'

/**
 * Powens investment lines (`/accounts/{id}/investments`) as normalized,
 * provider-neutral holdings, shared by the ledger mapping and the dashboard
 * position mirror. Pure: no provider or database code.
 */

/** Wrappers whose balance is invested, not cash: their lines are fetched. */
const INVESTMENT_WRAPPERS = new Set<PowensAccountWrapper>([
  'PEA',
  'PEA_PME',
  'CTO',
  'ASSURANCE_VIE',
  'PER',
])
const INSURANCE_WRAPPERS = new Set<PowensAccountWrapper>(['ASSURANCE_VIE', 'PER'])

export const isPowensInvestmentWrapper = (wrapper: PowensAccountWrapper) =>
  INVESTMENT_WRAPPERS.has(wrapper)

/** Investments read of one account, stamped with when the worker had it. */
export type PowensInvestmentsFetch =
  | { ok: true; fetchedAt: Date; investments: readonly PowensInvestment[] }
  | { ok: false; fetchedAt: Date; reason: string }

export type PowensInvestmentLine = {
  /** Stable identity of the line inside its account (ISIN, Powens id or label). */
  key: string
  providerLineId: string | null
  kind: LedgerInstrumentKindName
  name: string
  isin: string | null
  /** Currency of `marketValue` and `unitValue`: the account currency. */
  currency: string
  quantity: string
  marketValue: string | null
  unitValue: string | null
  /** Calendar date the provider valued the line at (`vdate`), when known. */
  valueDate: string | null
}

export type NormalizedPowensInvestments = {
  lines: PowensInvestmentLine[]
  /** Balance not explained by the lines, when materially positive (> 1 unit). */
  residualCash: string | null
  /** False when a line has no valuation: the remainder cannot be called cash. */
  residualKnown: boolean
  /** Whether the read describes the balance (otherwise the account stays opaque). */
  describesBalance: boolean
  skipped: Record<string, number>
}

const ISIN_SHAPE = /^[A-Z]{2}[A-Z0-9]{9}\d$/
const LIQUIDITY_CODE = 'xx-liquidity'
const EURO_FUND_LABEL =
  /\bfonds? (?:en )?euros?\b|\beuro ?funds?\b|\bactif general\b|\bfonds? general\b|\bsupports? (?:en )?euros?\b/

/** ISIN shape and Luhn check digit (letters expand to 10..35). */
export const isValidIsin = (value: string) => {
  if (!ISIN_SHAPE.test(value)) return false
  // ASCII only (checked above): each character is one base-36 digit.
  let digits = ''
  for (let index = 0; index < value.length; index += 1) {
    digits += Number.parseInt(value.charAt(index), 36)
  }
  let sum = 0
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index])
    if (index % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

const UNIVERSE_KIND_BY_ISIN = new Map(
  RESEARCH_UNIVERSE.flatMap(entry => (entry.isin ? [[entry.isin, entry.kind] as const] : []))
)

/** A listed security: an ETF when the research universe knows it as one, otherwise a fund. */
const securityKind = (isin: string): LedgerInstrumentKindName =>
  UNIVERSE_KIND_BY_ISIN.get(isin) === 'etf' ? 'etf' : 'fund'

const text = (value: unknown) =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null

const isGreaterThanOne = (value: string) => decimalSign(addDecimals(value, '-1')) > 0

/**
 * Kind of a line without a valid ISIN. A life-insurance euro fund is named so
 * ("Fonds en euros", "Actif général"), or, unnamed, carries no code and is
 * kept at a unit value of 1 (quantity equal to its valuation). Any other
 * uncoded line (a unit-linked fund known only by its label) stays `other`:
 * taking it for a capital-guaranteed euro fund would understate its risk.
 */
const uncodedKind = ({
  wrapper,
  label,
  code,
  quantity,
  marketValue,
  unitValue,
}: {
  wrapper: PowensAccountWrapper
  label: string | null
  code: string | null
  quantity: string | null
  marketValue: string | null
  unitValue: string | null
}): LedgerInstrumentKindName => {
  if (label && EURO_FUND_LABEL.test(normalizePowensAccountToken(label))) return 'euro_fund'
  if (
    INSURANCE_WRAPPERS.has(wrapper) &&
    code === null &&
    (unitValue === '1' || (quantity !== null && quantity === marketValue))
  ) {
    return 'euro_fund'
  }
  return 'other'
}

/**
 * Normalizes the investment lines of one account. Liquidity lines are folded
 * into the residual cash; lines without quantity nor valuation are skipped
 * (counted, never invented).
 */
export const normalizePowensInvestments = ({
  powensAccountId,
  wrapper,
  currency,
  balance,
  investments,
}: {
  powensAccountId: string
  wrapper: PowensAccountWrapper
  currency: string
  balance: string | null
  investments: readonly PowensInvestment[]
}): NormalizedPowensInvestments => {
  const skipped: Record<string, number> = {}
  const skip = (reason: string) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1
  }
  const lines: PowensInvestmentLine[] = []
  let invested = '0'
  let investedKnown = true
  let liquidityLines = 0
  const usedKeys = new Set<string>()

  for (const investment of investments) {
    const code = text(investment.code)
    const marketValue = toDecimal(investment.valuation)
    const rawQuantity = toDecimal(investment.quantity)
    if (code?.toLowerCase() === LIQUIDITY_CODE) {
      // Liquidity of the account: cash, counted through the residual.
      liquidityLines += 1
      continue
    }
    if (rawQuantity === null && marketValue === null) {
      skip('powensInvestmentWithoutAmount')
      // Its value is unknown: the rest of the balance is no longer cash.
      investedKnown = false
      continue
    }
    const candidateIsin = code?.toUpperCase() ?? null
    const isin = candidateIsin && isValidIsin(candidateIsin) ? candidateIsin : null
    const label = text(investment.label)
    const unitValue = toDecimal(investment.unitvalue)
    const kind = isin
      ? securityKind(isin)
      : uncodedKind({ wrapper, label, code, quantity: rawQuantity, marketValue, unitValue })
    // A euro fund is kept in currency units; another line without a quantity
    // keeps its value as quantity rather than being dropped (counted). Powens
    // often reports life-insurance lines with quantity 0 and a real valuation:
    // a zero quantity is the same "no unit count", and the writer would drop it,
    // leaving a complete but empty snapshot (the contract read as worth 0).
    const unitCountMissing =
      rawQuantity === null || (decimalSign(rawQuantity) === 0 && marketValue !== null)
    if (unitCountMissing) skip('powensInvestmentWithoutQuantity')
    const quantity = unitCountMissing ? (marketValue ?? '0') : rawQuantity
    const providerLineId =
      investment.id === undefined || investment.id === null ? null : String(investment.id)
    const identity =
      isin ?? (code ? `code:${code}` : null) ?? providerLineId ?? `label:${label ?? 'unknown'}`
    // Two lines on one identity (one ISIN bought twice) stay two lines.
    const key = usedKeys.has(identity) ? `${identity}#${usedKeys.size}` : identity
    usedKeys.add(key)
    lines.push({
      key,
      providerLineId,
      kind,
      name: label ?? isin ?? code ?? `Ligne ${providerLineId ?? powensAccountId}`,
      isin,
      currency,
      quantity,
      marketValue,
      // Units counted in currency: the provider's unit value is not the price of those units.
      unitValue: unitCountMissing ? null : unitValue,
      valueDate: parseProviderDate(investment.vdate),
    })
    if (marketValue === null) investedKnown = false
    else invested = addDecimals(invested, marketValue)
  }

  let residualCash: string | null = null
  const residualKnown = balance !== null && investedKnown
  if (residualKnown) {
    const residual = addDecimals(balance, negateDecimal(invested))
    if (isGreaterThanOne(residual)) residualCash = residual
  } else {
    skip('powensInvestmentResidualUnknown')
  }
  return {
    lines,
    residualCash,
    residualKnown,
    // Lines, or liquidity alone with a known residual, describe the balance.
    describesBalance: lines.length > 0 || (liquidityLines > 0 && residualKnown),
    skipped,
  }
}

/** Ledger instrument of a normalized line: ISIN alias when known, account-scoped otherwise. */
export const powensInvestmentInstrument = (
  line: PowensInvestmentLine,
  powensAccountId: string,
  source: LedgerSourceName
) => ({
  kind: line.kind,
  name: line.name,
  currency: line.currency,
  source,
  ...(line.isin
    ? { isin: line.isin }
    : // Without an ISIN the same label in two contracts is two products
      // (each insurer's euro fund): the identity is scoped to the account.
      { fallbackKey: `investment:${powensAccountId}:${line.key}` }),
})
