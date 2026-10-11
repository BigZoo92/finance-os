# Implementation status — Finance-OS Intelligence

> Living status of the build of the architecture described in `MASTER_BLUEPRINT.md`, kept in the repository at the owner's explicit request (2026-10-10) so that the work survives context compaction and session changes. It records the current state, the open lots and the blocked external actions; Git history records the details. Update it at the end of every lot.

## Mandate

- Owner approval on 2026-10-10 of the architecture « cœur certain, satellite prouvé, graphe d'états », with authorization to implement end to end, refactor, migrate, test and commit.
- Hard limits: no real financial order, withdrawal, transfer or crypto exchange; no live or paper trading connection without a separate written authorization; no irreversible production data deletion without a verified restore; no security bypass; no secret in logs, reports, commits or conversations; blocked external actions are marked as blocked, never simulated.

## Environment facts

- Local Docker daemon reachable outside the sandbox: used for disposable PostgreSQL 16, Neo4j and FalkorDB test instances only (container names prefixed `finance-os-test-` or `finance-os-bench-`; the owner's stopped dev containers `finance-os-*` and other projects' containers are never touched). The containers stop when the host restarts; `docker start finance-os-test-pg` brings the test database back (port 55432).
- Database integration tests run with `TEST_DATABASE_URL` (skipped otherwise). The decision-cycle test creates and drops its own database because "the latest decision" is global.
- Work happens on branch `intelligence/v1` (created from `main` at `b89dfdd`, identical to the studied commit `8dc6ebe`); commits are local, nothing is pushed.
- `.claude/settings.local.json` predates the session (2026-10-01), holds only Claude Code permission and MCP settings, and is ignored by the owner's global git ignore: nothing to fix.
- No access to production (Dokploy, VPS, production `.env`): production deployment, production backups and provider exports with real credentials are **blocked**.

## Lots

| Lot | Scope | Status |
|---|---|---|
| 0 | Status journal, local test infrastructure | done |
| 1 | Security: SSR credentials (`513e61f`), SSR security and cache headers (`b8c67f5`), token only on declared service routes (`00d2052`), admin reads never fall back to demo data and failed SSR queries are not serialized (`efe81b8`) | done for the web/API boundary; public-path review of remaining loaders (Coûts, IA, Chat, Mémoire, Social, Trading Lab still serialize failed queries) open |
| 2 | Data protection: provider history exporters and raw archive sink (`1034a85`); backup and verified restore procedure; register snapshots | exporters done (untested against real providers: blocked); backup/restore pending; registers in progress |
| 3 | Point-in-time ledger core (`e093e77`), decision layer (`d0646ed`), research/graph journal/simulation schemas (`70a3c24`), read paths and alias dedup (`2b6d062`); ingestion double-write and backfill from syncs | core done; ingestion in progress |
| 4 | Temporal graph: bake-off, projection, state-change detector, exposure and provenance queries | bake-off in progress |
| 5 | Deterministic core engine (`54f02da`), French tax engine wired into sale pricing (`bf58f37`, `2ffc4d3`), decision cycle, hash-chained episodes, Flash policy, P1 outbox, API endpoints and deterministic demo (`3884200`) | done; regulatory evaluator wiring pending (venues and tokens report "unknown" until then) |
| 6 | Evaluation library (`5109659`); forecast registry use, champion/challenger, counterfactuals, Performance | library done; rest pending |
| 7 | Product: Investments page on the decision view, decision history, Flash list, owner responses, monthly report, Discord relay | pending |
| 8 | Shadow research lab | pending |
| 9 | Automation foundations (simulation only): intents, risk controls, kill switch, reconciliation | schema only (`70a3c24`) |
| 10 | Retirement of superseded components, documentation, operations guide | pending |

## Decisions taken during implementation

- Tax parameters (PFU, social levies, crypto rate, thresholds) live in the code-versioned tax rule set (`packages/finance-engine/src/tax/rules.ts`, dated, sourced, verified) and are resolved at the decision date; the `reg_rule` table holds savings rates, caps and calendar deadlines only. One source per parameter.
- A sale is never recommended on an unknown tax bill: it becomes a REVIEW naming the missing data. The only approximation (broker cost basis at the flat tax for a CTO line the trade history does not cover) is labelled in the explanation.
- The CTO trade history is used for an instrument only when the reconstructed position equals the holdings; crypto taxes stay unknown until a complete household history exists.
- An ETF without a declared asset class is reported as a data-quality issue, never guessed. An owner classification path is still to build.
- Daily decision runs append an episode only when what the owner would be told changes (fingerprint of verdict, recommendations, amounts, deadlines, issues).

## Blocked external actions

| Action | Reason | What exists instead |
|---|---|---|
| Production deployment | No access to Dokploy/VPS | Local validation; deployment checklist to write in the operations guide |
| Production PostgreSQL backup and restore test | No production access | Local backup/restore procedure (pending, lot 2) |
| Binance, IBKR, Trade Republic history exports with real credentials | Credentials only in production env | CLIs under `scripts/exports` ready, tested with fakes |
| Token rotation and CDN cache purge after the SSR token fix | No production or CDN access | Fix committed (`513e61f`, `b8c67f5`); rotation steps to document |

## Validations that need calendar time

| Validation | Mechanism | Earliest meaningful result |
|---|---|---|
| Forecast skill of any model | Evaluation library (`5109659`): e-process vs baseline, calibration | Hundreds of resolved forecasts (≈ 600 rounds for a 55 % hit-rate canary) |
| Decision quality vs passive policy | Hash-chained episodes + owner responses (to be scored) | Months of monthly cycles |
