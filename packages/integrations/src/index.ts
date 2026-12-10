// `@finance-os/integrations`: platform-level reliability runtime (no domain import).
// Domains report runs with `createIntegrationReporter(...).recordRun(...)`.
export type { IncidentCategory } from '@finance-os/provider-runtime/run-report'
export { INCIDENT_CATEGORIES, toProviderRunReport } from '@finance-os/provider-runtime/run-report'
export * from './config'
export * from './evidence'
export * from './incidents'
export * from './notify/notices'
export * from './providers'
export * from './runtime'
export * from './snapshot'
export * from './state'
export * from './store/memory-store'
export * from './store/store'
