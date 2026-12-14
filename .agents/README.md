# Antigravity Workspace Harness (`.agents/`)

Project-local customization root for **Antigravity** in `translation-app-customize`.

## Layout

- `rules/project-harness.md` — Always-on workspace rules: secret safety, verification standards, coding conventions, memory layers, and translation-app domain context.
- `rules/model-routing.md` — Always-on Antigravity model routing & subagent tiering (`Orchestrator / Neon High`, `Carbon`, `Neon`, `Hydrogen`) mapped to `invoke_subagent`, `run_workflow`, and plan/execution phases.
- `skills/memory-sync/SKILL.md` — On-demand runbook for syncing the independent `memory-bank/` repository (non-submodule) and verifying its SHA-256 index integrity.

## Coexistence Across Tools

| Tool / CLI | Config & Rules Location |
|---|---|
| **Antigravity** | `.agents/` (`AGENTS.md` + `.agents/rules/*.md` + `.agents/skills/*/SKILL.md`) |
| **Vibe CLI** | `.vibe/` (`.vibe/config.toml` + `.vibe/harness/*`) |
| **Claude Code / Cursor** | `.claude/` (`.claude/pstack/` + `.claude/rules/pstack-models.md` + `CLAUDE.md`) |
| **Shared Memory** | `MEMORY.md` (committed checkpoints) + `memory-bank/` (gitignored independent remote brain, branch `translation-app-customize`) |
