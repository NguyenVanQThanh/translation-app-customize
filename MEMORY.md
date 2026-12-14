# MEMORY.md — project memory, checkpoints & related nodes

Single in-repo memory store for all agents working in this project.
File-based memory is the best match for this harness (pstack is markdown-driven;
harnesses bundle file memory at no extra cost, unlike Mem0/Zep/Letta which are
for cross-app, multi-user, temporal-graph needs).

Rules:
- Every agent session updates this file at phase changes and before ending.
- Keep entries short; link to files, don't paste code.
- Checkpoints are resumable: a new session can pick up from the latest one.
- **Two-layer memory**: this file = checkpoints/project map (human-readable,
  git-committed). Mem0 MCP (`mcp_mem0_*` tools, configured in
  `.vibe/config.toml`) = semantic long-term memory (preferences, facts,
  decisions) queried with search before starting work and written after
  decisions. MEM0_API_KEY lives only in `~/.vibe/.env`.
- **Remote brain (third layer)**: `memory-bank/` syncs to a **private GitHub
  repo** (repo sketches + dated memories). Pull/push via
  `scripts/memory-pull.sh` / `scripts/memory-push.sh` (repo URL from env
  `MEMORY_BRAIN_REPO`). Integrity via SHA-256 index key in
  `.vibe/harness/memory-security.toml` — verified on pull, updated on push.

## Current state
- Harnesses (tool-scoped):
  - `.claude/pstack/` + `.claude/rules/pstack-models.md` (Claude Code / Cursor)
  - `.vibe/` + `.vibe/harness/model-routing.md` (Vibe CLI: GLM-5.4 orchestrator / Mistral Large 4 planner-tester / DeepSeek workers)
  - `.agents/` (Antigravity: `rules/project-harness.md`, `rules/model-routing.md` for Orchestrator/Neon/Carbon/Hydrogen, `skills/memory-sync/SKILL.md`)
- Memory: `MEMORY.md` (in-repo) + Mem0 MCP (`.vibe/config.toml`) + `memory-bank/` (gitignored independent repo, branch `translation-app-customize`)
- Session settings: reasoning effort per role in tool-scoped routing files; context window clamped to 250k–300k for all models

## Checkpoints
<!-- format: - [ ] YYYY-MM-DD HH:MM UTC — <what was done> — next step — by <agent/model> -->
- [x] 2026-12-11 17:15 UTC — Cleaned `.vibe`/`.claude` Bazi leftovers, created `.agents/` Antigravity harness, decoupled `memory-bank/` (no submodule), synced SHA-256 index, and prepared initial commits — start Week 1 AIM-2 study artifacts — by Antigravity

## Related nodes (project map)
<!-- format: - <area> → <path> — <one-line purpose> -->
- Antigravity harness → `.agents/` — workspace rules (`project-harness.md`, `model-routing.md`) and `memory-sync` skill
- Claude/Cursor harness → `.claude/pstack/` & `.claude/rules/pstack-models.md` — skills, playbooks, principles, pstack overrides
- Vibe harness → `.vibe/harness/` & `.vibe/config.toml` — pstack summary, API-key routing, Mem0 MCP, memory security
- Project rules → `AGENTS.md` / `CLAUDE.md`
- Sync scripts → `scripts/memory-pull.sh` / `scripts/memory-push.sh`
- Milestones → `docs/milestones/`

## Decisions log
<!-- format: - YYYY-MM-DD — decision — rationale -->
- 2026-12-08 — Model split: glm-5.4 = orchestrator/project-level, mistral-large-4-0 = hard-module planning/testing, deepseek = routine; context clamp 250k–300k — user-defined routing for API-key sessions
- 2026-12-11 — Added `.agents/` for Antigravity (Orchestrator/Neon High, Carbon, Neon, Hydrogen) and kept `memory-bank/` as a gitignored independent repo (no Git submodule) on branch `translation-app-customize` — avoids `.gitmodules` private URL leaks, avoids parent gitlink churn, and keeps `scripts/memory-*.sh` clean
