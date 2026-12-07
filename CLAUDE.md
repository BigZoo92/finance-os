# Claude Code

@AGENTS.md

The nearest nested `AGENTS.md` loads when you work in its directory. Shared product rules are not duplicated here.

- Claude project skills are generated under `.claude/skills`; select the matching Finance-OS skill by its frontmatter description. Specialist community skills are listed by name only: the routing table in `docs/agentic.md` says when to invoke them.
- Edit skills only in `.agentic/source/skills`, then run `pnpm agent:skills:sync` and `pnpm agent:skills:check`.
- Use GitNexus for execution-flow discovery, impact before symbol edits, and final change detection. Refresh only with `pnpm gitnexus:analyze`.
- Keep changes scoped, preserve existing working-tree edits, and report validation evidence plus any unrun checks.
- Community skills installed with `npx skills add` are tracked in `skills-lock.json`; skill sync leaves them untouched.

## Context budget

- Locate before reading: GitNexus `query`/`context` for flows and symbols, then `rg -n` scoped to a package, then read line ranges. Do not read whole large files or re-read a file already in context.
- Keep tool output small: run the narrowest test or check first, filter long output to failures while keeping the exit code, and never print lockfiles, generated code, or full logs.
- Delegate only broad independent sweeps (Explore agent, explicit scope, conclusion only); do not repeat its investigation yourself.
