/**
 * Decision meta engine (alphafabric/01_DESIGN.md AF-06): scenario generation
 * and candidate scoring on a shared scenario cube. Pure and deterministic.
 */
export {
  CVAR_TAIL_DIVISOR,
  cubeRow,
  evaluateScenarioCube,
  MAX_RELATIVE_RISK_AVERSION,
  SCENARIO_CUBE_VERSION,
  WEALTH_FLOOR_FRACTION,
  type CubeAccount,
  type CubeCandidate,
  type CubeHorizon,
  type CubePosition,
  type CubeUtility,
  type ScenarioCubeInput,
  type ScenarioCubeResult,
  type ScenarioCubeRow,
} from './scenario-cube'
export {
  correlationCholesky,
  generateScenarios,
  type GeneratedScenarios,
  type MarginalQuantiles,
  type ScenarioGeneratorInput,
} from './scenario-generator'
