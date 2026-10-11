# Graph engine bake-off — results

Runs of 2026-10-11 with the harness in this directory, against the pre-registered protocol of `docs/finance-os-intelligence/04_FINANCIAL_KNOWLEDGE_GRAPH.md` §16 (criteria in item 4, applied as written). The full matrix was re-run from scratch after a host reboot cleared the first attempt's data; every number below comes from the second run. Raw result files were kept under `$TMPDIR/finance-os-graph-bakeoff/` (not committed). The aggregated tables were printed by `compare.mjs`.

## Verdict

**No engine passes the pre-registered gate as written.** Criterion 2 (p95 at scale 40 under a 1 GB cap, then 1.5 GB) fails for all three engines:

- **Neo4j** (heap 512m + page cache 512m) and **FalkorDB** are OOM-killed while loading scale 40 into 1 GiB.
- **Neo4j** loads scale 40 into 1.5 GiB but misses the Q1, Q2, Q4 and Q5 p95 thresholds there.
- **LadybugDB 0.15.3** cannot load scale 40 with a 512 MB buffer pool. With a 1 GB pool, Q2 runs out of buffer memory.

On every other criterion **Neo4j and FalkorDB both pass**, and LadybugDB fails three: identical results, parameters in variable-length filters, and project health. Neo4j and FalkorDB therefore tie, and the pre-registered tie-break ("maturity and tooling") selects Neo4j.

| | Neo4j Community 5.26.31 | FalkorDB 6.0.2 | LadybugDB 0.15.3 |
|---|---|---|---|
| 1. Identical results | **pass** | **pass** | **fail** (walk semantics, 1/20 parameter sets on Q2) |
| 2. p95 at scale 40, 1 GB then 1.5 GB | **fail** (1 GB: OOM; 1.5 GB: Q1/Q2/Q4/Q5 over) | **fail** (1 GB: OOM in load) | **fail** (512 MB pool: load fails; 1 GB pool: Q2 errors) |
| 2'. Same thresholds at scale 4 (not the gate) | pass at 1.5 GB (warm); 1 GB OOM with 512m+512m | **pass at 1 GB, warm and cold** | fail (Q2 p95 744 ms, Q2x 588 ms) |
| 3. Rebuild ≤ 15 min at scale 4 | **pass** (51 s) | **pass** (64 s) | **pass** (13 s) |
| 4. kill -9 during writes, no loss / no duplicate | **pass** (0 acknowledged writes lost) | **pass** after replay (image default loses acknowledged writes; AOF: 0 lost) | **pass** (0 lost) |
| 5. Parameters in variable-length temporal filters | **pass** | **pass** | **fail** (binder error, still in 0.21.2) |
| 6. Client under Bun | **pass** (HTTP API via `fetch`) | **pass** (RESP and `node-redis`) | **pass** (native addon) |
| 7. Project health and licence | **pass** (GPLv3, mature) | pass with conditions (SSPLv1, younger) | **fail** (MIT, but a one-year-old fork with one npm maintainer and a correctness regression in 0.21.2) |
| 30 days stable under the cap | not measurable here | not measurable here | — |

### Recommendation

**Production on the ~7.6 GB VPS: Neo4j Community 5.26 LTS (5.26.31 tested), in a 1.5 GB container with heap 512m and page cache 512m, for graphs up to about 1.3 M edges (scale 4).** It is chosen by the pre-registered tie-break. Neo4j also brings:

- the richest temporal Cypher of the three (quantified path patterns and `shortestPath` with parameterised predicates);
- durability by default;
- a disk-backed store, so growth degrades latency instead of killing the process;
- access to GDS Community for the algorithms the study needs (personalised PageRank, centralities; per 04, not measured here).

Conditions measured here:

- **Never 1 GB with 512m + 512m.** That configuration was OOM-killed loading scale 4.
- **1 GB is possible only with heap 384m + page cache 256m,** and it has no headroom: 0.94–1.0 GB anonymous memory and constant reclaim. Use the 1.5 GB budget.
- **Size the page cache to the store.** The store is 233 MB at 1.3 M edges and 2.2 GB at 13 M edges. Beyond scale 4, budget about 1 GB plus the store size; the 512 MB page cache is why scale 40 fails.
- **Bound the transaction-log retention.** The default kept 772 MB of logs after one scale-4 load, 1.8 GB after a rebuild, and 5.9 GB at scale 40.
- **Rebuild with relationship-first batched deletes, or into a fresh store.** Node-batched `DETACH DELETE` exceeds the 358 MiB transaction memory pool.
- **Write explanation paths with `shortestPath(...) WHERE all(...)`.** It is 2.5× (scale 4) to 18× (scale 40) faster than `SHORTEST 1` with a quantified path pattern.
- **Run warm-up queries after a restart.** Cold p95 for the first queries is 0.5–1.3 s at scale 4.

**Second choice: FalkorDB 6.0.x in a 1 GB container, with `appendonly yes`/`appendfsync everysec`, a `maxmemory` setting, and the image's 1 s query timeout and 10,000-row result cap lifted.** It is the best measured fit at realistic size:

- every threshold passes at scale 4 under 1 GB, warm and cold;
- steady usage is 378 MB, about one third of Neo4j's;
- restart takes 2 s.

Prefer it if 1.5 GB cannot be given to the graph or if cold latency after deploys matters. Its limits:

- memory grows about 185 bytes per edge, so it is OOM-killed at 13 M edges under 1 GB;
- the image default (RDB snapshots only) lost 5,000 acknowledged assertions on kill -9;
- SSPLv1 licence (fine for private internal use);
- a Cypher subset: no quantified path patterns, and no edge predicate in `shortestPath`;
- only basic algorithms.

**LadybugDB is not suitable as the serving graph.** Parameters are refused in recursive filters, Q2 takes 0.5–0.9 s at scale 4, and a writer process locks every other process out of the file. Its default walk semantics differ from Neo4j/FalkorDB, and it raised internal errors on valid `MERGE` statements. Version 0.21.2 still refuses the parameters and returns wrong answers on Q1/Q2 for this workload. It remains usable as an offline or embedded analysis store (fast `COPY`, compact, 0.6 s Q4 scan at scale 40).

The a-priori statement of 04 §16 item 5 is confirmed:

- Neo4j wins on expressiveness and maturity.
- FalkorDB wins on memory.
- LadybugDB loses on governance and on the recursive operator.

## Setup

| Item | Value |
|---|---|
| Host | Apple M3 (8 cores), 8 GiB RAM, macOS 26.6 (Darwin 25.6.0) |
| Container runtime | Docker Desktop, Engine 29.8.2, Linux VM 8 vCPU / 3.82 GiB, kernel 7.0.14-linuxkit, cgroup v2, overlayfs; four unrelated containers running (about 200 MB) |
| Memory caps | `--memory` = `--memory-swap` (no swap); cgroup `memory.current`/`memory.peak`/`memory.events` and `docker stats` sampled |
| Clients | Node 22.17.0 (harness), Bun 1.3.13 (client checks) |
| Neo4j | `neo4j@sha256:c7d25c0eeebfe125718d58b72ed5d663c85d0479047733845eb2237c67ce8069` (the `neo4j:5-community` index on 2026-10-10, image created 2026-10-06), Neo4j Kernel 5.26.31 community; `NEO4J_AUTH=none`, heap initial = max 512m, page cache 512m (one supplementary run: 384m / 256m), `db.transaction.timeout=900s`; HTTP API `POST /db/neo4j/tx/commit`. Pulled by digest so the local `neo4j:5-community` tag (5.26.25, used by the dev environment) was not moved |
| FalkorDB | `falkordb/falkordb@sha256:107455e862a824e45e8e9f5a7fbfdf5e00a08b14e13eae2577c72fd9e3f59ba6` (created 2026-10-08), module `graph` 60002 = v6.0.2, Redis 8.10.2; `BROWSER=0`; `FALKORDB_ARGS=MAX_QUEUED_QUERIES 25 TIMEOUT_DEFAULT 300000 RESULTSET_SIZE -1` (the image default is `TIMEOUT 1000 RESULTSET_SIZE 10000`); persistence = image default (RDB `save 3600 1 300 100 60 10000`, no AOF), plus one run with `--appendonly yes --appendfsync everysec` |
| LadybugDB | `@ladybugdb/core` 0.15.3 (storage version 40), darwin-arm64 prebuilt from the repository's `gitnexus` 1.4.10 dependency; buffer pool 512 MB (1024 MB for the scale-40 retry). Supplementary: 0.15.3 and 0.21.2 linux-arm64 installed inside a throwaway `node:22-trixie-slim` container (`sha256:154ba2f4d6fec323d28e4f4bb86bba4677f1223391a1979cf521304e03a98dfa`), 1 GiB cap |
| Data | seed 20261010, generator byte-identical to the study harness of `02` §10. Scale 1 = 113,766 nodes / 326,768 edges; scale 4 = 452,766 / 1,307,488; scale 40 = 4,520,766 / 13,069,203. 16 relationship types with `vf`/`vt`/`rec`; 5 `SUPPLIES` self-loops at scales 1 and 4, 2 at scale 40 |

### Protocol and interpretations

These interpretations were fixed when the harness was written, after the scale-1 smoke tests and before the measured matrix.

- **Queries.** There are 20 parameter sets (workload seed 42). Q1–Q5 are those of `02` §10. Each engine runs its native form, written in its own dialect:
  - Neo4j Q2 is a quantified path pattern with `$t` inside the repeated filter; Q5 is `SHORTEST 1`.
  - FalkorDB Q2 uses `all(r IN relationships(path) …)`; Q5 enumerates filtered paths and takes `min(length)`, because its `shortestPath` accepts no edge predicate.
  - LadybugDB uses recursive patterns with the date inlined, because parameters are refused there.
  - Q2x, the same question as an explicit 1-hop `UNION ALL` 2-hop, is reported for every engine. Other variants are reported as capability checks only.
- **Latency.**
  - Warm is a first pass over the 20 sets, then 3 measured passes (60 samples).
  - Cold is the first execution of each query after a container restart (server) or in a fresh process (embedded), repeated 5 times. Engine caches are cold, but the OS page cache of the Docker VM or macOS is not dropped.
  - Each stage stops after 120 s, which is marked `*`.
  - **The p95 gate is applied to warm p95**, and cold p95 is reported.
- **Memory cap.** For containers, the cap is the container limit with swap off, and failure means an OOM kill or an error. For the embedded engine, it is the process peak RSS, plus the supplementary Linux runs under a real 1 GiB cgroup.
- **Rebuild.** The populated graph is wiped and reloaded through the client path:
  - Neo4j: batched deletes over HTTP, then batched `UNWIND` loads;
  - FalkorDB: `GRAPH.DELETE`, then `UNWIND` loads over RESP;
  - LadybugDB: a new file filled by `COPY`, then swapped in.
- **Crash test.** A single-writer projector applies 20,000 idempotent assertions, 500 per transaction, and stores its watermark in the same transaction. `docker kill` (or `SIGKILL` of the embedded writer) fires after 10 acknowledged batches. After the restart:
  1. consistency is checked (watermark = assertions = distinct = edges);
  2. resume runs from the stored watermark with a 2-batch overlap;
  3. everything is replayed again;
  4. exactly 20,000 assertions must remain.

## Load, rebuild, footprint

| Run | Load s (edges/s) | Rebuild s | Disk after load | Steady memory | Peak memory | Outcome |
|---|---|---|---|---|---|---|
| Neo4j s1, 1 GiB (512m/512m) | 11.0 (38,701) | 11.7 | 258 MB (tx logs, store not yet checkpointed) | 938 MB | 1,024 MB (= limit; 912 MB anon, ~2,100 reclaim events) | survives, pinned at the limit |
| Neo4j s4, 1 GiB (512m/512m) | — | — | — | — | — | **OOM-killed during the edge load** (exit 137) |
| Neo4j s4, 1 GiB (384m/256m) | 30.0 (54,590) | 49.5 | store 218 MB + tx logs 772 MB | 949 MB | 1,024 MB (= limit; anon up to 1,003 MB) | survives, no headroom |
| Neo4j s4, 1.5 GiB (512m/512m) | 34.2 (47,113) | 50.8 (wipe 19.0 + reload 31.8) | store 233 MB + tx logs 772 MB | 1,094 MB | 1,536 MB (= limit; anon 1,083 MB) | ok |
| Neo4j s40, 1 GiB (512m/512m) | — | — | — | — | — | **OOM-killed during load** |
| Neo4j s40, 1.5 GiB (512m/512m) | 303.2 (49,319) | not run | store 2,186 MB + tx logs 5,919 MB | 1,451 MB | 1,536 MB (anon 1,428 MB, ~464 k reclaim events) | loads, I/O bound |
| FalkorDB s1, 1 GiB | 14.9 (22,649) | 15.3 | RDB 16 MB | 229 MB | 311 MB | ok |
| FalkorDB s4, 1 GiB | 65.6 (20,436) | 64.2 | RDB 61 MB (AOF run: 127 MB) | 378 MB (`used_memory` 256 MB) | 655 MB (during rebuild) | ok |
| FalkorDB s40, 1 GiB | — | — | — | — | — | **OOM-killed during load** (extrapolated need ≈ 2.4 GB `used_memory`) |
| LadybugDB s1, buffer 512 MB | 0.6 (746,299) | 0.8 | 25 MB | RSS 128 MB | RSS 258 MB | ok |
| LadybugDB s4, buffer 512 MB | 18.6 (70,923) | 12.6 | 80 MB | RSS 139 MB | RSS 556 MB | ok |
| LadybugDB s40, buffer 512 MB | — | — | — | — | — | **load fails**: "Buffer manager exception: … buffer pool is full" |
| LadybugDB s40, buffer 1024 MB | 120.8 (108,868) | not run | 607 MB | RSS 129 MB | RSS 1,055 MB | loads; Q2/Q2x fail (below) |
| LadybugDB 0.15.3 Linux s4, 1 GiB cgroup | 11.1 | — | 80 MB | RSS 694 MB | 705 MB | ok |
| LadybugDB 0.21.2 Linux s4, 1 GiB cgroup | 1.3 | — | 78 MB | RSS 339 MB | 340 MB | wrong answers (below) |

Startup and restart times:

- **Neo4j:** first start 7–13 s, restart 16–21 s, crash recovery 10–34 s.
- **FalkorDB:** start 0.2 s, restart with RDB reload 2–4 s at scale 4, crash restart 1.6–2.3 s.
- **LadybugDB:** opening the file read-only takes 15–17 ms at scale 4 and about 100 ms at scale 40; reopening after a crash takes 0.13–0.15 s.

## Latency (ms, warm p50 / p95 — cold p50 / p95)

| Run | Q1 | Q2 | Q2x | Q3 | Q4 | Q5 |
|---|---|---|---|---|---|---|
| Neo4j s1, 1 GiB | 83 / 210 — 817 / 2,430 | 9 / 20 — 388 / 1,787 | 10 / 22 — 403 / 1,638 | 2 / 3 — 55 / 370 | 121 / 219 — 431 / 647 | 6 / 8 — 197 / 504 |
| FalkorDB s1, 1 GiB | 21 / 34 — 29 / 49 | 3 / 8 — 5 / 10 | 3 / 6 — 4 / 7 | 4 / 4 — 7 / 7 | 230 / 365 — 213 / 268 | 30 / 34 — 34 / 50 |
| LadybugDB s1 | 19 / 29 — 34 / 77 | 148 / 201 — 145 / 303 | 77 / 159 — 77 / 490 | 2 / 3 — 4 / 8 | 87 / 208 — 80 / 86 | 6 / 8 — 8 / 9 |
| **Neo4j s4, 1.5 GiB** | 112 / 190 — 945 / 1,278 | 28 / 79 — 542 / 976 | 30 / 90 — 455 / 657 | 2 / 5 — 70 / 116 | 461 / 821 — 547 / 914 | 9 / 12 — 225 / 465 |
| Neo4j s4, 1 GiB (384m/256m) | 96 / 203 — 1,113 / 1,314 | 26 / 67 — 570 / 745 | 28 / 66 — 454 / 621 | 2 / 2 — 57 / 127 | 455 / 631 — 874 / 1,214 | 10 / 18 — 285 / 901 |
| **FalkorDB s4, 1 GiB** | 23 / 38 — 28 / 45 | 12 / 29 — 19 / 33 | 9 / 26 — 9 / 26 | 14 / 17 — 21 / 25 | 1,040 / 1,169 — 897 / 1,092 | 34 / 47 — 35 / 38 |
| **LadybugDB s4** | 25 / 57 — 49 / 87 | 526 / 744 — 544 / 827 | 178 / 588 — 174 / 669 | 2 / 2 — 7 / 7 | 103 / 117 — 109 / 117 | 10 / 11 — 13 / 15 |
| LadybugDB 0.15.3 Linux s4, 1 GiB | 29 / 56 — 55 / 112 | 542 / 926 — 667 / 864 | 137 / 304 — 137 / 438 | 3 / 4 — 17 / 35 | 109 / 126 — 107 / 128 | 15 / 35 — 24 / 36 |
| LadybugDB 0.21.2 Linux s4, 1 GiB | 1,271 / 2,030 — 1,160 / 1,888 | 772 / 1,429 — 775 / 1,364 | 421 / 1,083 — 411 / 1,032 | 4 / 4 — 72 / 94 | 86 / 113 — 92 / 124 | 30 / 35 — 34 / 45 |
| **Neo4j s40, 1.5 GiB** | 123 / 222 — 9,842 / 14,295 | 5,442 / 24,632* — 15,247 / 50,795 | 4,875 / 31,330* — 10,582 / 36,780 | 6 / 10 — 163 / 225 | 7,186 / 9,897* — 8,970 / 10,386 | 160 / 247 — 1,823 / 3,009 |
| **LadybugDB s40, buffer 1024 MB** | 56 / 88 — 112 / 134 | error† — 5,335 / 5,776 (3/5 ok) | error† — 328 / 931 (2/5 ok) | 2 / 3 — 23 / 28 | 605 / 692 — 873 / 920 | 55 / 65 — 165 / 306 |

`*` = 120 s budget reached (17 or fewer of the 20 sets in the first pass). † = "Buffer manager exception: Unable to allocate memory! The buffer pool is full". Thresholds: 200 ms for Q1, Q2, Q3, Q5 and 2 s for Q4.

Alternative forms measured as capability checks (same answers as the native form):

- **Neo4j Q5:** `shortestPath((a)-[*1..5]->(b)) WHERE all(r IN relationships(path) WHERE …)` runs in 3.4 ms p50 at scale 4 and **8.9 / 14.2 ms p50 / p95 at scale 40**. `SHORTEST 1` with a quantified path pattern takes 160 / 247 ms there. So Q5 at scale 40 passes in this form.
- **Neo4j Q2:** a position-anchored rewrite was slower (340 / 929 ms at scale 4), so it was not pursued.

## Result equality

Normalized rows were compared for every parameter set (exact for integers and strings, 1e-9 relative for floats). The reference is Neo4j.

| Scale | FalkorDB vs Neo4j | LadybugDB 0.15.3 vs Neo4j |
|---|---|---|
| 1 | identical: 6 queries × 20 sets | identical except Q2 and Q2x on set 0: position 13510 has 33 paths instead of 32 |
| 4 | identical: 6 queries × 20 sets | identical except Q2 and Q2x on set 12: position 52535 has 31 paths instead of 30 |
| 40 | not loaded | Q1, Q3, Q5 identical (20/20), Q4 identical on the 15 sets Neo4j completed; Q2/Q2x not comparable (LadybugDB errors) |

- **Within each engine,** Q2 and Q2x are identical.
- **The LadybugDB difference is path semantics, not data.**
  - LadybugDB matches homomorphically (walk): a path may reuse a relationship, so a start issuer with a valid `SUPPLIES` self-loop yields the extra 2-hop walk loop → loop. Undirected Q3 likewise counts a self-loop twice.
  - Neo4j and FalkorDB use relationship isomorphism (trail).
  - LadybugDB's own `TRAIL` option on the recursive Q2 gives **identical** results to Neo4j at both scales. Its explicit 2-hop pattern (Q2x) has no such option.
  - The earlier study harness fingerprinted only the first parameter set, which is why `02` §10 reported "identical across all engines".
- **LadybugDB 0.21.2 is wrong on this workload.** Under the same container setup, Q1, Q2 and Q2x differ from Neo4j, FalkorDB and 0.15.3 on all 20 parameter sets (for example Q1 country 0: 2,042 vs 2,600), while Q3–Q5 match. A probe confirmed that 0.21.2 loaded the data correctly: all 60 position → ETF edges and the sampled HOLDS, ISSUED_BY and OPERATES_IN edges are present. This is a query-evaluation regression.

## Parameters inside variable-length temporal filters

| Engine | Form | Accepted | Same answer as literal / main form |
|---|---|---|---|
| Neo4j | quantified path pattern `((x)-[r:SUPPLIES]->(y) WHERE r.vf <= $t …){1,2}` | yes | yes |
| Neo4j | `[e:SUPPLIES*1..2]` with `all(r IN e WHERE r.vf <= $t …)` | yes | yes |
| Neo4j | `SHORTEST 1` with `$t` in the quantified pattern; `shortestPath` with `all(… $t …)` | yes | yes |
| FalkorDB | `path = (s)-[:SUPPLIES*1..2]->(c) WHERE all(r IN relationships(path) WHERE r.vf <= $t …)` (and Q5 equivalent) | yes | yes |
| LadybugDB 0.15.3 and 0.21.2 | `-[:SUPPLIES*1..2 (r, n \| WHERE r.vf <= $t …)]->` and `* SHORTEST` | **no**: "Binder exception: Cannot evaluate $_16_ because it does not depend on n or r" | literals required, so every as-of date recompiles the query |

## Crash test (kill -9 during a write burst)

| Run | Acknowledged before kill | Write rate (assertions/s) | Restart s | After restart (watermark / assertions) | Acknowledged lost | Resume s | Final | No loss / no duplicate |
|---|---|---|---|---|---|---|---|---|
| Neo4j s1, 1 GiB | 5,500 | 6,031 | 9.8 | 5,500 / 5,500 | 0 | 1.8 | 20,000 (distinct 20,000) | yes / yes |
| Neo4j s4, 1.5 GiB | 5,500 | 4,498 | 26.8 | 6,000 / 6,000 (in-flight batch committed, acknowledgement lost) | 0 | 3.5 | 20,000 | yes / yes |
| Neo4j s4, 1 GiB (384m/256m) | 6,000 | 5,414 | 33.9 | 6,000 / 6,000 | 0 | 3.2 | 20,000 | yes / yes |
| FalkorDB s1, image default (RDB) | 5,000 | 1,379 | 1.6 | **0 / 0** (last snapshot) | **5,000** | 31.5 | 20,000 | yes / yes (by replay) |
| FalkorDB s4, image default (RDB) | 5,000 | 2,327 | 1.7 | **0 / 0** | **5,000** | 30.4 | 20,000 | yes / yes (by replay) |
| FalkorDB s4, AOF everysec | 5,000 | 2,089 | 2.3 | 5,000 / 5,000 | 0 | 27.7 | 20,000 | yes / yes |
| LadybugDB s1 | 5,000 | 479 | 0.13 (reopen) | 5,000 / 5,000 | 0 | 31.5 | 20,000 | yes / yes |
| LadybugDB s4 | 5,000 | 132 | 0.15 (reopen) | 5,000 / 5,000 | 0 | 122.5 | 20,000 | yes / yes |

- **Every engine restored a consistent state.** There was never a partial batch, and the watermark always equalled the assertion count. So the "watermark in the same transaction + idempotent `MERGE`" projector design meets the criterion even when the engine loses recent writes.
- **The 10,000-assertions-per-day write load** is far below every measured rate (the lowest is 132/s).
- **LadybugDB's write rate is low** because 0.15.3 needs one statement per relationship `MERGE`, with `WHERE` lookups (see the operational findings).

## Clients under Bun, multi-process access

- **Bun 1.3.13 replays all six queries over the 20 sets with results identical to Node** for: Neo4j over the HTTP API with `fetch`, FalkorDB with the minimal RESP client and with the workspace's `node-redis` 5.11, and the LadybugDB native addon.
- **Bun auto-loads `.env` from its working directory,** so the harness starts it from the data directory.
- **The official Neo4j Bolt driver was not tested** (no new dependency).
- **LadybugDB 0.15.3 across processes:**
  - a writer (read-write open) blocks any other process, read-only or read-write ("Could not set lock on file");
  - a reader blocks a writer;
  - only several read-only processes can share the file.

  So the "projector writes, API reads" shape needs a single process or a file swap.

## Project health and licence (checked 2026-10-10/11)

| | Neo4j | FalkorDB | LadybugDB |
|---|---|---|---|
| Licence | GPLv3 (Community) | SSPLv1: internal use fine, offering it as a service triggers §13 | MIT |
| Governance | Neo4j Inc.; repository since 2012, 17.3 k stars; 5.26 LTS still patched (5.26.31) next to calendar releases (default branch `2026.09`) | FalkorDB Ltd.; repository since 2023 (RedisGraph lineage), 8.7 k stars, 925 open issues; v6.0.2 released 2026-10-08, v4.22 line still maintained | fork of Kùzu, repository created 2025-10-07, 1.8 k stars; a single npm maintainer; 0.21.0 → 0.21.2 within three days (2026-09-29 → 10-01); repository pins 0.15.3 |
| Assessment | mature | young but active, commercially backed | fork too young; regression observed in 0.21.2 |

## Operational findings

1. **Neo4j memory overhead beyond heap and page cache is about 250–400 MB.** With 512m + 512m, 1 GiB is not viable: OOM at scale 4 and pinned at the limit at scale 1. 1.5 GiB holds scale 4 with about 1.1 GB anonymous memory.
2. **Neo4j's transaction memory pool** (`dbms.memory.transaction.total.max` = 70% of heap = 358 MiB) rejects node-batched `DETACH DELETE` at scale 4. That covers server-side `CALL {} IN TRANSACTIONS OF 1000 ROWS` and client-side 1,000-node transactions, because the first nodes are dense hubs. Deleting relationships first, 10,000 per transaction, then nodes, works (19 s).
3. **Neo4j Community has no `db.checkpoint()`.** Default transaction-log retention keeps 0.77–5.9 GB of logs (see Recommendation): set `db.tx_log.rotation.retention_policy`.
4. **Neo4j cold latency.** The first execution of each query after a restart takes 0.5–1.3 s at scale 4 and seconds at scale 40, because plan and page caches are empty. Run warm-up queries at start.
5. **FalkorDB image defaults are unsafe for this use:**
   - a 1 s read timeout and a 10,000-row result cap;
   - a Next.js browser UI in the same container;
   - RDB-only persistence.

   Override all of them. Memory runs about 185 bytes per edge (`used_memory`), with RSS about 1.5–1.9× `used_memory`.
6. **LadybugDB 0.15.3 bugs and limits:**
   - `UNWIND … MATCH (x {key: r.k}) … MERGE (x)-[:R]->(y)` and two relationship `MERGE`s in one statement both fail with the internal error `unordered_map::at: key not found`;
   - a 512 MB buffer pool is too small to load or query scale 40;
   - the Linux prebuilt needs `GLIBCXX_3.4.31` (GCC 13), so it does not load on Debian 12 (bookworm) based images.

## Not measured, limitations

- **Hardware.** Everything ran on a Docker Desktop VM on an Apple M3, not on the VPS. Absolute numbers will differ; the protocol requires a re-run on the VPS, then 30 days stable under the cap.
- **Backup and restore timings** were not measured (§16 item 3), apart from FalkorDB `SAVE` (0.5 s at scale 4).
- **Not tested:** Neo4j calendar releases (2025.x/2026.x) and the Bolt driver; FalkorDB at 1.5 GiB for scale 40 (extrapolated at about 2.4 GB `used_memory`, so not run).
- **Load conditions.** Measurements are single-client (no concurrent reads during writes), and OS page caches were not dropped for the cold runs.
- **Rebuild at scale 40 was not run.** The criterion is defined at scale 4. Load-from-empty at scale 40 took 303 s (Neo4j) and 121 s (LadybugDB).
- **Earlier versions of the result files.** The first Neo4j scale-4 run at 1.5 GiB failed in the rebuild wipe (finding 2). Its rebuild and crash figures above come from a second container with the identical configuration; queries and cold runs come from the first. The scale-40 Neo4j variant checks ran before the variant budget was added, so they cover 17/20 sets where the main Q2 was truncated.

## Reproduce

```sh
R=${TMPDIR:-/tmp}/finance-os-graph-bakeoff
for s in 1 4 40; do node scripts/graph-bakeoff/generate.mjs --scale $s --root "$R"; done
node scripts/graph-bakeoff/ladybug.mjs run --scale 4 --root "$R"
node scripts/graph-bakeoff/neo4j.mjs run --scale 4 --mem 1.5g --image neo4j@sha256:c7d25c0eeebfe125718d58b72ed5d663c85d0479047733845eb2237c67ce8069 --root "$R"
node scripts/graph-bakeoff/neo4j.mjs run --scale 4 --mem 1g --heap 384m --pagecache 256m --root "$R" --out "$R/results/neo4j-s4-1g-h384-pc256.json"
node scripts/graph-bakeoff/falkordb.mjs run --scale 4 --mem 1g --root "$R"
node scripts/graph-bakeoff/falkordb.mjs run --scale 4 --mem 1g --aof --phases load,crash --root "$R"
node scripts/graph-bakeoff/neo4j.mjs run --scale 40 --mem 1.5g --phases load,queries,params,cold --root "$R"
node scripts/graph-bakeoff/ladybug.mjs run --scale 40 --buffer-mb 1024 --phases load,queries,cold --root "$R"
node scripts/graph-bakeoff/compare.mjs --root "$R"
```

See [README.md](README.md) for options and what each phase measures.
