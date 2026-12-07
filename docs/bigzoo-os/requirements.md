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
| R-01 | Provider state model with hysteresis (healthy, delayed, degraded, unavailable, auth required, disabled, broken) | reliability | not-started | | |
| R-02 | Execution history, incidents, dedupe, cooldown, recovery | reliability | not-started | | |
| R-03 | Discord: reuse existing webhook, incident events, aggregation, redaction, bounded retry | reliability | not-started | | |
| R-04 | Ops dashboard for integrations health (admin only) | reliability | not-started | | |
| R-05 | Incident classification (transient vs repairable vs config/consent) | reliability | not-started | | |
| R-06 | Sanitized evidence bundle, prompt-injection safe | reliability | not-started | | |
| R-07 | Codex mode A (no API key): task artefact, issue/PR preparation, notification | reliability | not-started | | |
| R-08 | Codex mode B (subscription runner) evaluated against official docs, disabled unless proven | reliability | not-started | | |
| R-09 | Codex mode C (paid API) opt-in with budgets, disabled by default | reliability | not-started | | |
| R-10 | Deterministic risk policy gate, independent checks, auto-merge opt-in, rollback prepared | reliability | not-started | | |
| R-11 | Kill switches, one repair per fingerprint, no recursion, audit history | reliability | not-started | | |
| R-12 | Synthetic end-to-end repair test (dangerous patch blocked, CI fail, kill switch) | reliability | not-started | | |
| R-13 | Adapt Riot, Chess.com, Enedis to the shared runtime | reliability + domains | not-started | | |

## Rift (L) — annex B

| ID | Capability | Owner | Status | Evidence | Note |
|---|---|---|---|---|---|
| L-01 | Riot API inventory and policy (Account, Summoner, League, Mastery, Match, Timeline, Challenges, DDragon) | rift | implemented-fixture-verified | `packages/rift/src/riot/{schemas,normalize,resource-keys}.ts`, `normalize.test.ts` | Account, League, Mastery, Match, Timeline, DDragon champion.json normalized on Riot-shaped fixtures. Summoner-V4 and Challenges-V1 inventoried, not used (Riot ID and PUUID replace summoner names). Policy checked 2026-12-07 on developer.riotgames.com/policies/general (updated 2025-05-29) and /docs/lol, /docs/portal. |
| L-02 | Ingestion with region routing, PUUID, rate limits, resume, provenance | rift + collector | implemented-awaiting-credentials | `apps/worker/src/rift/{plan,normalizer,register}.ts`, `normalizer.test.ts`, owner target route `PUT /rift/owner/target` | Rift side: `ingest_target` written with public ids and platform to region routing, idempotent normalizer marks `processed_at`, issues recorded. Fetching, rate limits and resume are the Go collector (Q-02). Needs migrations 0056/0057, worker registration and a Riot key in the collector. |
| L-03 | Synthetic showcase dataset covering every journey | rift | implemented-verified | `packages/rift/src/showcase/*`, `analytics.test.ts`, `to-domain.test.ts` | Showcase#BZOO, 300 Riot-shaped games with timelines over 16.19 to 16.23, 2 000-match labelled population, planted known truths, deterministic seed. |
| L-04 | Summoner Universe entry sequence and cockpit | rift | implemented-fixture-verified | `apps/web/src/domains/rift/components/cockpit.tsx`, `routes/_app/rift/index.tsx`, `e2e/rift-journey.spec.ts` | Entry orbit of the last 20 real games (reduced motion: immediate), daily cockpit without WebGL. |
| L-05 | Player DNA (combat, economy, macro, adaptation) and sculpture with time evolution | rift | implemented-fixture-verified | `analytics/player-dna.ts`, `routes/_app/rift/identite.tsx`, `scenes/dna-sculpture-scene.tsx` | Percentile vs same-role population, SE intervals, n, confidence, evolution by patch and by 50 games (planted farming gain recovered), Statistical Mirrors table. |
| L-06 | Champion DNA galaxy and Champion Soulmate recommender | rift | implemented-fixture-verified | `analytics/champions.ts`, `routes/_app/rift/champions/*` | Z-scored 9-feature space, cosine similarity, deterministic PCA galaxy (instanced R3F, 2D SVG alternative), Soulmate with shared and divergent features. |
| L-07 | Champion Pool Laboratory | rift | implemented-fixture-verified | `analytics/champions.ts#poolLab`, champions page | Pick-weighted coverage with shrunk matchups, gaps, redundancy, best addition. |
| L-08 | Rift Replay Lab, Time Travel, observed vs interpolated | rift | implemented-fixture-verified | `analytics/replay.ts`, `components/replay-lab.tsx`, `view-models.test.ts`, e2e | Solid markers on frames, hollow dashed between frames, explicit "not a video" note. |
| L-09 | Rift Heatmap modes | rift | implemented-fixture-verified | `analytics/replay.ts#heatmap`, `routes/_app/rift/parties/index.tsx` | Presence, kills, deaths, objectives on a schematic map (no Riot artwork). |
| L-10 | Gold & XP Terrain | rift | implemented-fixture-verified | `goldXpTerrain`, match page | Team gold difference columns plus per-player gold and XP table with curves. |
| L-11 | Moment Explorer | rift | implemented-fixture-verified | `momentExplorer`, match page | Fights, objectives, towers ranked by empirical win probability change (labelled estimate), jump to replay time. |
| L-12 | Statistical Twin and Twin Universe with sample sizes | rift | implemented-fixture-verified | `analytics/twin.ts`, `routes/_app/rift/multivers.tsx` | Documented distance, champion then class then role matching, n, quantile bands, context differences. |
| L-13 | Alternative Reality Lab and Multiverse Viewer (observational, non-causal) | rift | implemented-fixture-verified | `multiverse()`, Decision Forest on multivers page | Exhaustive branches with Wilson intervals, explicit non-causal disclaimer. |
| L-14 | Meta Intelligence, Meta Observatory, Meta Weather | rift | implemented-fixture-verified | `analytics/meta.ts`, `routes/_app/rift/meta.tsx` | Patch, tier, role filters, pick, ban, win with Wilson, weather with BH and volume guard. Real-data meta waits for a lawful population (owner matches only today). |
| L-15 | Build Explorer | rift | implemented-fixture-verified | `buildExplorer`, champion page, `GET /rift/meta/builds` | Core build plus keystone, shrunk rates, min n. Planted bot lane build advantage recovered. |
| L-16 | Meta Genome | rift | implemented-fixture-verified | `metaGenome`, meta page | Pick-weighted champion DNA per patch, overlapping dimensions, descriptive only. |
| L-17 | Patch Impact, Personal Patch Impact, Patch Time Machine | rift | implemented-fixture-verified | `patchImpact*`, `personalPatchImpact`, `patchTimeMachine`, meta Patchs view | Planted Ahri nerf and Jinx buff recovered with intervals; Patch Shockwave view lists BH-ranked movers. |
| L-18 | Pattern Detector and Pattern Room (confidence, sample size, multiple comparisons) | rift | implemented-fixture-verified | `analytics/patterns.ts`, découvertes page | Effect size, CI, n, BH q; planted fatigue and Zed matchup detected, side-of-map null control not detected. |
| L-19 | Adaptive AI Coach and Coaching Studio (evidence-first, works without LLM) | rift | implemented-fixture-verified | `analytics/coach.ts`, Coach Studio | Five questions, claims typed observed/computed/estimate/hypothesis with n, interval, evidence; "données insuffisantes" under thresholds. No LLM. |
| L-20 | Progression Quests, Quest Constellation, Personal Mastery Tree | rift | implemented-fixture-verified | `analytics/progression.ts`, progression page | Adaptive targets from own distribution, progress on later games, unofficial tree with prerequisites; constellation drawn on the tree. |
| L-21 | Champion Mastery Universe, Museum, Evolution | rift | implemented-fixture-verified | champions page (mastery table, Champion Gravity), champion time machine | Mastery-V4 points against observed results; evolution through per-patch personal series. |
| L-22 | Duo Intelligence and Duo Constellation with consent | rift | implemented-fixture-verified | `duoStats`, `GET /rift/duo`, owner duo consent routes | Consent-only, non-consented partner never appears (test). Duo Constellation superseded-by-equivalent: duo pairs table via `/rift/duo` (no dedicated page yet). |
| L-23 | Rift Museum, Year in the Rift, Data Memories | rift | implemented-fixture-verified | `analytics/story.ts`, musée page | Real records only, each linked to its match. |
| L-24 | AI Data Storyteller, Personal Esports Documentary (no fake clips) | rift | implemented-fixture-verified | `narrateMatch`, `seasonDocumentary` | Deterministic, evidence on every sentence. Owner LLM mode not built (disabled by default, out of scope without a reviewed model budget). |
| L-25 | Experimental Lab: archetypes, trajectory clustering, visual similarity, ecosystem graph, meta anomalies, research notebook | rift | implemented-fixture-verified | `analytics/lab.ts`, lab page, owner notebook routes | Seeded k-means, Euclidean curve search, lift graph, z-score anomalies with volume guard, saved queries (owner). |
| L-26 | Experiences: Data Nebula, Match DNA, Performance Ocean, Temporal Wormhole, Champion Gravity, Statistical Mirrors, Patch Shockwave, Decision Forest, Data Sculpture Studio, Infinite Rift | rift | implemented-fixture-verified | lab, match, champions, identité, meta, multivers, musée, infini pages | Nebula and Infinite Rift in R3F with 2D alternatives, the others SVG; Sculpture Studio exports SVG. |
| L-27 | Proactive insights, user-controlled | rift | implemented-fixture-verified | `analytics/insights.ts`, découvertes controls, owner preferences | Category mute and minimum strength; owner saves preferences; each insight carries the continuity loop links. |
| L-28 | Legal pages for real collection (privacy, terms, Riot notice) | rift | implemented-verified | `routes/_app/rift/legal.tsx`, shell footer | Drafts, no approval claimed; Riot notice on every RIFT//OS screen. |
| L-29 | Publication settings and public preview | rift | implemented-awaiting-data | `PUT /rift/owner/publication`, `GET /rift/owner/publication/preview`, réglages page, router tests | Off by default, preview before publishing. Real public data also needs a Riot production key (blocker). |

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
