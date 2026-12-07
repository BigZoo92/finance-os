# BigZoo-OS Grand Transformation tracker

## Status (read this block alone to resume)

- **State**: mission incomplete, wave 1 running.
- **Branch**: `feat/bigzoo-os-grand-transformation` from `main` 03a045fc. Agent branches merge into it; nothing is pushed.
- **Contract**: `contract.md` v1. **Requirements**: `requirements.md`.
- **Resume**: `git log --oneline main..feat/bigzoo-os-grand-transformation`, then this block, then the open tasks below. Run git outside the sandbox (xcode-select stub).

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
| home | Home domain and Enedis | | running | |
| reliability | incidents, Discord, repair | | running | |
| rift | RIFT//OS | | running | |
| chess | CHESS LAB and chess-core (Rust) | | running | |
| collector | Go collector | | running | |

## Lead-applied requests

(Exact patches requested by agents for lead-owned files.)

- platform: `VITE_APP_TITLE` fallback to BigZoo-OS in release.yml and docker-compose.prod.yml (applied f95e7a9a).

## Decisions

- Finance Mémoire keeps its pre-existing lazy three.js import (dynamic, three core only): allowed explicitly by the bundle isolation check.
- Baseline e2e failure (not ours): `ui3-core-finance` expects a disabled "Ajouter un objectif" on /objectifs, not rendered in demo since d50e2d55.
- QA wave must run `finance-os-ui-review`, `finance-os-browser-qa`, `accessibility-engineering`, `impeccable` on the shell (platform skipped them).

## Blockers and external actions

| Blocker | Impact | Next action |
|---|---|---|
| Riot production key requires product registration and approval | public real Rift data | owner registers the product; showcase runs meanwhile |
| Enedis consent and Conso API token | live Home data | owner follows the tutorial |
| Stockfish binary absent on this machine | real engine runs | install locally or use the container image |
| `gh` unauthenticated, no push authorized | no PR | owner pushes |

## Cost log

No paid service enabled. Agent sessions consume the Claude plan quota.
