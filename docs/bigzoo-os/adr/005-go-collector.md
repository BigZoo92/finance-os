# ADR 005: provider collection in a Go service

Date: 2026-12-07. Status: accepted.

## Context

Chess.com PubAPI asks for serial requests and refreshes data at most every 12 to 24 hours; Riot limits a
personal key to 20 requests per second and 100 per 2 minutes. Collection is rate-limited, always on, and
runs on a VPS with about 7.6 GiB RAM shared by every service.

## Decision

A Go service (`apps/collector`, image `<GHCR_IMAGE_NAME>-collector`, distroless, `GOMEMLIMIT=160MiB`,
Compose limit 0.25 CPU and 192 MiB) collects Chess.com, Riot and Data Dragon into the raw-document tables
([ADR 004](004-postgres-raw-document-boundary.md)). It idles until `COLLECTOR_ENABLED=true`; each provider
also has its own switch. `RIOT_API_KEY` lives only in its environment.

## Alternatives

- TypeScript loop in the worker: about 3× more memory and a slower start (evidence below); adds provider
  keys and rate-limit state to the worker.
- Rust: no measured need; Go's HTTP client and `pgx` fit an I/O-bound job.

## Consequences

- One more release image and one more required CI job (`collector-go`: gofmt, vet, race tests, module
  hygiene, govulncheck, image build).
- JSON throughput is about 15 % below V8, irrelevant while the job is rate-limited.
- Development and personal Riot keys may not run a public product: data they collect stays owner-only.

## Evidence

[BENCHMARK.md](../../../apps/collector/BENCHMARK.md) (2026-12-07, Apple M5, Go 1.27.4 against Node
24.22.2; Bun not measured): peak RSS 72.5 MiB against 221.8 MiB, empty-account run 15 ms against 189 ms,
bare start 16 ms against 130 ms, throughput 359 against 423 docs/s. Image size not measured (no Docker),
estimated at 13 to 14 MB. Riot key rules: https://developer.riotgames.com/docs/portal (read 2026-12-07).
