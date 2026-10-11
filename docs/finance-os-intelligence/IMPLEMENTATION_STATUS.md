# Implementation status — Finance-OS Intelligence

> Living status of the build of the architecture described in `MASTER_BLUEPRINT.md`, kept in the repository at the owner's explicit request (2026-10-10) so that the work survives context compaction and session changes. It records the current state, the open lots and the blocked external actions; Git history records the details. Update it at the end of every lot.

## Mandate

- Owner approval on 2026-10-10 of the architecture « cœur certain, satellite prouvé, graphe d'états », with authorization to implement end to end, refactor, migrate, test and commit.
- Hard limits: no real financial order, withdrawal, transfer or crypto exchange; no live or paper trading connection without a separate written authorization; no irreversible production data deletion without a verified restore; no security bypass; no secret in logs, reports, commits or conversations; blocked external actions are marked as blocked, never simulated.

## Environment facts

- Local Docker daemon reachable outside the sandbox: used for disposable PostgreSQL 16, Neo4j and FalkorDB test instances only (container names prefixed `finance-os-test-` or `finance-os-bench-`; the owner's stopped dev containers `finance-os-*` and other projects' containers are never touched). The containers stop when the host restarts; `docker start finance-os-test-pg` brings the test database back (port 55432).
- Database integration tests run with `TEST_DATABASE_URL` (skipped otherwise). The decision-cycle, forecast and simulation tests create and drop their own database because "the latest decision" and the registries are global.
- Local Node is 22.17 while the repository requires ≥ 24.21: `pnpm install` refuses to run, so workspace links for new dependencies were added to the lockfile and `node_modules` by hand (two links for the worker). Re-run `pnpm install` with the right Node to confirm.
- Work happens on branch `intelligence/v1` (created from `main` at `b89dfdd`, identical to the studied commit `8dc6ebe`); commits are local, nothing is pushed.
- `.claude/settings.local.json` predates the session (2026-10-01), holds only Claude Code permission and MCP settings, and is ignored by the owner's global git ignore: nothing to fix.
- No access to production (Dokploy, VPS, production `.env`): production deployment, production backups and provider exports with real credentials are **blocked**. The sandbox also forbids reading `.env.example` files, so they could not be updated with the new variables (listed below).

## Lots

| Lot | Scope | Status |
|---|---|---|
| 0 | Status journal, local test infrastructure | done |
| 1 | Security: SSR credentials (`513e61f`), SSR security and cache headers (`b8c67f5`), token only on declared service routes (`00d2052`), admin reads never fall back to demo data and failed SSR queries are not serialized (`efe81b8`, `43c2fce`), Powens sync errors no longer log SQL parameters (`2d058ea`), branch security review fixes: simulation double fill, chain fork, DB error logging, token cadence (`c46e10f`), no failed query serialized into any SSR page (`d64bc3a`) | done |
| 2 | Data protection: provider history exporters and raw archive sink (`1034a85`); backup with verified restore (`d470ec2`); register snapshots with raw files (`97f9f2e`) | done locally; production runs blocked |
| 3 | Point-in-time ledger core (`e093e77`), decision layer (`d0646ed`), research/graph journal/simulation schemas (`70a3c24`), read paths (`2b6d062`), double-write from every sync and gap-filling backfill (`2d058ea`), owner instrument classification (`bb1a0cc`), rule re-verification (`526c9e0`) | done |
| 4 | Temporal graph: household graph journal following each decision (`7fe27ee`); engine bake-off, Neo4j chosen by the pre-registered tie-break, no engine passed the scale-40 gate (`35f2cbd`); projection into Neo4j with atomic checkpoints, daily verification and rebuild, read API as known at any instant (`5bfd627`), explorer page (`45379d7`), review fixes and contract gaps (`009f893`, `6d78b06`) | done locally; VPS re-run of the bake-off and 30-day stability need production |
| 5 | Core engine (`54f02da`), tax engine (`bf58f37`, `2ffc4d3`), decision cycle, Flash, outbox, endpoints, demo (`3884200`), allocation guard (`bb1a0cc`), regulatory evaluation (`97f9f2e`), household profile and policy (`8de4987`), reconciliation with ledger trades (`79f1ea6`), worker scheduling and Discord relay (`933dd41`), daily journal integrity notice (`f2f54a5`), guarded LLM narrative (`59f41c8`) | done |
| 6 | Evaluation library (`5109659`), household-flow forecasts with pre-registered comparison and Performance view (`45c265b`), counterfactuals do-nothing vs followed (`1d8049f`) | done; evidence accrues monthly |
| 7 | Investments page (`8a5b2e9`), monthly report API (`20c808e`), settings and classification UI (`43c2fce`), E2E in demo (`5b3d08a`), Performance, monthly report, Flash, simulation and research lab pages (`f169c48`), shared contracts with mode guards and per-order simulation detail (`2f93d95`), every surface reads the current decision (`4644e9d`), demo Radar restored (`e23bac0`), graph explorer (`45379d7`) | done; E2E 70 passed, visual matrices re-baselined locally |
| 8 | Shadow research lab: hypotheses scored as forecasts, theses, discarded opportunities (`a67d456`) | done (API) |
| 9 | Automation foundations, simulation only (`9469594`) | done |
| 10 | Operations guide (`744fd74`); legacy recommendation channels retired behind a rollback flag, chat grounded on decision episodes, no data dropped (`3da2cb0`, `4644e9d`); security review of the latest lots, chat figure-check gaps closed and model context without identifiers (`009f893`); final report (`FINAL_REPORT.md`) | done |

## Decisions taken during implementation

- Tax parameters live in the code-versioned tax rule set (`packages/finance-engine/src/tax/rules.ts`, dated, sourced, verified) and are resolved at the decision date; `reg_rule` holds savings rates, caps and calendar deadlines only. One source per parameter.
- A sale is never recommended on an unknown tax bill: it becomes a REVIEW naming the missing data. The only approximation (broker cost basis at the flat tax for a CTO line the trade history does not cover) is labelled.
- The CTO trade history is used for an instrument only when the reconstructed position equals the holdings; crypto taxes stay unknown until a complete household history exists.
- Allocation (contributions, rebalancing) abstains while a material core line is unclassified or unvalued; the owner classifies instruments, and the declaration is a point-in-time fact.
- Daily decision runs append an episode only when what the owner would be told changes.
- Venues and tokens are `unknown` (never `authorized`) when the registers are missing or older than 7 days; a fresh authorisation wins over a struck-off record.
- Reconciliation responses (matched ledger trades) are distinct from the owner's own answers and take precedence as facts.
- The lab and the forecast registry never feed the core engine; an edge is only claimed when a pre-registered anytime-valid test rejects.
- Execution is simulation only; the database refuses any other environment and no broker adapter exists.
- The graph projection shares the existing Neo4j Community database with the knowledge service under its own label; Neo4j is never backed up on its own because the journal rebuilds it. The knowledge service, quant service and Qdrant stay: the household graph does not replace the research corpus they serve, so removing them would remove a working capability without a verified replacement.
- Shared-database test suites anchor their register snapshots to the real clock; the test database was recreated from the migrations after a migration edited during development had left it without a column.

## Blocked external actions

| Action | Reason | What exists instead |
|---|---|---|
| Production deployment | No access to Dokploy/VPS | Local validation; deployment checklist in the final report |
| Production PostgreSQL backup and restore test, offsite copy, WAL archiving | No production access | `scripts/db-backup.ts`, verified locally (133 tables, decision chain recomputed); procedure in `docs/operations.md` |
| Binance, IBKR, Trade Republic history exports with real credentials | Credentials only in production env | CLIs under `scripts/exports`, tested with fakes |
| Token rotation and CDN cache purge after the SSR token fix | No production or CDN access | Fix committed (`513e61f`, `b8c67f5`); steps to run listed in the final report |
| `.env.example` updates for the new variables | Sandbox forbids reading `.env.*` files | Variables documented in `docs/configuration.md` and `docker-compose.prod.yml`: `DECISION_CYCLE_*`, `DECISION_MONTHLY_*`, `NOTIFICATION_RELAY_*`, `DISCORD_WEBHOOK_*`, `REGULATORY_REGISTERS_*`, `FORECASTS_ENABLED`, `LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED`, `GRAPH_PROJECTION_*`, `NEO4J_TX_LOG_RETENTION`, `NEO4J_TX_TIMEOUT` |
| Graph bake-off re-run on the VPS and graph projection in production | No production access | Bake-off harness (`scripts/graph-bakeoff`), projection verified locally against Neo4j 5.26; enablement and rebuild steps in `docs/operations.md` |
| Database role hardening (application role unable to lift the append-only guard) | Needs database administration in production | Procedure in `docs/operations.md`; the chain head in backups and the monthly Discord message is the external anchor meanwhile |
| Live language-model calls (narrative, chat) | No API key in this environment, by design | Prompts, verifiers and fallbacks tested with fake clients; the features stay off until enabled |

## Validations that need calendar time

| Validation | Mechanism | Earliest meaningful result |
|---|---|---|
| Household-flow forecast skill | Two pre-registered models, monthly issuance and resolution, e-process on clipped scaled CRPS differences (`45c265b`) | Several years of monthly rounds (≈ 60 consistently better rounds for a large effect) |
| Owner judgment calibration | Lab hypotheses scored with Brier against 0.5 (`a67d456`) | Dozens of resolved hypotheses |
| Decision quality vs passive policy | Hash-chained episodes, reconciliation with trades, adherence statistics | Months of monthly cycles |
| Regulatory detector accuracy | Daily register snapshots and state changes (`97f9f2e`) | First real status changes |
| Serving graph stability | Pre-registered criterion: 30 days under the memory cap on the VPS; daily verification snapshots (`graph_snapshot`) | 30 days after enabling `GRAPH_PROJECTION_ENABLED` in production |
