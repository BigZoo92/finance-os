# ADR 009: domain accent tokens inside one design system

Date: 2026-12-07. Status: accepted.

## Context

Four domains need to be told apart at a glance without forking Command Pixel, the locked design system.

## Decision

A domain changes only its accent. Semantic tokens `domain.accent`, `domain.accentForeground` and
`domain.accentMuted` resolve from `[data-domain]`, with light and dark values (`DOMAIN_PALETTES` in
`packages/styled-system/src/preset.ts`): Finance soft orange, Maison jade, RIFT//OS starlight blue, CHESS
LAB brass. Surfaces, text, borders, radii, type and financial semantics stay global. Scene palettes (3D,
canvas) stay local to the domain folder.

## Alternatives

- Per-domain themes: four design systems to maintain, breaks the Command Pixel lock.
- Colors hard-coded per component: no contrast proof, no dark mode.

## Consequences

- Contrast is proven by tests; the Finance light accent (3.20:1 on canvas) is an indicator color only.
- A new domain is one palette entry and one light and dark condition pair.

## Evidence

`packages/ui/src/lib/domain-contrast.test.ts` (34 checks), [DESIGN.md](../../../DESIGN.md) Domains,
requirement P-04.
