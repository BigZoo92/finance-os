# ADR 003: keep `@finance-os/*` and other internal identifiers

Date: 2026-12-07. Status: accepted.

## Context

The product is renamed BigZoo-OS. Internal names (`@finance-os/*` workspace scope, Compose project
`finance-os-prod`, database `finance_os`, cookie `finance_os_session`, images `finance-os-*`) are
referenced by data, volumes, sessions and tooling.

## Decision

Rebrand user-facing text only (title, manifest name, shell, login, README, `DESIGN.md`). Keep every
internal identifier. Renames outside the repository follow the [rename plan](../rename-plan.md), one
owner step at a time, each with a rollback.

## Alternatives

- Global find and replace: the Compose project name prefixes volumes (new name, empty database), the
  cookie rename logs the owner out, an image rename needs registry and Dokploy changes in step.
- Rename the workspace scope only: touches every import and the client bundle check for no user value.

## Consequences

- Domain packages are `@finance-os/home`, `@finance-os/rift`, `@finance-os/chess`.
- The collector image follows the existing pattern: `<GHCR_IMAGE_NAME>-collector`.

## Evidence

[Rename plan](../rename-plan.md) §2 (inventory with reasons), requirement P-01.
