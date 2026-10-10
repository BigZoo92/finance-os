# Implementation status — Finance-OS Intelligence

> Living status of the build of the architecture described in `MASTER_BLUEPRINT.md`, kept in the repository at the owner's explicit request (2026-10-10) so that the work survives context compaction and session changes. It records the current state, the open lots and the blocked external actions; Git history records the details. Update it at the end of every lot.

## Mandate

- Owner approval on 2026-10-10 of the architecture « cœur certain, satellite prouvé, graphe d'états », with authorization to implement end to end, refactor, migrate, test and commit.
- Hard limits: no real financial order, withdrawal, transfer or crypto exchange; no live or paper trading connection without a separate written authorization; no irreversible production data deletion without a verified restore; no security bypass; no secret in logs, reports, commits or conversations; blocked external actions are marked as blocked, never simulated.

## Environment facts

- Local Docker daemon reachable outside the sandbox: used for disposable PostgreSQL 16, Neo4j and FalkorDB test instances only (container names prefixed `finance-os-`; containers of other projects are never touched).
- No access to production (Dokploy, VPS, production `.env`): production deployment, production backups and provider exports with real credentials are **blocked**.

## Lots

| Lot | Scope | Status |
|---|---|---|
| 0 | Status journal, local test infrastructure | in progress |
| 1 | Security: SSR credentials, headers middleware, token semantics, admin/demo separation, public paths review | pending |
| 2 | Data protection: backup and verified restore procedure, provider history exporters, register snapshots | pending |
| 3 | Point-in-time ledger, identity, FX, tax lots, rules, decision episodes, outbox, durable queue | pending |
| 4 | Temporal graph: bake-off, projection, state-change detector, exposure and provenance queries | pending |
| 5 | Deterministic core decision engine, risk gate, Flash | pending |
| 6 | Forecast registry, scoring, champion/challenger, counterfactuals, Performance | pending |
| 7 | Product: Investments page, decision history, monthly report, Discord router, demo fixtures | pending |
| 8 | Shadow research lab | pending |
| 9 | Automation foundations (simulation only): intents, risk controls, kill switch, reconciliation | pending |
| 10 | Retirement of superseded components, documentation, operations guide | pending |

## Blocked external actions

| Action | Reason | What exists instead |
|---|---|---|

## Validations that need calendar time

| Validation | Mechanism | Earliest meaningful result |
|---|---|---|
