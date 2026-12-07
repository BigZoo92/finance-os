# Requirements registry

Every named capability of the mission and its three annexes, with a stable ID. Owners update their rows; the lead verifies before a status changes.
Statuses: `implemented-verified`, `implemented-fixture-verified`, `implemented-awaiting-credentials`, `implemented-awaiting-data`, `blocked-external`, `superseded-by-equivalent`, `rejected-with-evidence`, `in-progress`, `not-started`.
Format: `ID | capability | owner | status | evidence (paths, tests) | note`.

## Platform (P) — mission §3 to §5, annex A §5 §6

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| P-01 | BigZoo-OS rebrand (title, metadata, manifest, README, nav) without blind identifier replacement | platform | implemented-verified | `components/brand/brand.ts`, `brand-mark.tsx`, `__root.tsx`, `login.tsx`, `public/manifest.json`, README, DESIGN.md; e2e `bigzoo-shell.spec.ts` (titles, login heading) | Internal identifiers unchanged; production title default `VITE_APP_TITLE=finance-os` in release.yml and compose needs the lead patch |
| P-02 | Hub at `/` with domain map, Finance cockpit at `/finance`, old URLs preserved | platform | implemented-verified | `routes/_app/index.tsx` (hub), `routes/_app/finance/index.tsx`; `-route-domains.test.ts`; e2e `bigzoo-shell`, `shell-qa`, `ui3-core-finance`, `csp`, `demo-smoke`, `ui7-global-qa` | Owner signals: Finance Powens status only (existing read); other domains add theirs later |
| P-03 | Domain registry, domain-aware shell, desktop and mobile nav, palette, breadcrumbs | platform | implemented-verified | `domains/registry.ts` (resolveRouteDomain/Layout), `domains/nav.ts`, `components/shell/*` (switcher, palette, mobile Univers); `nav.test.ts`, `command-palette.test.ts`, `-_app.test.tsx`; e2e switcher | Breadcrumb: mobile top row shows BigZoo-OS / domain |
| P-04 | Domain accent tokens (Finance orange, Home green/teal, Rift, Chess) with contrast proof, light and dark | platform | implemented-verified | `packages/styled-system/src/preset.ts` (DOMAIN_PALETTES, `_domain*` conditions); `packages/ui/src/lib/domain-contrast.test.ts` (34 checks); DESIGN.md Domains | Finance light accent 3.20:1 on canvas: indicator only (unchanged primary) |
| P-05 | Persistent `Mode démo` / `Données fictives` badge on all demo routes, deep links and exports | platform | implemented-verified | Shell `ModeBadge` and `MobileTopBar` render `DemoModeBadge` on finance/home routes for visitors; e2e `bigzoo-shell` (desktop and mobile, /finance and /depenses deep links), `admin-live` (absent for owner) | Exports: no export surface in platform scope |
| P-06 | Provenance labels public / privé / démo, `Non configuré` state | platform | implemented-verified | `domains/shared/provenance.tsx` (stable props), `domain-scope.ts`; hub and switcher scope labels; `nav.test.ts` |  |
| P-07 | Server-derived access contexts (demo, public, owner), allowlist DTOs, cache separation | lead + domains | not-started | | |
| P-08 | Immersive layout option for full-bleed scenes | platform | implemented-verified | `routes/_app.tsx` (`data-layout`, immersive main), `top-navbar.tsx`, `mobile-nav.tsx` (floating bars); `-_app.test.tsx` | Visual check pending a first immersive route (rift or chess) |
| P-09 | Bundle isolation: no three / chess libs in shell, Finance or Home chunks (enforced check) | platform | implemented-verified | `scripts/check-client-bundle.mjs` (TanStack Start manifest + chunk graph), `check-client-bundle.test.mjs` (positive and negative); passes on the current build | Pre-existing exception: lazy three core of the Finance Mémoire graph (dynamic import only) |
| P-10 | Repo rename plan `bigzoo-os` (remote, GHCR, CI, Dokploy, callbacks, volumes) | lead | in-progress | `docs/bigzoo-os/rename-plan.md` (inventory, automatic vs owner steps, rollback) | Plan written by platform; execution is the owner |
| P-11 | Dependency graph visualizations (packages, tasks, runtime) and boundary enforcement for new domains | lead | not-started | | |
| P-12 | BigZoo Atlas (optional bonus), Evidence Lens, Insight-to-Action, Data Art Gallery | platform + domains | not-started | | optional |
| P-13 | Login reachable without walls, logout and back navigation reveal nothing private | platform | implemented-verified | Hub `Se connecter` link (e2e `bigzoo-shell`); `domains/shared/auth-transition.ts` + test (all non-auth queries cleared, loaders re-run on logout) |  |

## Home (H) — annex A §7 §8

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| H-01 | Daily kWh consumption, history, monthly totals, MoM comparison, daily average, trends | home | implemented-awaiting-credentials | packages/home/src/overview.ts, demo.test.ts, apps/web/src/domains/home | Fixture-verified end to end; live path needs HOME_CONSO_API_TOKEN/PRM and migration 0055 |
| H-02 | Intraday load curve when authorized | home | implemented-awaiting-credentials | normalize.ts (DST 46/50 intervals), intraday-curve.tsx, normalize.test.ts | Off by default (HOME_LOAD_CURVE_ENABLED), needs the Enedis hourly collection |
| H-03 | Tariff model: base, HP/HC, effective dates, subscription, taxes, versions, estimate labelling | home | implemented-verified | tariff.ts, tariff.test.ts, /home/tariffs routes + tests, tariff-panel.tsx | Integer micro-euros; owner-configured only; demo tariffs flagged fictional; cost label always Estimation |
| H-04 | Conso API adapter (current endpoints, token + PRM, inclusive/exclusive ranges), schema validation | home | implemented-awaiting-credentials | provider/conso-api-client.ts, conso-api-client.test.ts, PROVIDERS.md | Mesure synchrone V2 types, pointId/dateDebut/dateFin, Zod per contract, 9-code error taxonomy, provider policy; never run live |
| H-05 | MyElectricalData evaluation (fallback or rejection with evidence) | home | rejected-with-evidence | packages/home/PROVIDERS.md | Same Enedis V2 upstream, second consent, tighter quota, unstable public contract (seen 2026-12-07) |
| H-06 | Idempotent persistence, corrections, Europe/Paris and DST, missing days, exact units | home | implemented-awaiting-data | packages/db/src/schema/home.ts, apps/worker/src/home/repository.ts (+ integration test gated by TEST_DATABASE_URL), sync.test.ts, time.test.ts | Unit-verified with in-memory store; PostgreSQL test not run (migration 0055 pending) |
| H-07 | Backfill, incremental daily sync, throttled manual refresh, consent and credential states | home | implemented-awaiting-credentials | sync.ts, home-energy-job.ts + tests, /home/energy/refresh | Worker registration patch pending (lead) |
| H-08 | Freshness, last sync, incomplete data indicators | home | implemented-fixture-verified | overview.ts freshness, status.ts health, maison-page.tsx strip | |
| H-09 | Demo dataset and full demo UX | home | implemented-fixture-verified | packages/home/src/demo.ts, demo.test.ts, router.test.ts (forbidden db/repository), -maison.test.tsx | 2024-11-01 to 2026-12-06, missing 2026-11-18, correction 2026-11-25, DST curves, tariff change 2026-02-01 |
| H-10 | Premium energy UI with Home identity | home | implemented-fixture-verified | apps/web/src/domains/home/components, routes/_app/maison | Uses domain.accent tokens (Home values set by platform), table alternatives, screenshots desktop dark and mobile light checked |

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
| L-02 | Ingestion with region routing, PUUID, rate limits, resume, provenance | rift + collector | implemented-fixture-verified | `apps/collector/internal/riot/` (`riot_test.go`, `ratelimit_test.go`), `contracts/ingest-target.schema.json` | Collector side: platform vs regional routing, Account-V1 to PUUID, header-driven limits per routing value and method, budget resume, pseudonymized participants, opt-in cohort. Live run awaits `RIOT_API_KEY`; normalizer side is rift's |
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
| C-01 | PubAPI inventory, data availability matrix | chess + collector | in-progress | apps/worker/src/chess/normalize.ts | Archive fields used: url, pgn, rules, time_class, end_time, white/black username. Matrix to finish with the collector |
| C-02 | Sync: backfill, incremental, ETag/Last-Modified, dedupe, checkpoint, User-Agent | collector | implemented-fixture-verified | `apps/collector/internal/chesscom/chesscom_test.go`, `internal/collect/`, `internal/pgstore/` | Serial PubAPI calls, contact User-Agent, conditional requests, closed months fetched once, current and previous revalidated, idempotent on (provider, resource_key, content_sha256). Live run awaits `CHESSCOM_CONTACT` and a target row |
| C-03 | PGN parsing, legal reconstruction, variants rejected explicitly (Rust) | chess | implemented-verified | crates/chess-core/src/{pgn,game,position}.rs, tests/{rules,properties,contracts}.rs | cozy-chess (MIT), proptest round trip, golden fixture contracts/fixtures/chess-game |
| C-04 | Stockfish UCI pipeline: progressive budgets, cache keyed by version/config, mate/WDL/perspective | chess | implemented-verified | crates/chess-core/src/{uci,analysis}.rs, tests/engine.rs, contracts/fixtures/chess-analysis | Stockfish 19 (official sf_19) runs the showcase; fake UCI engine for contract tests |
| C-05 | Move-level metrics, own accuracy methodology (not Chess.com's) | chess | implemented-verified | packages/chess/src/game-view.ts, metrics.test.ts | 100 x exp(-5 x ES loss), capped CPL, own classes |
| C-06 | Performance Cockpit with cross-filtering, coverage, freshness | chess | implemented-fixture-verified | packages/chess/src/collection.ts, apps/web/src/routes/_app/chess/index.tsx | URL cross-filters, coverage, freshness |
| C-07 | Chess DNA, sculpture, archetypes, time comparisons | chess | in-progress | packages/chess/src/dna.ts, apps/web/src/domains/chess/sculpture.tsx | 9 dimensions with formula/n/limits, archetypes, 2D sculpture. R3F sculpture not done |
| C-08 | Mind Lab: tilt proxies, endurance, decision, risk, resilience, circadian, private journal | chess | implemented-fixture-verified | packages/chess/src/mind-lab.ts, routes/_app/chess/mind-lab.tsx | Journal owner-only, needs migration 0058 |
| C-09 | Opening Universe, transpositions, repertoire gaps | chess | implemented-fixture-verified | packages/chess/src/opening-universe.ts, routes/_app/chess/ouvertures.tsx | 2D galaxy, transpositions by key. 3D galaxy not done |
| C-10 | Ghost Board, heatmaps, flow fields | chess | implemented-fixture-verified | packages/chess/src/space.ts, routes/_app/chess/espace.tsx | Heatmap, trajectories, piece filter, orientation. Flow field computed, not drawn |
| C-11 | Tilt Landscape (3D terrain plus 2D view) | chess | in-progress | packages/chess/src/space.ts (tiltTerrain), domains/chess/sculpture.tsx | 2D terrain done. R3F terrain not done |
| C-12 | Multiverse of engine alternatives, practice mode | chess | implemented-fixture-verified | packages/chess/src/analysis-views.ts, routes/_app/chess/parties.$gameId.tsx | Deep MultiPV branches hidden until reveal. 3D boards not done |
| C-13 | Chess Twin (position similarity with baseline) | chess | in-progress | packages/chess/src/twin.ts, stats.test.ts | Feature vectors and exact kNN tested. No UI, no baseline evaluation yet |
| C-14 | Chronoscope (clocks, increments, complexity) | chess | implemented-fixture-verified | packages/chess/src/analysis-views.ts, game-view.ts | Increments, missing clocks stay null |
| C-15 | Blunder Museum with motifs and recurring-mistake graph | chess | implemented-fixture-verified | packages/chess/src/museum.ts, museum.test.ts, routes/_app/chess/galerie.tsx | Heuristic motifs on engine reply, recurring graph, quarterly trend |
| C-16 | Hall of Glory and exports | chess | implemented-fixture-verified | packages/chess/src/glory.ts, GET /chess/games/:id/poster.svg | Deterministic SVG posters. PNG export not done |
| C-17 | Piece Atlas | chess | implemented-fixture-verified | packages/chess/src/space.ts (pieceAtlas) |  |
| C-18 | Endgame Lab (Syzygy evaluated) | chess | implemented-fixture-verified | packages/chess/src/endgame.ts | Syzygy evaluated and documented (size), not installed |
| C-19 | Viz Lab: Advantage Flow, Pressure Matrix, Mistake Constellation, Rating Fingerprint, Decision Velocity, Chess Weather, Seismograph, Pawn Skeleton, Game Genome, Chaos Index | chess | implemented-fixture-verified | packages/chess/src/vizlab.ts, routes/_app/chess/decouvertes.tsx | 10 datasets with definitions. Sankey and fingerprint drawn as ranked bars and curve |
| C-20 | AI Coach, evidence-first, works without LLM | chess | implemented-fixture-verified | packages/chess/src/coach.ts, GET /chess/owner/coach | Deterministic, evidence, n, limits. LLM off, owner only |
| C-21 | Training Forge: exercises, spaced repetition, mastery | chess | implemented-fixture-verified | packages/chess/src/training.ts, routes/_app/chess/entrainement.tsx | SM-2, adaptive difficulty, mastery. Transfer computed in package, not shown |
| C-22 | Personal Research Lab (effect sizes, uncertainty, multiple comparisons) | chess | implemented-fixture-verified | packages/chess/src/research.ts, stats.ts | Hedges g, Welch, BH, cluster bootstrap |
| C-23 | Time Machine and retrospectives | chess | implemented-fixture-verified | packages/chess/src/time-machine.ts, routes/_app/chess/parcours.tsx |  |
| C-24 | Predictive models only when they beat a baseline | chess | implemented-fixture-verified | packages/chess/src/predict.ts | Showcase: form model rejected (Brier 0.2444 vs Elo baseline 0.2423), not displayed as a prediction |
| C-25 | Licenses: Stockfish GPL, datasets, unaffiliated notice | chess | in-progress | crates/chess-core/README.md, domains/chess/frame.tsx | Unaffiliated notice shown. third-party-notices patch requested from lead |

## Polyglot and quality (Q)

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| Q-01 | Rust brick: chess-core crate with gates and contract fixtures | chess | implemented-verified | crates/chess-core (fmt, clippy -D warnings, 39 tests, release build) | moon.yml runInCI false until the CI job lands |
| Q-02 | Go brick: collector service with gates and contract fixtures | collector | implemented-fixture-verified | `apps/collector/` (moon `collector:*`), `contracts/ingest-*`, `packages/db/src/schema/ingest.test.ts` | gofmt, vet, race tests, build, mod verify and tidy drift pass. Not run here: govulncheck (denied in session), image build (no Docker), pgx integration test (no Postgres) |
| Q-03 | Benchmarks Rust/Go vs TS baseline with same data | chess + collector | implemented-verified |crates/chess-core/README.md#benchmark; `apps/collector/BENCHMARK.md`, `apps/collector/bench/` | Rust 9.96 ms vs chess.js 174.1 ms, 72 games, Apple M5 (chess part); Go half measured: 3× lower RSS and ~12× faster start than the TS loop, about 15 % lower JSON throughput. TS ran on Node 24 (Bun unavailable). Rust half is chess's |
| Q-04 | E2E scenarios 1 to 8 of mission §9.1 | qa | not-started | | |
| Q-05 | Performance budgets measured per domain | qa | not-started | | |
| Q-06 | Independent security review of access boundaries | qa | not-started | | |
| Q-07 | Every active skill exercised individually with evidence | lead | not-started | | |
| Q-08 | French operational handoff tutorial | lead | not-started | | |
