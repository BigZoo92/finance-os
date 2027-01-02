# BigZoo-OS security review

Independent, read-only review of the access boundaries (requirement Q-06). Rules checked: `AGENTS.md` and `contract.md` §2 (access contexts), §3 (provenance labels) and §9 (fair play and data rights). Severity scale: P0 security, secret, data loss or execution; P1 demo/admin, auth, contract or observability regression; P2 local maintainability or hardening.

## 1. Wave 2 review (summary)

Source: `tracker.md` §Security review.

- No P0.
- P1 findings 1 to 4: repair policy gate bypass by relabel or rename; the example workflow ran the candidate's own gate; unbounded anonymous chess dataset rebuild; Rift publication not gated on a production Riot key. Fixed in merge 3452c516, with red-to-green tests.
- P2 findings 5 to 10: owner preferences under a public cache header; `/ops/reliability` without `no-store` at the API; Rift query keys without scope and the session-expiry cache; duo consent race; real Riot match ids in public DTOs; unbounded child stdout. Fixed in 3452c516. Finding 11 (collector on the application DB role) was documented as the optional `COLLECTOR_DATABASE_URL` least-privilege URL.
- Residuals fixed later: 42f351e0 (repair gate rejects non-canonical paths), 5fa13eaf (a failing chess archive no longer blocks normalization), 12c8487b (production-era publication and coarse timestamps), merge 96d279ef (Rift query keys carry the access scope), cbdf877d (any Rift source failure degrades to the labelled showcase).
- The original reviewer independently re-verified fixes 1 to 10: nine held, finding 7 was partial at that time (Rift query keys still lacked the scope) and was completed in wave 3 (96d279ef).

## 2. Review of the late changes (`3452c516..99a08521`)

Scope: `apps/api/src/routes/{rift,chess,home,ops}`, `packages/rift/src/dto`, `packages/integrations/src/repair`, `apps/web/src/domains/{rift,chess,home,shared}`, `apps/web/src/features/auth*`, `apps/worker/src/{chess,home,reliability}`, `apps/collector`, `docker-compose.prod.yml`, `infra/docker`, `.github/workflows`.

### Findings

No P0. No P1.

**P2-1. Published replay still gives the exact match duration.** `packages/rift/src/analytics/replay.ts:82` copies `frame.timestampMs` into `frameTimestamps`, and `:98` copies event timestamps. `coarsenForPublication` (`packages/rift/src/dto/pseudonymize.ts:72`) keeps timeline timestamps on purpose. The last Riot timeline frame is stamped at game end (`packages/rift/src/riot/normalize.ts:136`), so `GET /rift/games/:id` on published data exposes the duration to the millisecond, while `replay.durationS` is rounded to whole minutes.
Scenario: a visitor reads the last `frameTimestamps` value and the UTC day, then finds the real match in the owner's public match history. The other nine players are then identified.
Limit: the UTC day, the champion, the KDA and the ten-champion lineup already allow that alignment through public match-history sites. Coarsening is defence in depth, not a guarantee.
Minimal fix: for `published`, round `frameTimestamps` and event `timestampMs` to the frame interval, and drop the trailing partial frame. Also record in `contract.md` §9 that published per-match rows of other players can be aligned with the real match. Their protection is the absence of identity fields, not hidden times.

**P2-2. `production_key_since` is never moved forward.** `apps/api/src/routes/rift/store.ts:375` keeps the first value through `coalesce`, and disabling publication keeps it too.
Scenario: the owner enables publication at T1 with a production key, then disables it. A later run at T2 uses a development key, and the owner re-enables with a production run at T3. Records fetched at T2 are newer than T1, so they are published. Contract §9 forbids that.
This is wider than the tracker blocker (production, then development, then production while enabled): it also covers a disable and re-enable cycle.
Minimal fix: the collector stamps the key type on each raw document, and publication filters on that stamp. Until then, either clear `production_key_since` on disable, or refuse to re-enable when a non-production run happened after it.

**P2-3. An owner Rift failure is served as the showcase without saying so.** `apps/api/src/routes/rift/service.ts:227` catches every cause, including the admin branch (`:202`). The owner then sees the showcase labelled `Données de démonstration`. That label is honest: nothing synthetic is labelled private, and no private data reaches a visitor. But the response carries no `degraded` signal for the UI. Contract §3 says a private view does not fall back to fixtures; it shows an unavailable or `Non configuré` state instead.
Minimal fix: for `mode === 'admin'`, return the 503 `NOT_CONFIGURED` envelope that `owner()` already uses, or add `degraded: true` to the envelope and show it. Keep the showcase fallback for visitors.

**P2-4. A failing chess archive is dropped for good.** `apps/worker/src/chess/pipeline.ts:123-127`.
- A batch `runner.run` failure (timeout, non-zero exit, `output_too_large`) fails the whole archive. There is no per-game retry: the per-game path runs only on a count mismatch. The document is then marked processed with no game rows.
- A transient timeout under load also drops the month permanently.
- One unusually long game (an opponent can drag out a daily game) can drop the whole month. Every new raw document for the current month then fails the same way.
- The drop shows up only as a `parsing_bug` run in the reliability runtime. No log line carries the document id, and recovery needs manual SQL.
This is not a confidentiality issue, but the owner loses data silently.
Minimal fix: on a batch failure, fall back to parsing game by game and skip only the failing game. Keep `timeout` retryable with an attempt count. Store a set-aside marker (an error code), not `processed_at`, and log the document id.

**P2-5. The public chess fallback logs the raw error message.** `apps/api/src/routes/chess/router.ts:164` logs `toErrorLogFields(...)`, which includes `errMessage`, when the published dataset fails. The new `ownerCall` (`:178`) logs only `errName` because database messages carry SQL. The logger redacts tokens, but not SQL text.
Minimal fix: log `errName` only, as `ownerCall` does.

**P2-6. The Maison deadline does not cancel the query.** `apps/api/src/routes/home/router.ts:58` rejects after 1.5 s, but the database call keeps running and keeps its pool connection until the driver times out. Each retry by the owner adds one more held connection. This is owner-only and bounded by the pool.
Minimal fix: also set a `statement_timeout` or connect timeout on the API pool, or use an abort signal where the driver supports one.

**P2-7. Repair gate: export and doc comment swapped.** `packages/integrations/src/repair/policy-gate.ts:77` reads `export /** … */ const isCanonicalRepoPath`. As a result, `parseDiff` lost its export and its JSDoc now sits on the wrong function. There is no caller outside the file, so this is not a security issue; the canonical-path check itself is correct.
Minimal fix: restore `export const parseDiff` and its comment, and export `isCanonicalRepoPath` separately if it is needed.

### Checked and sound

- **Rift publication gate.**
  - `isPublishable` requires all four conditions: publication enabled, a production key on the last run, a salt and a `productionKeySince`.
  - Enabling reads a fresh state, not the memo, and refuses with 409 without a production run start.
  - `productionEraRecords` filters matches, timelines, ranks and masteries per record. A record without a source document stays owner-only.
  - The population, aggregates, twins, similar games and duo data are all built from that filtered subset.
  - Missing columns read as null and fail closed (showcase).
- **Opaque ids and coarsening.**
  - HMAC-SHA256 match ids use a per-installation salt that is never serialized.
  - Every absolute timestamp in published views becomes a UTC day. The router test asserts that no ISO instant appears in any published body.
  - The owner preview path (`since = null`, preview salt) is cached under a distinct `:all` key that the visitor path never reads.
- **Rift caches.**
  - Server memo keys are `private` and `published:<salt fingerprint>:<since>`.
  - `invalidateAfterWrite` runs after the write, and a generation counter discards stale loads.
  - Public responses are `public, max-age=60` with `vary: cookie`; private ones are `private, no-store`. No shared HTTP cache sits in front of the API (`infra`, Compose).
- **Rift client and SSR scopes.**
  - Every `riftKeys` entry carries `owner`, `public` or `pending`. Every call site passes a scope, and TypeScript enforces it.
  - `prefetchRift` reads the scope from the request's own `QueryClient`, which `getRouter` creates per request. There is no module-level scope.
  - `fetchAuthMe` never throws, so a failed `/auth/me` degrades to the demo scope.
  - Owner settings and preview keys sit under the `owner` scope and are enabled for admin only.
- **Provenance labels.** The Rift resolver's catch-all yields `provenance: 'showcase'`, never `private`. The UI badge maps it to `Données de démonstration` (`domains/shared/provenance.tsx`).
- **Chess owner 503.**
  - The `/owner` group sets `private, no-store` and checks admin before any store call.
  - `ownerCall` wraps every owner operation, logs only the request id, the operation and `errName`, and returns a safe `CHESS_STORAGE_UNAVAILABLE` envelope.
  - The owner `transferReport` is served only under `/owner`.
- **Maison owner reads.**
  - The visitor branch never touches the repository.
  - The deadline settles once, with no unhandled rejection.
  - Failures log `errName` only and return the 503 envelope.
- **Worker image.**
  - Stockfish comes from `ADD --checksum=sha256:` (Dockerfile syntax 1.7), so the build fails on a mismatch.
  - The binaries are owned by root with mode 0755 and run as the non-root `app` user.
  - A build-time smoke test checks that both binaries run on the musl base.
  - chess-core builds with `--locked`.
  - `Copying.txt`, `SOURCE.txt` (tag, asset, sha256 and source URLs) and `VERSION` sit next to the engine. Stockfish runs as a separate process and is never linked.
- **`CHESS_ANALYSIS_ENABLED`.**
  - The flag accepts only `1`, `true`, `yes` or `on`, defaults to off, and Compose defaults it to `false`.
  - `startChessScheduler` returns before reading the paths. A test covers this.
  - The API only enqueues jobs (admin only); no API path spawns the engine.
- **Collector.**
  - Compose uses `${COLLECTOR_DATABASE_URL:-${DATABASE_URL:-}}`, and `RIOT_API_KEY_TYPE` defaults to `development` (fail closed for publication).
  - The service is `read_only`, with `cap_drop: ALL`, `no-new-privileges`, and the internal network only.
  - The fallback to the application role is documented in `docs/deployment.md` (residual finding 11).
- **Repair gate canonical paths.**
  - Empty, `.` and `..` segments, backslashes and absolute paths mark the diff malformed.
  - Rename and copy targets are checked too. `/dev/null` is never added as a path.
  - Quoted or space-containing paths already fail the header regex.
- **CI and workflows.** The changes are formatting, a CI gate `needs` list, and the `finance-os-collector` package added to GHCR cleanup. No new secret, trigger or permission.
- **Tests run in this review:**
  - `apps/api` Rift, Chess and Home routes: 67 pass.
  - `packages/rift` dto: 14 pass.
  - `packages/integrations` repair: 23 pass.
  - `apps/worker` chess, reliability and home: 59 run, 0 fail, 4 skipped (integration tests without PostgreSQL).

### Not checked

- The Stockfish sha256 against the digest GitHub publishes (no network access to GitHub from this session). The build enforces the pinned value either way.
- The Docker image build and the binary smoke test (no Docker).
- The SQL against a real PostgreSQL: `production_key_since`, `to_jsonb` reads, `ingest_raw_document` joins, and whether the collector refreshes `fetched_at` on `rift_rank` and `rift_mastery` upserts.
- The Go collector's own code (`apps/collector/**` changed only in bench and moon config) and how it writes `run:last` `keyType` and `startedAt`.
- The web UI components (charts, scenes), apart from data flow and labels. A browser and E2E run was not done.

## 3. Residual risks the owner must know

- **The Riot key type is self-declared.** `RIOT_API_KEY_TYPE` is an environment value that the collector copies into the `run:last` report. Nothing verifies it with Riot. Setting it to `production` with a development or personal key publishes data that contract §9 forbids. Keep it `development` until Riot approves the production key. Do not switch back to a development key after enabling publication (P2-2).
- **Sessions are stateless and last 30 days.** Logout clears the cookie in the browser, but a copied session cookie stays valid until it expires. Treat a leaked cookie as an admin compromise and rotate `AUTH_SESSION_SECRET` to revoke every session (`AUTH_SESSION_TTL_DAYS` sets the lifetime).
- **No real PostgreSQL apply and no live provider run.** The migrations, the SQL stores, the collector grants and the Riot, Chess.com and Enedis calls have run only against tests and fixtures. Production behaviour of the gates above is unverified until the first staging run.
