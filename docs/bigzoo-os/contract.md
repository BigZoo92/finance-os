# BigZoo-OS working contract (v1)

Live contract for the Grand Transformation branch `feat/bigzoo-os-grand-transformation`.
A change to this file is announced in `tracker.md`, versioned (v1 → v2) and applied with all consumers.
Repository invariants in `AGENTS.md` win over anything here.

## 1. Domains

| Domain id | UI name | Web base path | API prefix | Visitor (no session) | Owner (admin session) |
|---|---|---|---|---|---|
| `finance` | Finance | `/finance` (cockpit) plus the existing Finance routes (`/depenses`, `/patrimoine`, ...) | existing `/dashboard/*`, ... | demo fixtures (existing behavior) | live data |
| `home` | Maison | `/maison` | `/home/*` | demo fixtures, labelled | live Enedis data and configuration |
| `rift` | RIFT//OS | `/rift` | `/rift/*` | public showcase: published owner data when the owner enabled publication, otherwise the synthetic showcase, labelled | same plus private preferences, configuration, owner actions |
| `chess` | CHESS LAB | `/chess` | `/chess/*` | same as rift | same plus private journal, training, configuration |

`/` becomes the BigZoo-OS hub (platform owner). Existing Finance URLs stay valid; `/` content moves to `/finance`.

## 2. Access contexts (server-derived, never client-derived)

The API resolves `AuthState.mode` (`demo` | `admin`) from the session. Domains map it to a data scope:

- `demo`: Finance and Home serve deterministic fixtures only. No DB, Redis, provider, model or write side effect.
- `public`: Rift and Chess read routes, available in both modes. They return **allowlist projections** (explicit DTO builders, never a private object with fields deleted) of either published owner data or the synthetic showcase. Every public response carries `provenance: 'published' | 'showcase'`.
- `owner`: requires `mode === 'admin'`. Private reads, preferences, journal, imports, sync triggers, publication settings, repair and ops.

Rules:
- A query param, header, cookie flag or localStorage value never selects a scope.
- Public responses are cacheable only when they contain no owner-private field; private responses send `cache-control: private, no-store`.
- Mutations from a non-admin session return the existing `DEMO_MODE_FORBIDDEN` payload.
- No anonymous route can trigger a provider call (Riot, Chess.com, Enedis), an engine run, or an LLM call.
- Provider keys live only in the api/worker/collector environment.

## 3. Data provenance labels (UI)

Every domain view shows one of: `Données de démonstration` (fixtures), `Données publiques` (published owner data), `Données privées` (owner only). Finance and Home demo routes also show the persistent `Mode démo` badge with `Données fictives`. A private view with a missing credential shows `Non configuré` and never falls back to fixtures.

## 4. Web conventions

- Domain code lives in `apps/web/src/domains/<domain>/` (components, view models, query options). Routes live in `apps/web/src/routes/_app/<path>/`.
- `apps/web/src/domains/registry.ts` is the single domain registry (platform owned). Domain owners may only edit their own entry.
- Route `staticData`: `{ domain: DomainId, layout?: 'standard' | 'immersive' }`. `immersive` asks the shell for a full-bleed canvas (platform implements it).
- Domain accent through semantic tokens `domain.accent`, `domain.accentForeground`, `domain.accentMuted`, resolved from `[data-domain]`. Global tokens stay shared; scene palettes stay local to the domain folder.
- Heavy dependencies (three, @react-three/fiber, drei, chess UI libs) are imported only from route-split domain modules, never from the shell, Finance or Home chunks. `scripts/check-client-bundle` gains a check for it.
- Every 3D or canvas scene has a 2D accessible alternative, honors `prefers-reduced-motion`, renders on demand, disposes GPU resources, and survives WebGL absence.
- UI copy in French, short. No middle dot, em dash or semicolon in UI copy (lint `finance-os/ui-copy-punctuation`).

## 5. API conventions

- Each domain owns `apps/api/src/routes/<domain>/` and exports `create<Domain>Routes(deps)`; the mount line in `apps/api/src/index.ts` already exists. Do not edit other domains' folders.
- Domain logic (pure, testable) lives in `packages/<domain>` (`@finance-os/home`, `@finance-os/rift`, `@finance-os/chess`), tagged `shared` when browser-safe or `backend` otherwise. A package never imports another domain package. Platform packages never import a domain package.
- Effect-first for services and provider clients (`@finance-os/provider-runtime/policy` for every external call). Pure calculations stay plain functions.
- Transport schemas: Zod in the domain package `contracts` entry (one schema per contract, `null` = unknown, never 0).

## 6. Storage and migrations

- Schemas: `packages/db/src/schema/<domain>.ts`. Table prefix per domain: `home_`, `rift_`, `chess_`, `integration_`/`incident_` (reliability), `ingest_` (collector).
- **Domain agents do not generate migrations.** They write the Drizzle schema and a `MIGRATION_NOTES.md` section in their tracker entry. The lead generates migrations sequentially at integration: 0054 platform/reliability, 0055 home, 0056 ingest (collector), 0057 rift, 0058 chess.
- Raw ingestion contract (owned by the Go collector, read by domain normalizers):

```text
ingest_raw_document(
  id bigserial pk,
  provider text not null,            -- 'chesscom' | 'riot' | 'enedis'
  resource_key text not null,        -- e.g. 'chesscom:archive:<user>:2026-11'
  fetched_at timestamptz not null,
  http_status int not null,
  etag text null, last_modified text null,
  content_sha256 text not null,
  payload jsonb not null,            -- minimized, no secret, no token
  schema_version int not null default 1,
  processed_at timestamptz null,     -- set by the TypeScript normalizer
  unique(provider, resource_key, content_sha256)
)
ingest_cursor(provider text, scope_key text, cursor jsonb, updated_at timestamptz, primary key(provider, scope_key))
ingest_target(
  provider text not null,            -- 'chesscom' | 'riot'
  target_key text not null,          -- chess.com username lowercased, or Riot PUUID once resolved
  config jsonb not null,             -- e.g. { "gameName", "tagLine", "platform", "region" } (public identifiers only)
  enabled boolean not null default false,
  updated_at timestamptz not null,
  primary key(provider, target_key)
)
```

`ingest_target` is written only by owner routes of the rift and chess APIs (owner settings) and read by the collector. Provider keys (`RIOT_API_KEY`) live only in the collector environment; the rift and chess APIs never call Riot or Chess.com directly. Data Dragon static data is collected as provider `ddragon`.

Shared web components for domains: `apps/web/src/domains/shared/provenance.tsx` exports `ProvenanceBadge({ provenance: 'demo' | 'showcase' | 'public' | 'private' })`, `DemoModeBadge()`, `NotConfiguredState({ title, detail? })`. Domain sub-navigation entries are requested from the platform owner (exact links in the report); platform owns `apps/web/src/domains/nav.ts`.

## 7. Cross-language contracts

- Canonical JSON Schemas under `contracts/<name>.schema.json`, shared fixtures under `contracts/fixtures/<name>/`. Both ends validate the fixtures in tests.
- Integers that may exceed 2^53 travel as strings. Times are UTC ISO-8601 with `Z`. Local calendar days are `YYYY-MM-DD` with an explicit `timezone` field. Engine scores: centipawns as integers from White's perspective plus explicit `mate` (signed plies to mate) — never both.
- Error envelopes: `{ code: string, message: string, retryable: boolean }`.

## 8. Ownership (exclusive write scopes)

| Owner | Exclusive scope |
|---|---|
| lead | `docs/bigzoo-os/**`, `pnpm-lock.yaml` merges, `packages/db/drizzle/**`, `apps/api/src/index.ts`, `apps/worker/src/index.ts`, root `package.json`, `.moon/**`, `.github/**`, `docker-compose*.yml` (via requests) |
| platform | `apps/web/src/routes/__root.tsx`, `_app.tsx`, `_app/index.tsx`, `_app/finance/**`, `components/shell/**`, `components/brand/**`, `domains/registry.ts`, `domains/shared/**`, `packages/styled-system/**`, `packages/ui/**`, manifest, branding, README, `DESIGN.md` |
| home | `packages/home/**`, `apps/api/src/routes/home/**`, `apps/worker/src/home/**`, `apps/web/src/domains/home/**`, `apps/web/src/routes/_app/maison/**`, `packages/db/src/schema/home.ts` |
| reliability | `packages/provider-runtime/**` (additive), `packages/integrations/**` (new), `apps/api/src/routes/ops/**`, `apps/worker/src/reliability/**`, `infra/repair/**`, `packages/db/src/schema/reliability.ts` |
| rift | `packages/rift/**`, `apps/api/src/routes/rift/**`, `apps/worker/src/rift/**`, `apps/web/src/domains/rift/**`, `apps/web/src/routes/_app/rift/**`, `packages/db/src/schema/rift.ts` |
| chess | `crates/chess-core/**`, `packages/chess/**`, `apps/api/src/routes/chess/**`, `apps/worker/src/chess/**`, `apps/web/src/domains/chess/**`, `apps/web/src/routes/_app/chess/**`, `packages/db/src/schema/chess.ts` |
| collector | `apps/collector/**` (Go), `contracts/ingest*`, `packages/db/src/schema/ingest.ts` |

Shared-file changes outside a scope (root package.json scripts, worker index registration, CI jobs, compose services) are requested in the agent's final report as an exact patch; the lead applies them.

## 9. Fair play and data rights (hard rules)

- Chess: analysis only for completed games; no endpoint accepts an arbitrary position for engine analysis from a visitor; no live game import, overlay or extension. Public training uses precomputed positions from completed games.
- Rift: post-match only; no hidden MMR, no live scouting of hidden information, no Arena augment winrates; other players aggregated or minimized; duo data only with recorded consent. Riot personal/development keys never power a public feature; public mode runs on the synthetic showcase until a production key is approved.
- Rift publication coarsening (UTC day, whole-minute duration and replay end) is defence in depth: the day, champion and KDA can still align a published match with Riot's public history.
- Enedis: no scraping, no bypass of consent; a cost is an estimate, never an invoice.
- No paid API call is enabled by default anywhere. No LLM call from an anonymous visitor.
