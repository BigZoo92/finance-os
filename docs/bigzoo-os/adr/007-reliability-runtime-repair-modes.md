# ADR 007: reliability runtime and repair modes A, B, C

Date: 2026-12-07. Status: accepted.

## Context

Six providers (Powens, IBKR, Binance, Enedis through Conso API, Riot, Chess.com) fail in different ways.
The owner wants one health model, quiet Discord notices, and help to repair code defects without giving
an agent merge, push or deploy rights or an unbounded bill.

## Decision

`packages/integrations` records runs, keeps one state per provider with hysteresis, opens incidents by
fingerprint and announces only P1 and escalations (at most 4 notices per provider and hour, redacted
text). Discord reuses the existing outbox and `#finance-system` relay; dry run is the default. Repairs:

- Mode A (default): evidence bundle and a task in Markdown and JSON that the owner pastes into Codex.
  No credential, no cost.
- Mode B: local `codex exec` on the owner's machine, opt-in (`REPAIR_MODE_B_ENABLED`), refused in CI and
  containers.
- Mode C: paid API, opt-in, with explicit per-run, daily and monthly budgets; reaching one trips the
  `mode:C` kill switch.

A policy gate classifies diffs. The orchestrator never merges, pushes or deploys.

## Alternatives

- A second Discord webhook: one more secret, bypasses the relay's privacy guard and rate limits.
- `openai/codex-action` in CI: needs a billed API key; ChatGPT-plan auth is documented for trusted
  private runners only.
- Automatic merge of low-risk fixes: rejected; `merge_eligible` is the furthest state.

## Consequences

- Reliability variables are validated as strings in `packages/env/src/reliability.ts` (a typo fails the boot);
  `readReliabilityConfig` applies defaults and clamping.
- Kill switches: `REPAIR_KILL_SWITCH`, `REPAIR_DISABLED_PROVIDERS`, `POST /ops/reliability/kill-switch`.

## Evidence

[Reliability guide](../reliability.md); `bun infra/repair/dry-run.ts`; `packages/integrations/src/e2e.test.ts`.
Codex facts re-read on 2026-12-07: https://learn.chatgpt.com/docs/non-interactive-mode,
https://learn.chatgpt.com/docs/auth/ci-cd-auth (prefer an API key in CI; the ChatGPT-managed `auth.json`
only on trusted private runners, never public repositories), https://learn.chatgpt.com/docs/pricing
("API-key sessions use separate API pricing, not your ChatGPT allowance").
