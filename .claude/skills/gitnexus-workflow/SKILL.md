---
name: gitnexus-workflow
description: Use the Finance-OS GitNexus graph for discovery, impact analysis, debugging, refactoring, and final scope verification. Use before editing code symbols or when tracing unfamiliar cross-file behavior.
---

# GitNexus workflow

GitNexus is dynamic code intelligence, not a second documentation or skill generator.

## Choose the operation

`query` (BM25 and vector search) returns nothing on macOS arm64: LadybugDB cannot download its `fts` extension (HTTP 404), even with embeddings built. Do not call it there. Find a concept by name with `cypher`, then use `context`:

```cypher
MATCH (n) WHERE toLower(n.name) CONTAINS 'powens' AND n.filePath CONTAINS 'apps/worker'
  AND NOT n.filePath CONTAINS '.test.' AND label(n) <> 'File'
RETURN label(n) AS kind, n.name, n.filePath LIMIT 10
```

Re-check `query` after a GitNexus upgrade (`pnpm exec gitnexus query login` must return processes).

- Explore a concept: `cypher` name search (above) or a scoped `rg -n`, then `context` on the best symbol.
- Understand one symbol: request its context for callers, callees, modules, and process participation.
- Before editing: run upstream impact for every function, class, or method. Review all depth-1 dependents.
- Debug: locate the suspect symbol by name, inspect its `context`, then read the relevant process trace.
- Rename: use graph-aware rename in dry-run mode, review text-search edits, then apply.
- Before handoff: detect all working-tree changes and confirm the affected flows match the intended scope.

Warn before editing when risk is HIGH or CRITICAL.

Keep graph output small: `detect_changes` lists every section of each touched Markdown file, so for a small diff prefer `git diff --stat` plus `impact` on the edited symbols, and read only the `summary` and `affected_processes` of a full detection. The graph misses some edges (factory results wired in `runtime.ts`, dynamic imports): an empty upstream impact for an exported symbol still needs one scoped `grep` for its name. If a script or configuration symbol is not indexed, report that and perform a manual reference/CI blast-radius search.

## Index lifecycle

- Use `pnpm gitnexus:analyze`; do not run raw `gitnexus analyze` because upstream GitNexus writes competing agent files.
- The wrapper preserves existing embeddings, removes GitNexus-owned instruction blocks, and restores the canonical Claude/Codex skill projections.
- Never use `--skills`; static generated domain skills are intentionally unsupported.
- The index lives in ignored `.gitnexus/` and is derived state, never a source of truth.

Do not replace code reading or tests with graph confidence. The graph narrows the search and makes blast radius explicit.
