# Graph engine bake-off

Reproducible harness for the pre-registered bake-off of `docs/finance-os-intelligence/04_FINANCIAL_KNOWLEDGE_GRAPH.md` §16: Neo4j 5 Community, FalkorDB and LadybugDB on the synthetic temporal financial graph of `02_RESEARCH_LEDGER.md` §10. The latest results are in [RESULTS.md](RESULTS.md).

No npm dependency is added: Neo4j is driven through its HTTP transactional API with `fetch`, FalkorDB through a minimal RESP client (`resp.mjs`, `node:net`), and LadybugDB through the `@ladybugdb/core` addon already installed for GitNexus (override with `LBUG_MODULE=<path to @ladybugdb/core>`).

## Requirements

- Node 22+ and pnpm dependencies installed (for `@ladybugdb/core`).
- Docker for Neo4j and FalkorDB. The runners create, restart, kill and remove only containers named `finance-os-bench-*`, and remove them at the end unless `--keep` is passed.
- Bun (optional): used to check that each client works under Bun. Bun is started from the data directory so that it never loads the repository `.env`.
- Run the server runners where Docker and `127.0.0.1` ports are reachable (outside an agent sandbox).

## Run

```sh
R=${TMPDIR:-/tmp}/finance-os-graph-bakeoff
node scripts/graph-bakeoff/generate.mjs --scale 4 --root "$R"      # also 1 and 40
node scripts/graph-bakeoff/ladybug.mjs run --scale 4 --root "$R" [--buffer-mb 512]
node scripts/graph-bakeoff/neo4j.mjs run --scale 4 --mem 1g --root "$R" [--image neo4j:5-community]
node scripts/graph-bakeoff/neo4j.mjs run --scale 4 --mem 1.5g --root "$R"
node scripts/graph-bakeoff/falkordb.mjs run --scale 4 --mem 1g --root "$R" [--aof]
node scripts/graph-bakeoff/compare.mjs --root "$R" > "$R/compare.md"
```

Common options: `--phases` (comma list; server default `load,queries,params,bun,cold,rebuild,crash`, LadybugDB default `load,queries,bun,cold,concurrency,rebuild,crash`), `--rounds 3`, `--budget-ms 120000` (per query and stage), `--cold-runs 5`, `--out <file>`, `--keep`. Neo4j also takes `--heap 512m --pagecache 512m`. Results are written as JSON under `$R/results/`, with the full normalized rows of every query so that engines can be compared offline.

## What is measured

- **Data**: deterministic generator (seed 20261010), byte-identical to the study harness: scale 1 = 113,766 nodes / 326,768 edges, scale 4 = 452,766 / 1,307,488, scale 40 = 4,520,766 / 13,069,203. Every edge carries validity `vf`/`vt` and recording time `rec`; as-of filter `vf <= T < vt AND rec <= T`.
- **Queries** (20 parameter sets, workload seed 42): Q1 look-through country exposure, Q2 second-order impact through 1–2 `SUPPLIES` hops (native variable-length form), Q2x the same as an explicit 1-hop `UNION ALL` 2-hop, Q3 issuer neighbourhood, Q4 temporal diff (full scan), Q5 shortest explanation path (≤ 5 hops). Each engine uses its own dialect; results are normalized, fingerprinted and compared row by row (`compare.mjs`).
- **Latency**: warm = one first pass, then `--rounds` passes over the same parameter sets; cold = first execution of each query after a container restart (server) or in a fresh process (embedded), `--cold-runs` times.
- **Load / rebuild**: load into an empty engine through its client path (batched `UNWIND` over HTTP or RESP; `COPY` for LadybugDB). Rebuild = wipe the populated graph and reload (Neo4j: relationships then nodes deleted 10,000 per transaction, because node-batched `DETACH DELETE` exceeds the transaction memory pool of a 512 MiB heap; FalkorDB `GRAPH.DELETE`; LadybugDB new file then swap).
- **Memory and disk**: cgroup `memory.current`/`memory.peak`/`oom_kill` and `docker stats` for containers (swap disabled with `--memory-swap` equal to `--memory`), process RSS for LadybugDB; store size after load.
- **Crash test**: a single-writer projector applies 20,000 idempotent assertions in transactions of 500 and stores its watermark in the same transaction; `docker kill` (or `SIGKILL` of the embedded writer) lands mid-burst after 10 acknowledged batches. After restart the harness checks consistency (watermark = assertions, no partial batch), durability of acknowledged batches, then resumes from the stored watermark with a 2-batch overlap and replays everything again: exactly 20,000 assertions must remain.
- **Capabilities**: query parameters inside variable-length/shortest-path temporal filters, client under Bun, and for LadybugDB two-process access (writer + reader, readers only).
