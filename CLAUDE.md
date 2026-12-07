# Claude Code

@AGENTS.md

- Specialist community skills are listed by name only (`skillOverrides` in `.claude/settings.json`); the routing table in `docs/agentic.md` names the entry skill and specialists for each task.
- Keep changes scoped, preserve existing working-tree edits, and report validation evidence plus any unrun checks.

## Context budget

- Locate before reading: GitNexus `context`/`impact` (find names with a `cypher` CONTAINS search; `query` is broken on this machine), then `rg -n` scoped to a package, then read line ranges. Do not read whole large files or re-read a file already in context.
- Keep tool output small: run the narrowest test or check first, filter long output to failures while keeping the exit code (`node scripts/quiet.mjs -- <cmd>`), and never print lockfiles, generated code, or full logs.
- Delegate only broad independent sweeps (Explore agent, explicit scope, conclusion only); do not repeat its investigation yourself.
