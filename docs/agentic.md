# Claude and Codex

Finance-OS maintains the smallest useful repository-local agent system: one canonical skill source and two generated projections.

```text
.agentic/source/skills/<name>/
              |
      scripts/sync-skills.mjs
         /                 \
.claude/skills/<name>/   .agents/skills/<name>/
```

Claude consumes `.claude/skills/<name>/SKILL.md`; Codex consumes `.agents/skills/<name>/SKILL.md`. Both projections are physical, byte-identical copies so they work on Windows and in Git without symlink behavior. They are generated outputs, never editing surfaces.

## Commands

```text
pnpm agent:skills:list    derive the current inventory and descriptions
pnpm agent:skills:sync    reconcile both owned projections
pnpm agent:skills:check   fail on missing, drifted, or extra entries
```

The synchronizer owns the complete `.claude/skills` and `.agents/skills` roots. It validates all canonical skills before writing, requires YAML frontmatter at byte zero, rejects links in the source and linked destination roots, refuses any target outside the two allowlisted paths, unlinks extras without following them, and does not use a manifest.

There are no Qwen/root projections, overlays, renames, exclusions, generated domain clusters, context packs, or model router. Community skills are the one external source: `npx skills add` installs them in `.agents/skills`, links them into `.claude/skills`, and records source and commit in `skills-lock.json`; sync and check leave them untouched.

## Adding or removing a skill

1. Create or remove one flat directory under `.agentic/source/skills`.
2. Keep `SKILL.md` concise with a kebab-case `name` equal to the directory and a discriminating `description`.
3. Include only Finance-OS-specific knowledge/workflow that materially improves Claude or Codex.
4. Put any essential resource inside that skill directory; do not duplicate repository docs.
5. Run sync, list, tests, and check.

Do not install collections "just in case." Native coding, research, and review abilities do not need generic reminder skills.

## Instructions

`AGENTS.md` contains only permanent global invariants and points to nearest local guides. `CLAUDE.md` delegates shared rules to `AGENTS.md` and contains only Claude-specific bootstrap behavior. Task-specific detail belongs in a matching skill or one of the maintained docs.

## Routing

The skill listing is the most expensive part of the session prefix, so specialist skills are listed by name only through `skillOverrides` in `.claude/settings.json` (`name-only`, or `user-invocable-only` for stacks this repository does not use). Finance-OS skills keep full descriptions and act as entry points that name their specialists. This table is the routing registry; `scripts/agent-routing.test.mjs` fails when it names a skill that does not exist.

| Task or paths | Entry skills | Specialists (invoke by name) |
|---|---|---|
| Auth, routes, env, logging, external calls | `finance-os-core`, `finance-os-web-auth` | `finance-os-security-review` |
| `apps/web` routes, loaders, queries | `finance-os-web-stack` | `finance-os-engineering-optimization` |
| UI layout, tokens, styling (`apps/web`, `packages/ui`, `packages/styled-system`) | `finance-os-command-pixel`, `panda-css` | `impeccable`, `finance-os-icon-system` |
| Motion | `finance-os-ui-motion` | `animate`, `choreograph`, `gestures`, `animation-performance`, `fix-layout-shift`, `improve-animations`, `find-animation-opportunities`, `remove-animations`, `animation-vocabulary`, `apple-design` |
| UI review and browser QA | `finance-os-ui-review`, `finance-os-browser-qa` | `emil-design-eng`, `make-interfaces-feel-better`, `break-ui`, `mobile-native`, `accessibility-engineering` |
| Showroom or creative lab (isolated, never the cockpit) | `finance-os-command-pixel` | `design-taste-frontend`, `stageshow`, `papercraft` |
| `packages/db`, migrations | `finance-os-data` | |
| `apps/worker`, queues, schedules | `finance-os-worker-ingestion` | `finance-os-observability-ops` |
| Powens | `finance-os-powens` | `finance-os-security-review` |
| IBKR, Binance | `finance-os-external-investments` | `finance-os-security-review` |
| Advisor, LLM, knowledge graph | `finance-os-advisor-knowledge` | |
| `packages/home`, Maison worker jobs and routes (Conso API) | `finance-os-core`, `finance-os-worker-ingestion` | `finance-os-security-review`, `finance-os-observability-ops`, `source-driven-development` |
| `packages/rift`, `packages/chess`, their routes and web domains (public allowlist DTOs, showcases) | `finance-os-core`, `finance-os-web-stack` | `finance-os-security-review`, `finance-os-command-pixel`, `api-and-interface-design` |
| `packages/integrations`, `apps/worker/src/reliability`, `infra/repair` | `finance-os-observability-ops` | `finance-os-security-review` |
| `apps/collector` (Go) | `finance-os-worker-ingestion` | `finance-os-security-review`, `finance-os-deploy`, `source-driven-development` |
| `crates/` (Rust: `chess-core`, `hypercube`) | `finance-os-change-verification` | `source-driven-development`, `finance-os-deploy` |
| CI, Docker, Dokploy | `finance-os-deploy` | |
| TypeScript, React, Bun, Effect quality | `finance-os-engineering-optimization` | `api-and-interface-design`, `source-driven-development` |
| Unfamiliar flow, impact, rename | `gitnexus-workflow` | |
| Final verification, review | `finance-os-change-verification` | |

Personal global skills of the owner also apply but live outside this repository, so `scripts/agent-routing.test.mjs` cannot resolve them and they stay out of the table: `go-engineering` for `apps/collector` and `infra/docker/ops-alerts/go`, `rust-engineering` for `crates/`, `typescript-effect` for Effect services in `packages/home`, `packages/rift`, `packages/chess`, `packages/integrations` and `packages/provider-runtime`, and `dataviz` for charts in the domain views (RIFT//OS, CHESS LAB, Maison). They are available only in the owner's sessions.

User-only skills (the model cannot call them; run them yourself): `/improve-codebase-architecture`, `/ask-emil`, `/learn-taste`, `/pick-ui-library`, `/prototype`, `/review-animations`, `/write-swift`, `/animate-expo`, `/ask-sonner`.

## Context budget

`node scripts/agent-context-budget.mjs` estimates the static prefix (root `CLAUDE.md` with imports plus the skill listing); `--overrides=<file>` measures a `skillOverrides` change before applying it. Use `/context` for exact numbers and `/skill-doctor` for per-skill usage over seven days; both also run non-interactively (`claude -p "/context"`) without a model call. The skill listing is capped at 1% of the context window: above the cap, overrides only redistribute space to other descriptions, so savings appear once the listing fits under it. `skillOverrides` also applies to built-in and claude.ai-synced skills (verified 2026-12-07).

`node scripts/quiet.mjs -- <command>` is the hook-free equivalent of Context Mode: the full output goes to `.tmp/quiet/`, and the agent gets the exit code, failure lines (listed only on failure or with `--match`), the tail, and the log path. `CLAUDE.md` imports `AGENTS.md` so the shared invariants are part of the cached prefix instead of a tool read in every session; nested `AGENTS.md` files load only when work reaches their directory.

`node scripts/agent-benchmark.mjs` compares the same code under two agent configurations: `prepare --base main` creates two worktrees at HEAD (one with the base agent configuration) and indexes both with GitNexus; `plan` prints the protocol and the maximum spend; `run` executes three read-only scenarios per configuration (tools limited to Read, Grep, Glob and GitNexus reads, 12 turns, a per-session budget) and records tokens, cache, turns, tool calls, cost, duration and the full answer; `summary` averages successful runs only. It spends real tokens: run it deliberately.

## GitNexus

GitNexus remains dynamic code intelligence. Use query/context for discovery, impact before editing symbols, graph-aware rename for refactors, and change detection before handoff.

Always refresh with `pnpm gitnexus:analyze`. The wrapper pre-syncs the canonical skill projections, accepts only the allowlisted analysis arguments, invokes GitNexus against the explicit repository root, and adds `--force` when the worktree is dirty or a missing embedding index is explicitly requested. It snapshots `AGENTS.md` and `CLAUDE.md` byte-for-byte; its `finally` path restores both and post-syncs the projections even when analysis fails. Existing embeddings are preserved automatically; `--skills` and other unsupported arguments are rejected. Static generated domain/cluster skills are not supported.

The ignored `.gitnexus/` index is derived state. It is not documentation or a canonical skill source.

## CI

Root tests exercise projection drift/extra detection, byte-zero frontmatter, safe ownership, GitNexus cleanup, and CI scope/error handling. CI runs:

```text
pnpm test
pnpm agent:skills:check
pnpm docs:check
```

These precede lint, typecheck, workspace tests, Python checks, and builds.
