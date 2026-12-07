# ADR 004: PostgreSQL raw documents as the Go/TypeScript seam

Date: 2026-12-07. Status: accepted.

## Context

Provider collection (Chess.com, Riot, Data Dragon) moves to Go; normalization and every read model stay
in TypeScript next to the domain logic. The two need one seam that both languages can test.

## Decision

The seam is three tables plus JSON Schemas ([contract](../contract.md) §6, §7):

- `ingest_raw_document`: the collector inserts minimized payloads, idempotent on
  `(provider, resource_key, content_sha256)`; TypeScript normalizers read unprocessed rows and set
  `processed_at`.
- `ingest_cursor`: collector cursors and the last run report (`run:last`).
- `ingest_target`: written by rift and chess owner routes, read (enabled rows only) by the collector.

`contracts/ingest-*.schema.json` and `contracts/fixtures/ingest-*` are validated on both sides: Go
(`apps/collector/internal/ingest/contract_test.go`) and TypeScript (`packages/db/src/schema/ingest.test.ts`).

## Alternatives

- HTTP or gRPC between collector and worker: a second network interface, retries on both sides, and
  the worker would depend on the collector being up.
- Redis queue: no durable replay, no idempotence by content hash.
- Collector writes domain tables: duplicates normalization in two languages.

## Consequences

- Each side can be paused alone: collector off leaves read models intact; normalizer off leaves raw
  documents waiting.
- Replays are possible by clearing `processed_at`.
- The seam changes only through a migration ([ADR 008](008-sequential-migrations-lead.md)).

## Evidence

Migration `0056_ingest_collector.sql`; [collector README](../../../apps/collector/README.md);
[generated graph](../graphs/generated.md): no import edge between the Go and TypeScript projects.
