# Requirements registry

Every named capability of the mission and its three annexes, with a stable ID. Owners update their rows; the lead verifies before a status changes.
Statuses: `implemented-verified`, `implemented-fixture-verified`, `implemented-awaiting-credentials`, `implemented-awaiting-data`, `blocked-external`, `superseded-by-equivalent`, `rejected-with-evidence`, `in-progress`, `not-started`.
Format: `ID | capability | owner | status | evidence (paths, tests) | note`.

## Platform (P) — mission §3 to §5, annex A §5 §6

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| P-01 | BigZoo-OS rebrand (title, metadata, manifest, README, nav) without blind identifier replacement | platform | not-started | | |
| P-02 | Hub at `/` with domain map, Finance cockpit at `/finance`, old URLs preserved | platform | not-started | | |
| P-03 | Domain registry, domain-aware shell, desktop and mobile nav, palette, breadcrumbs | platform | not-started | | |
| P-04 | Domain accent tokens (Finance orange, Home green/teal, Rift, Chess) with contrast proof, light and dark | platform | not-started | | |
| P-05 | Persistent `Mode démo` / `Données fictives` badge on all demo routes, deep links and exports | platform | not-started | | |
| P-06 | Provenance labels public / privé / démo, `Non configuré` state | platform | not-started | | |
| P-07 | Server-derived access contexts (demo, public, owner), allowlist DTOs, cache separation | lead + domains | not-started | | |
| P-08 | Immersive layout option for full-bleed scenes | platform | not-started | | |
| P-09 | Bundle isolation: no three / chess libs in shell, Finance or Home chunks (enforced check) | platform | not-started | | |
| P-10 | Repo rename plan `bigzoo-os` (remote, GHCR, CI, Dokploy, callbacks, volumes) | lead | not-started | | |
| P-11 | Dependency graph visualizations (packages, tasks, runtime) and boundary enforcement for new domains | lead | not-started | | |
| P-12 | BigZoo Atlas (optional bonus), Evidence Lens, Insight-to-Action, Data Art Gallery | platform + domains | not-started | | optional |
| P-13 | Login reachable without walls, logout and back navigation reveal nothing private | platform | not-started | | |

## Home (H) — annex A §7 §8

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| H-01 | Daily kWh consumption, history, monthly totals, MoM comparison, daily average, trends | home | not-started | | |
| H-02 | Intraday load curve when authorized | home | not-started | | |
| H-03 | Tariff model: base, HP/HC, effective dates, subscription, taxes, versions, estimate labelling | home | not-started | | |
| H-04 | Conso API adapter (current endpoints, token + PRM, inclusive/exclusive ranges), schema validation | home | not-started | | |
| H-05 | MyElectricalData evaluation (fallback or rejection with evidence) | home | not-started | | |
| H-06 | Idempotent persistence, corrections, Europe/Paris and DST, missing days, exact units | home | not-started | | |
| H-07 | Backfill, incremental daily sync, throttled manual refresh, consent and credential states | home | not-started | | |
| H-08 | Freshness, last sync, incomplete data indicators | home | not-started | | |
| H-09 | Demo dataset and full demo UX | home | not-started | | |
| H-10 | Premium energy UI with Home identity | home | not-started | | |

## Reliability (R) — annex A §9 to §12

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| R-01 | Provider state model with hysteresis (healthy, delayed, degraded, unavailable, auth required, disabled, broken) | reliability | implemented-fixture-verified | `packages/integrations/src/state.ts`, `state.test.ts`, `providers.ts` | Live once migration 0054 and the worker wiring patch land |
| R-02 | Execution history, incidents, dedupe, cooldown, recovery | reliability | implemented-fixture-verified | `incidents.ts`, `runtime.ts`, `store/drizzle-store.ts`, `e2e.test.ts` | Drizzle store typechecked, not run against PostgreSQL |
| R-03 | Discord: reuse existing webhook, incident events, aggregation, redaction, bounded retry | reliability | implemented-fixture-verified | `notify/notices.ts`, `runtime.ts#publishNotice`, `apps/worker/src/reliability/reliability.test.ts` | Dry run by default; live mode reuses the `discord_system` relay and `DISCORD_WEBHOOK_SYSTEM_URL` |
| R-04 | Ops dashboard for integrations health (admin only) | reliability | implemented-fixture-verified | `apps/api/src/routes/ops/reliability.ts` + test, `apps/web/src/components/reliability/reliability-panel.tsx`, `features/reliability/view-model.test.ts` | Not checked in a browser |
| R-05 | Incident classification (transient vs repairable vs config/consent) | reliability | implemented-verified | `provider-runtime/src/run-report.ts` + test, `incidents.ts#isRepairable` |  |
| R-06 | Sanitized evidence bundle, prompt-injection safe | reliability | implemented-verified | `evidence.ts`, `repair/task.ts`, injection assertions in `e2e.test.ts` and `units.test.ts` |  |
| R-07 | Codex mode A (no API key): task artefact, issue/PR preparation, notification | reliability | implemented-verified | `repair/executors.ts#createTaskArtefactExecutor`, `infra/repair/dry-run.ts` | Zero cost, no key |
| R-08 | Codex mode B (subscription runner) evaluated against official docs, disabled unless proven | reliability | implemented-fixture-verified | `repair/executors.ts#createSubscriptionRunnerExecutor`, `docs/bigzoo-os/reliability.md` (Codex research) | Off by default, refused in CI and containers; docs allow ChatGPT auth only on trusted private runners |
| R-09 | Codex mode C (paid API) opt-in with budgets, disabled by default | reliability | implemented-fixture-verified | `repair/executors.ts#createPaidApiExecutor`, budget test in `units.test.ts` | Off by default, no client wired |
| R-10 | Deterministic risk policy gate, independent checks, auto-merge opt-in, rollback prepared | reliability | implemented-verified | `repair/policy-gate.ts`, `infra/repair/gate.ts`, `orchestrator.ts` (`submitCiResult`, `recordDeployValidation`) | Workflow example `infra/repair/codex-repair.example.yml` not placed |
| R-11 | Kill switches, one repair per fingerprint, no recursion, audit history | reliability | implemented-verified | `repair/orchestrator.ts`, `repair_*` tables, `e2e.test.ts` |  |
| R-12 | Synthetic end-to-end repair test (dangerous patch blocked, CI fail, kill switch) | reliability | implemented-verified | `packages/integrations/src/e2e.test.ts` | bun test, no network |
| R-13 | Adapt Riot, Chess.com, Enedis to the shared runtime | reliability + domains | in-progress | `toProviderRunReport`, `apps/worker/src/reliability/finance-adapters.ts`, registry entries for enedis, chesscom, riot | Domain and collector `recordRun` calls pending (patch in the reliability report) |

## Rift (L) — annex B

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| L-01 | Riot API inventory and policy (Account, Summoner, League, Mastery, Match, Timeline, Challenges, DDragon) | rift | not-started | | |
| L-02 | Ingestion with region routing, PUUID, rate limits, resume, provenance | rift + collector | not-started | | |
| L-03 | Synthetic showcase dataset covering every journey | rift | not-started | | |
| L-04 | Summoner Universe entry sequence and cockpit | rift | not-started | | |
| L-05 | Player DNA (combat, economy, macro, adaptation) and sculpture with time evolution | rift | not-started | | |
| L-06 | Champion DNA galaxy and Champion Soulmate recommender | rift | not-started | | |
| L-07 | Champion Pool Laboratory | rift | not-started | | |
| L-08 | Rift Replay Lab, Time Travel, observed vs interpolated | rift | not-started | | |
| L-09 | Rift Heatmap modes | rift | not-started | | |
| L-10 | Gold & XP Terrain | rift | not-started | | |
| L-11 | Moment Explorer | rift | not-started | | |
| L-12 | Statistical Twin and Twin Universe with sample sizes | rift | not-started | | |
| L-13 | Alternative Reality Lab and Multiverse Viewer (observational, non-causal) | rift | not-started | | |
| L-14 | Meta Intelligence, Meta Observatory, Meta Weather | rift | not-started | | |
| L-15 | Build Explorer | rift | not-started | | |
| L-16 | Meta Genome | rift | not-started | | |
| L-17 | Patch Impact, Personal Patch Impact, Patch Time Machine | rift | not-started | | |
| L-18 | Pattern Detector and Pattern Room (confidence, sample size, multiple comparisons) | rift | not-started | | |
| L-19 | Adaptive AI Coach and Coaching Studio (evidence-first, works without LLM) | rift | not-started | | |
| L-20 | Progression Quests, Quest Constellation, Personal Mastery Tree | rift | not-started | | |
| L-21 | Champion Mastery Universe, Museum, Evolution | rift | not-started | | |
| L-22 | Duo Intelligence and Duo Constellation with consent | rift | not-started | | |
| L-23 | Rift Museum, Year in the Rift, Data Memories | rift | not-started | | |
| L-24 | AI Data Storyteller, Personal Esports Documentary (no fake clips) | rift | not-started | | |
| L-25 | Experimental Lab: archetypes, trajectory clustering, visual similarity, ecosystem graph, meta anomalies, research notebook | rift | not-started | | |
| L-26 | Experiences: Data Nebula, Match DNA, Performance Ocean, Temporal Wormhole, Champion Gravity, Statistical Mirrors, Patch Shockwave, Decision Forest, Data Sculpture Studio, Infinite Rift | rift | not-started | | |
| L-27 | Proactive insights, user-controlled | rift | not-started | | |
| L-28 | Legal pages for real collection (privacy, terms, Riot notice) | rift | not-started | | |
| L-29 | Publication settings and public preview | rift | not-started | | |

## Chess (C) — annex C

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| C-01 | PubAPI inventory, data availability matrix | chess + collector | not-started | | |
| C-02 | Sync: backfill, incremental, ETag/Last-Modified, dedupe, checkpoint, User-Agent | collector | not-started | | |
| C-03 | PGN parsing, legal reconstruction, variants rejected explicitly (Rust) | chess | not-started | | |
| C-04 | Stockfish UCI pipeline: progressive budgets, cache keyed by version/config, mate/WDL/perspective | chess | not-started | | |
| C-05 | Move-level metrics, own accuracy methodology (not Chess.com's) | chess | not-started | | |
| C-06 | Performance Cockpit with cross-filtering, coverage, freshness | chess | not-started | | |
| C-07 | Chess DNA, sculpture, archetypes, time comparisons | chess | not-started | | |
| C-08 | Mind Lab: tilt proxies, endurance, decision, risk, resilience, circadian, private journal | chess | not-started | | |
| C-09 | Opening Universe, transpositions, repertoire gaps | chess | not-started | | |
| C-10 | Ghost Board, heatmaps, flow fields | chess | not-started | | |
| C-11 | Tilt Landscape (3D terrain plus 2D view) | chess | not-started | | |
| C-12 | Multiverse of engine alternatives, practice mode | chess | not-started | | |
| C-13 | Chess Twin (position similarity with baseline) | chess | not-started | | |
| C-14 | Chronoscope (clocks, increments, complexity) | chess | not-started | | |
| C-15 | Blunder Museum with motifs and recurring-mistake graph | chess | not-started | | |
| C-16 | Hall of Glory and exports | chess | not-started | | |
| C-17 | Piece Atlas | chess | not-started | | |
| C-18 | Endgame Lab (Syzygy evaluated) | chess | not-started | | |
| C-19 | Viz Lab: Advantage Flow, Pressure Matrix, Mistake Constellation, Rating Fingerprint, Decision Velocity, Chess Weather, Seismograph, Pawn Skeleton, Game Genome, Chaos Index | chess | not-started | | |
| C-20 | AI Coach, evidence-first, works without LLM | chess | not-started | | |
| C-21 | Training Forge: exercises, spaced repetition, mastery | chess | not-started | | |
| C-22 | Personal Research Lab (effect sizes, uncertainty, multiple comparisons) | chess | not-started | | |
| C-23 | Time Machine and retrospectives | chess | not-started | | |
| C-24 | Predictive models only when they beat a baseline | chess | not-started | | |
| C-25 | Licenses: Stockfish GPL, datasets, unaffiliated notice | chess | not-started | | |

## Polyglot and quality (Q)

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| Q-01 | Rust brick: chess-core crate with gates and contract fixtures | chess | not-started | | |
| Q-02 | Go brick: collector service with gates and contract fixtures | collector | not-started | | |
| Q-03 | Benchmarks Rust/Go vs TS baseline with same data | chess + collector | not-started | | |
| Q-04 | E2E scenarios 1 to 8 of mission §9.1 | qa | not-started | | |
| Q-05 | Performance budgets measured per domain | qa | not-started | | |
| Q-06 | Independent security review of access boundaries | qa | not-started | | |
| Q-07 | Every active skill exercised individually with evidence | lead | not-started | | |
| Q-08 | French operational handoff tutorial | lead | not-started | | |
