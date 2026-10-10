// Public boundary of the French tax module. Pure and deterministic: no I/O, no
// clock; every function takes explicit dates and EUR amounts (see internal.ts
// for the cent-rounding rule and rules.ts for the dated, sourced parameters).

export { computeCryptoCapitalGains, estimateCryptoYearTax } from './crypto-150vhbis'
export type {
  CryptoCapitalGains,
  CryptoComputationOptions,
  CryptoDisposal,
  CryptoDisposalConsideration,
  CryptoTaxEvent,
  CryptoYearSummary,
} from './crypto-150vhbis'
export { computeCtoCapitalGains, estimateCtoYearTax } from './cto-pmp'
export type {
  CtoCapitalGains,
  CtoCarryForwardBalance,
  CtoComputationOptions,
  CtoDisposal,
  CtoLossCarryForward,
  CtoOpenPosition,
  CtoTrade,
  CtoTradeSide,
  CtoYearSummary,
  PmpScope,
} from './cto-pmp'
export {
  buildForm2047Summary,
  buildForm2074Summary,
  buildForm2086Summary,
  buildForm3916Summary,
} from './forms'
export type {
  ForeignAccountInput,
  ForeignAccountKind,
  ForeignDividendInput,
  Form2047CountryLine,
  Form2047Summary,
  Form2074Input,
  Form2074Line,
  Form2074Summary,
  Form2086Line,
  Form2086Summary,
  Form3916Entry,
  Form3916Exclusion,
  Form3916Summary,
} from './forms'
export { TaxInputError } from './internal'
export type { IsoDate, TaxInputErrorCode } from './internal'
export { computePeaWithdrawalTax } from './pea'
export type { PeaWithdrawalInput, PeaWithdrawalReason, PeaWithdrawalTax } from './pea'
export {
  FRENCH_TAX_RULES_2026,
  resolveRule,
  TAX_SOURCE_URLS,
  TaxRuleResolutionError,
} from './rules'
export type {
  AnnualGainTax,
  ResolvedTaxRule,
  TaxRule,
  TaxRuleConfidence,
  TaxRuleKey,
  TaxRuleSet,
  TaxRuleTimeAxis,
  TaxRuleValues,
  TaxRuleVersion,
} from './rules'
export { estimatePerContributionDeduction, estimateSaleTax } from './sale-estimate'
export type {
  AssuranceVieContractState,
  AssuranceVieSaleInput,
  CryptoSaleInput,
  CtoSaleInput,
  EstimatedSaleTax,
  InsufficientDataSaleTax,
  LivretKind,
  LivretSaleInput,
  PeaPlanState,
  PeaSaleInput,
  PerContributionDeduction,
  PerContributionDeductionInput,
  PerExitReason,
  PerPlanState,
  PerSaleInput,
  SaleTaxInput,
  SaleTaxResult,
  SaleTaxWrapper,
  UnsupportedSaleTax,
} from './sale-estimate'
