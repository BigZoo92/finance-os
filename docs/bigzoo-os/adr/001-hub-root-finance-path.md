# ADR 001: hub at `/`, Finance cockpit at `/finance`

Date: 2026-12-07. Status: accepted.

## Context

BigZoo-OS adds three domains (Maison, RIFT//OS, CHESS LAB) to an app whose `/` was the Finance cockpit.
Existing Finance URLs are bookmarked and tested; the installed PWA uses `id: "/"`.

## Decision

`/` is the BigZoo-OS hub (domain map, scope labels, login link). The Finance cockpit moves to `/finance`.
Every other Finance route keeps its URL. Each route declares its domain in `staticData` and the shell
resolves navigation from `apps/web/src/domains/registry.ts`.

## Alternatives

- Keep Finance at `/` and put the hub elsewhere: keeps Finance as the product instead of one domain.
- Prefix every Finance route with `/finance/...`: breaks bookmarks and many e2e tests for no gain.
- One app per domain: duplicates auth, shell and deployment.

## Consequences

- One new URL (`/finance`); old Finance URLs need no redirect.
- The PWA id stays `/`, so installed apps keep working.
- Domain routes are route-split; the shell never imports heavy domain code (P-09 bundle check).

## Evidence

`apps/web/src/routes/_app/index.tsx`, `routes/_app/finance/index.tsx`, `-route-domains.test.ts`;
e2e `bigzoo-shell.spec.ts`, `ui3-core-finance.spec.ts`, `demo-smoke.spec.ts` (requirements P-02, P-03).
