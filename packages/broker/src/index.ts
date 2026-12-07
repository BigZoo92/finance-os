export * from './types'
export {
  canonicalJson,
  clientOrderIdFor,
  createExecutionIntent,
  executionIntentHash,
  indicativeQuantity,
  intentHashIsIntact,
  maskAccountId,
  sha256Hex,
  type ExecutionIntentInput,
  type IntentMaterial,
} from './intent'
export {
  BROKER_ENV_KEYS,
  resolveBrokerConfig,
  type BrokerConfig,
  type PaperBrokerConfig,
} from './config'
export {
  createPaperGuard,
  isIssuedPaperGuard,
  PAPER_ACCOUNT_PATTERN,
  PaperGuardError,
  type GatewayAccountVerdict,
  type PaperGuard,
  type PaperGuardRefusal,
} from './paper-guard'
export {
  authorizationCoversOrder,
  authorizationSigningBytes,
  type AuthorizationKey,
  createInMemoryNonceStore,
  evaluatePaperAuthorization,
  importAuthorizationPublicKey,
  MAX_AUTHORIZATION_VALIDITY_DAYS,
  PAPER_AUTHORIZATION_CONTEXT,
  signPaperAuthorization,
  verifyPaperAuthorization,
  type AuthorizationNonceStore,
  type AuthorizationRefusal,
  type AuthorizedInstrument,
  type PaperTradingAuthorization,
  type SignedPaperAuthorization,
  type VerifiedPaperAuthorization,
} from './authorization'
export {
  brokerStateOf,
  createIbkrPaperAdapter,
  type FetchLike,
  type IbkrPaperAdapter,
  type IbkrPaperAdapterOptions,
  type RetryPolicy,
} from './ibkr-paper-adapter'
export { createSimulationAdapter } from './simulation-adapter'
export {
  createInMemoryJournal,
  filledQuantityOf,
  type ExecutionJournal,
  type JournalApproval,
  type JournalEvent,
  type JournalFill,
  type JournalRecord,
} from './journal'
export {
  createExecutor,
  type Executor,
  type ExecutorDeps,
  type ExecutorFailure,
  type ExecutorSuccess,
  type KillSwitchPort,
  type PaperAuthorizationPort,
} from './executor'
export {
  reconcile,
  type ReconciliationClass,
  type ReconciliationEntry,
  type ReconciliationReport,
} from './reconciliation'
export {
  evaluateLiveCanaryGate,
  LIVE_ADAPTER_EXISTS,
  LIVE_GATE_POLICY,
  type LiveCanaryEvidence,
  type LiveGateDecision,
  type LiveGateItem,
} from './live-gate'
