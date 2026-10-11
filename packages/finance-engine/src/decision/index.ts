export { CORE_ENGINE_VERSION, ENGINE_ASSUMPTIONS, type EngineAssumptions } from './assumptions'
export {
  createDefaultSaleTaxEstimate,
  defaultSaleTaxEstimate,
  runCoreDecision,
  type CoreDecisionDeps,
} from './engine'
export { addDays, formatEur, formatPct } from './format'
export {
  evaluateCounterfactual,
  type CounterfactualHolding,
  type CounterfactualTrade,
} from './counterfactual'
export { createSaleTaxEstimator, type SaleTaxContext } from './tax-estimator'
export type * from './types'
