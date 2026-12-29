# BigZoo-OS Grand Transformation tracker

## Status (read this block alone to resume)

- **State**: code-complete on synthetic data, mission incomplete until the owner steps run. Head after cde6619b (2026-12-10): waves 1 to 3, docs pass, independent requirements audit (`requirements.md` §Audit), security review of late changes (`security-review.md`, no P0/P1, 7 P2 fixed). Green: format, lint, typecheck, all workspace tests, root tests, build, bundle budgets and isolation, docs, docker, db, graph check; Playwright 163 passed (only the pre-existing `/objectifs` baseline failure). Not yet done anywhere: push and CI (PostgreSQL apply, Docker builds, govulncheck), live provider runs, real owner login, deploy. Owner steps: `guide-fr.md`.
- **Branch**: `feat/bigzoo-os-grand-transformation` from `main` 03a045fc. Agent branches merge into it; nothing is pushed.
- **Contract**: `contract.md` v1. **Requirements**: `requirements.md`.
- **Resume**: `git log --oneline main..feat/bigzoo-os-grand-transformation`, then this block, then the open tasks below. Run git outside the sandbox (xcode-select stub).

## Next: creative pass 2 (Chess and Rift as portfolio pieces)

Owner verdict on pass 1 (2026-12-28): too many useless stats, charts without data, no real design risk. Chess and Rift must become Awwwards-grade landing/portfolio experiences, each a world of its own (nothing in common with the rest of BigZoo-OS is fine). Finance stays pragmatic (shows relevant solutions). The hub stays as is.

References (owner, hearts on the two marked):
reflekt.agency, thebrain.aquest.it, bfcm.shopify.com (♥), adamperlis.com, michelangelus.studiogusto.com (♥), chess.it.com, levonaronian.com, inspora.design/posts/auracore-landing-page, inspora.design/posts/3d-website-with-claude-code, inspora.design/posts/hero-section, inspora.design/posts/1-40, shahstudios.xyz, turndownthenoise.global/fr, lemma.studio, hello.clipo.one, wowww.art, clay.com/gtm-engineering, air.inc. Vault: `30-Inspirations/Motion, 3D et textures.md`, `Art direction et éditorial.md` (owner allowed reading the vault).

Principles:
- Each universe escapes the shell: full-bleed, own type, palette, motion grammar, cursor, optional muted sound, one small return to the hub.
- Narrative, not dashboard: 5 to 7 chapters per domain built from real data. A visual exists only if it has data and changes understanding. Everything else is cut or goes to a discreet archive.
- One hero object per domain, scroll-driven scenes, transitions between chapters, real shaders and post-processing.
- Assets: procedural 3D first (lathe/SDF/instancing), CC0 HDRIs and textures (Poly Haven), Data Dragon splash arts with the Riot notice, open-licensed display fonts self-hosted. Blender only if the owner installs it. Zero paid asset by default.
- Showroom routes get their own bundle budgets. Finance, Maison and the hub budgets do not move.

Process: (1) direction session: capture the references in a real browser, moodboard, 2 directions per domain as quick prototypes, keep/kill content audit on the owner's real data, owner picks; (2) build per domain in parallel (Opus creative lead, Sonnet implementers per chapter); (3) critique, real-GPU perf, mobile, reduced motion. Owner checkpoints after (1), after the first chapter of each domain, at the end.

Owner decisions (2026-12-28):
- Rift: direction B, "Splash éditorial" (Data Dragon splash arts of the owner's champions in large editorial compositions, brutal type, shader distortion on scroll; Riot notice kept).
- Chess: the lead picks the direction with the best Awwwards potential. Pick: A, "Marbre": museum-grade marble and bronze pieces (procedural lathe and sculpt, Blender if installed), scroll-driven reveal, cracks and veins driven by the owner's real data, monumental serif editorial type. Correction (direction session): michelangelus is a typeface site (giant serif, pink and cobalt halftone, one object passing in front), not a marble sculpture experience, so the direction uses saturated flat grounds and halftone shadows instead of a beige museum.
- Chess public: publish everything that can be public (publication on). Journal, private notes, coach answers and settings stay private by contract.
- Blender: the owner installs it; the lead drives it headless (`blender -b --python`, glTF export, rendered previews for self-review).
- Shell (2026-12-29): both stories stay inside BigZoo-OS, navigation floating above them. No escape.
- Still open: sound (recommended optional, muted by default). Not built.

Direction session, version 2, validated by the owner on 2026-12-29. Review page (private, holds the prototype sources): https://claude.ai/artifact/9PYAuSaqniX8jD5iMPPgR7

- References: 22 captured, including the owner's second batch (KPR, Lusion, Messenger, Don't Board Me, Nomadic Tribe). thebrain.aquest.it and the Route 66 page block automated visits.
- Direction confirmed by the owner: Chess blends marble with Michelangelus (pink and cobalt, halftone, carved strokes); Rift gets closer to Shopify BFCM and KPR (paper white, coloured tiles, typographic globe, notched panels).
- Chess prototype: 10 chapters on the owner's 1,894 public Chess.com games of 2026 (the king, 112, the night of 55 games, the hour dial, where the king falls, openings as veins, cracks and bronze, missed mates in one, the rating column, six advice tablets). None needed Stockfish in the prototype, which searched the missed mates by brute force. A saved or thrown game means a material gap of at least 5 points held for 6 consecutive plies.
- Rift prototype: 9 scenes (cover, board, Jax, Gwen, Qiyana, Twitch, the map, a last-hit game, advice). Without a record for one of the four champions a scene shows the official Data Dragon kit.
- Riot data: the key stays in the owner's `.env`, which agents may not read. The owner fetched the games on 2026-12-29. More than half were Co-op vs AI, now excluded everywhere (`packages/rift/src/static/queues.ts`).
- Motion contract to keep: scroll picks the scene and pushes it, each scene has its own clock, gesture energy bends the page, 17 distinct passages are timed, reversible and shorter when the gesture is stronger. Reduced motion switches scenes without passages.
- Measured: 60 fps on the owner's M5 Mac at DPR 2 in scenes and passages. Phone layout checked at 390 by 844 in a desktop browser, not on a device.
- Content audit: 137 blocks today (70 Chess, 67 Rift): 19 feed a chapter, 20 go to the archive, 14 stay private, 84 are cut. 40 of the 70 Chess blocks need engine output.
- Blender: used from the owner's copy in `~/claude_access` (sculpted pieces, fractured king, relief renders).

### Built (2026-12-29)

Both stories run in the app at `/chess` and `/rift`, in the shell, on the same rules as every page: demo by default, published or owner data behind the existing guards.

- Data: `GET /chess/story` and `GET /rift/story` project the stored games (`packages/chess/src/story`, `packages/rift/src/story`). A new game collected in production changes the figures without a deployment.
- Missed mates in one are the one chapter that needs engine output. Without it the chapter is left out. `CHESS_ANALYSIS_ENABLED=true` is required anyway: the same scheduler imports the Chess.com games.
- Engine: `apps/web/src/domains/shared/story` (scroll director, page photograph, frame loop, store), one WebGL context per story. Without WebGL the page is static and keeps every chapter. On a computer without a graphics card the picture softens to stay fluid.
- Removed with the content audit: Chess identité, mind lab, finales, jumeau, espace, découvertes, galerie; Rift champions, découvertes, identité, infini, lab, meta, multivers, progression. Their API routes and package analytics still exist and have no page.
- A Chess.com game id is now one URL segment (`live-1910776`). It was the full address, whose slashes broke the game page behind the proxy.
- Openings: the many names Chess.com gives to a variation are grouped in French families (`packages/chess/src/openings-book.ts`).
- Not checked: a real phone, Safari, Firefox, a run of the collector in production.

## Expert framing (mission §1)

- What an expert adds unasked: keep Finance untouched behind a stable boundary and prove it with the existing suites; make the public surfaces run on synthetic showcases first so nothing depends on keys (Riot production approval is an external blocker); put the polyglot boundary on the database (raw documents) and on JSON Schema contracts, not on chatty network hops; generate migrations in one place.
- Data and artefacts first: the existing demo/admin guard, provider-runtime policy, ops-alerts Discord relay, Moon constraints, client bundle check, e2e harness.
- Proof: per-package tests, contract fixtures validated in two languages, bundle isolation check, e2e on visitor and owner journeys, Rust/Go gates, measured benchmarks.

## DAG (effective)

```mermaid
flowchart TD
  F[Foundation: contract, registry, stubs, tokens] --> P[platform]
  F --> H[home]
  F --> R[reliability]
  F --> L[rift]
  F --> C[chess]
  F --> G[collector Go]
  G --> L
  G --> C
  P --> J[integration by lead]
  H --> J
  R --> J
  L --> J
  C --> J
  J --> M[migrations 0054+]
  J --> Q[independent QA, security, perf, creative critique]
  Q --> K[fixes]
  K --> S[skills exercise matrix]
  S --> D[docs and French handoff]
```

## Agents

| Agent | Scope | Worktree branch | Status | Report |
|---|---|---|---|---|
| platform | shell, hub, rebrand, tokens | worktree-agent-ae7d…148977a | merged (7 commits) | P-01..09, P-13 verified; P-10 plan written |
| home | Home domain and Enedis | worktree-agent-ae33f…882f9 | merged (6 commits) + wired 1babcb7f | H-03 verified; H-01/02/04/07 awaiting credentials; H-06 awaiting data; H-08/09/10 fixture-verified; H-05 rejected with evidence |
| reliability | incidents, Discord, repair | worktree-agent-a96ad…61c1694 | merged (5 commits) + wired 668b0470 | R-05..07, R-10..12 verified; R-01..04, R-08, R-09 fixture-verified; R-13 needs domain recordRun calls |
| rift | RIFT//OS | worktree-agent-a06d3…fdee2244 | merged (7 commits) + wired 920fb47e | L-03, L-28 verified; L-01, L-04..27 fixture-verified; L-02 awaiting credentials; L-29 awaiting data; lead reran 74 package + 34 domain API tests |
| chess | CHESS LAB and chess-core (Rust) | worktree-agent-acfc2…bfcec7 | merged (6 commits) + wired eeba1280 | C-03/04/05, Q-01, Q-03 verified (lead reran 39 Rust tests, clippy, 32 TS tests); most C-* fixture-verified; C-01/07/11/13/25 in progress |
| collector | Go collector | worktree-agent-aa8ff…3fc229df71 | merged (4 commits) | C-02, L-02, Q-02 fixture-verified; gates rerun by lead (gofmt, vet, race tests ok) |

## Lead-applied requests

(Exact patches requested by agents for lead-owned files.)

- rift: `createRiftRoutes({ db })`, worker `startRiftNormalizer` behind `RIFT_NORMALIZER_ENABLED` (default off, env shape `packages/env/src/rift.ts`), schema export, lockfile and route tree regenerated (920fb47e).
- migrations: 0054 reliability, 0055 home, 0056 ingest, 0057 rift, 0058 chess, generated one by one; 39 tables, additive only; `check-db-schema` passes (f250b067).
- chess: schema export, API `createChessSqlStore`, worker `startChessScheduler` (disabled without `CHESS_CORE_BIN` and `CHESS_ENGINE_PATH`), env shape `packages/env/src/chess.ts`, required CI job `chess-core`, third-party notices (Stockfish GPL, cozy-chess, chess.js, ajv), lockfile and route tree regenerated (eeba1280).
- home: `createHomeRoutes({ db, env })`, worker scheduler (Redis lock), compose env (token, PRM, sync and load-curve flags, refresh cooldown), lockfile regenerated, bundle denylist gains provider credential names (1babcb7f, 4965a717).
- reliability: API mount `/ops/reliability` (no-store), worker runtime + loop + Powens run hook in `recordSyncRunEnded` (single hook instead of three), compose flags (668b0470). The `.github` repair workflow example stays in `infra/repair/` (inert).
- collector: schema export, compose `collector` service (192M, 0.25 CPU, no ports, idle until `COLLECTOR_ENABLED`), required CI job `collector-go`, release image job, `ci-gates.test.mjs` (applied cebc5c7d).
- platform: `VITE_APP_TITLE` fallback to BigZoo-OS in release.yml and docker-compose.prod.yml (applied f95e7a9a).

## Decisions

- Bundle budgets are route-scoped (integration QA 5061e4fc): shell 348.9 kB, Finance 771.8 kB, Maison 30.8 kB, Rift 324.4 kB, Chess 29.4 kB gzip, each budget at measurement + 5%. Accepted: Finance grew 53.7 kB, of which 43.9 kB is the lazy Mémoire graph now sharing a full `three.module` chunk with Rift (fiber keeps every three export); the Finance initial route did not take three.js. Follow-up option: give Mémoire its own tree-shaken three import.
- Security re-check residuals fixed by the lead: repair gate rejects non-canonical paths (42f351e0); a poison Chess.com archive no longer blocks normalization (5fa13eaf, re-applied in the QA merge 30372fac, reporting in ce631ad2).

- Finance Mémoire keeps its pre-existing lazy three.js import (dynamic, three core only): allowed explicitly by the bundle isolation check.
- Baseline e2e failure (not ours): `ui3-core-finance` expects a disabled "Ajouter un objectif" on /objectifs, not rendered in demo since d50e2d55.
- QA wave must run `finance-os-ui-review`, `finance-os-browser-qa`, `accessibility-engineering`, `impeccable` on the shell (platform skipped them).

## Security review (wave 2, independent, read-only)

No P0. P1: repair policy gate relabel/rename bypass; example workflow runs the candidate's own gate; unbounded anonymous chess dataset rebuild; Rift publication not gated on a production key. P2: owner preferences under a public cache header, `/ops/reliability` no-store at API, Rift keys without scope and session-expiry cache, duo consent race, real Riot match ids in public DTOs, unbounded child stdout, collector on the app DB role. Fixes 1-10 assigned to a dedicated fix agent; the reviewer re-checks them. Finding 11 (dedicated collector DB role) goes to the deployment docs.

Fixes merged (3452c516): 1-6, 8-10 with red-to-green tests; migration 0059 `rift_owner_settings.public_id_salt` (dc7c11ea); chess pipeline no longer retries `output_too_large` (fd2618b7); `COLLECTOR_DATABASE_URL` optional least-privilege URL (e9cfc3a9). Finding 7 partial: session loss and logout clear non-auth queries, Rift query keys still lack the scope (about 25 call sites in `routes/_app/rift`, after wave 2 to avoid conflicts). Independent re-verification by the original reviewer running.

## Skills coverage (Q-07, merged f902bd71)

63 skills in scope: 47 exercised-real, 2 exercised-fixture, 2 bookmark-only (papercraft, stageshow), 12 blocked-manual (user-only or interactive; commands in `skills-coverage.md`), 0 failed. Findings routed: docker:check blocker, titles, home router error handling, runtime catch, tap targets and mode labels to integration QA; Rift immersive layout, scene scroll trapping, Rift button accent to E2E QA; chess 390px table to chess creative; routing table and collector deployment docs to docs. One finding was wrong: the collector already has a production compose service. Critique to address after wave 2: Rift reads as a different app from Finance, Maison and Chess.

## Blockers and external actions

| Blocker | Impact | Next action |
|---|---|---|
| Riot production key requires product registration and approval | public real Rift data | owner registers the product; showcase runs meanwhile |
| Enedis consent and Conso API token | live Home data | owner follows the tutorial |
| Stockfish binary absent on this machine | real engine runs | install locally or use the container image |
| Collector: govulncheck, Docker image build, pgx integration test not run locally (classifier denial, no Docker, no Postgres) | unverified until CI | CI job `collector-go` runs them; set `COLLECTOR_TEST_DATABASE_URL` in integration |
| `.env.example` not updated for collector, home, rift, chess env names (reading it was denied in this session) | env documentation | owner or next session adds the names listed in `apps/collector/README.md` |
| Riot endpoint paths and me1/oc1 routing written from memory (reference page is JS-rendered) | first live run | check against developer.riotgames.com/apis before enabling |
| GHCR cleanup job does not yet cover the `-collector` package | registry growth | add it next to ops-alerts |
| Reliability env flags read `process.env`, not yet in `packages/env` schemas | env:check coverage | move to packages/env in integration pass |
| Codex docs cited by a research subagent, not re-fetched | mode B/C conclusions | re-verify before enabling B or C |
| Home sync does not yet report to the reliability runtime (`deriveHomeProviderHealth` exists) | R-13 for Enedis | wire in integration pass |
| Home: `index_consommation` (HP/HC index) and load-curve day picker not built | H-02 partial | next Home iteration |
| `docs/configuration.md` lacks Home, collector, reliability env names | config docs | integration pass |
| Chess: no three.js scenes (DNA sculpture, opening galaxy, tilt landscape, multiverse are 2D SVG); no Twin screen; Sankey as bars; flow field not drawn; PNG posters | C-07, C-09, C-11, C-12, C-13, C-16, C-19 | wave 2 creative pass |
| Worker image does not ship chess-core nor Stockfish | live chess analysis in prod | Dockerfile stage plus GPL notice files |
| Client bundle budget fails: 1273.9 kB gzip total vs 1095 kB, because the total counts lazy Rift and Chess route chunks | CI `check:bundle-budget` red | wave 2: route-scoped budgets (shell, Finance, Maison unchanged; separate domain budgets) |
| Migrations not applied to a real PostgreSQL (no Docker or Postgres here) | SQL stores untested | CI integration job; owner staging |
| Rift: no Duo Constellation page, owner LLM storyteller not built (optional) | L-22, L-24 partial | wave 2 or later |
| Rift query keys lack the scope (finding 7 remainder) | owner/visitor cache separation on Rift-only pages until refetch | after the E2E merge |
| Riot key type is not stamped per raw document: a production → development → production key sequence publishes records fetched during the middle development run | public Rift | collector stamps keyType per document; until then do not switch back to a development key after enabling publication |
| `.env.example` not updated (every agent and the lead were denied reading it) | example config | owner adds the names listed in `docs/configuration.md` |
| `gh` unauthenticated, no push authorized | no PR | owner pushes |

## Vault (Obsidian) proposals awaiting owner authorization

The auto-mode classifier denied editing active convention notes; proposed changes: in `Active/polyglot-language-choice-*`, replace the "Future Enedis/Linky collector" row (Go collector built for Chess.com, Riot, Data Dragon: 72 vs 222 MiB RSS, p95 0.35 vs 1.13 ms, throughput 15% below TS; Enedis stays TS + Effect at 1 to 2 calls a day) and the "Future Chess PGN parser" row (Rust `crates/chess-core`, 17x faster than chess.js on parse + replay, cozy-chess MIT, Stockfish as a separate GPL process); in `Mission-BigZoo-OS-2026-12-07.md`, point to this tracker.

## Cost log

No paid service enabled. Agent sessions consume the Claude plan quota.
