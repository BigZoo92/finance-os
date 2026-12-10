# ADR 002: server-derived access scopes and allowlist DTOs

Date: 2026-12-07. Status: accepted.

## Context

Finance and Maison are private (demo fixtures for visitors); RIFT//OS and CHESS LAB have a public
showcase. Mixing public and private data in one response is the main leak risk of the transformation.

## Decision

The API resolves `demo` or `admin` from the session only. Domains map it to `demo`, `public` or `owner`
([contract](../contract.md) §2). Public responses are built by explicit allowlist DTO builders from
either published owner data or a synthetic showcase, and carry `provenance: 'published' | 'showcase'`.
Owner routes require the admin session and answer `cache-control: private, no-store`. No query
parameter, header, cookie flag or browser storage selects a scope. No anonymous route triggers a
provider call, an engine run or an LLM call.

## Alternatives

- Delete private fields from the owner object (deny list): a new private field leaks by default.
- A client-side "public mode" flag: the browser cannot choose its own scope.
- A separate public API service: more deployment surface for a single-user app.

## Consequences

- Each public view has its own DTO builder, tested on its exact key set.
- Publication is an owner action (`PUT /rift/owner/publication`, `PUT /chess/owner/publication`); until
  it is on, visitors see the showcase.
- Riot data collected with a development or personal key never powers a public view ([ADR 005](005-go-collector.md)).

## Evidence

`packages/rift/src/dto/views.ts`, `packages/chess/src/public-dto.ts`, `apps/api/src/routes/rift/router.test.ts`
(publication on and off, private headers), `apps/api/src/routes/chess/router.ts` (owner group).
Requirement P-07 stays open until the independent security review (Q-06) signs it off.
