# AGENTS.md — Project context for agentic CLIs (Vibe / Codex / etc.)

This file is auto-read by agentic tools that honor the `AGENTS.md` convention,
including Vibe. It tells you how this repo's agent harness is set up.

## Agent harness — pstack (vendored)

The full **pstack** harness source lives at `.claude/pstack/` (vendored from
`github.com/cursor/plugins`, author lauren/@poteto). Vibe-side summary:
`.vibe/harness/pstack.md`.

```
.claude/pstack/
├── skills/                  # /poteto-mode + 22 playbooks + 24 principles + support skills
├── docs/guide/              # 10-step usage guide
├── docs/harness/claude-code.md
└── README.md                # upstream readme (install, playbooks, skills table)
```

## How to work here

- **Default entry point: `/poteto-mode <goal + how you'll know it's done>`.**
  It matches a playbook, copies its steps into a todo list, and calls the other
  skills as steps fire. To run a skill directly, read its
  `.claude/pstack/skills/<name>/SKILL.md` and follow it.
- **Verify, don't assume**: prove behavior with real runs/tests before
  declaring done ("prove it works" principle).
- **Parallelism**: one task per branch + git worktree; agents must not share
  a branch.
- **Steering**: use the 24 principle names (see
  `.claude/pstack/docs/guide/08-principles.md`) to redirect mid-task.
- **Help**: `/poteto-help <question>` when unsure which skill/playbook fits.
- **Model routing (tool-scoped)**:
  - Claude Code / Cursor (`pstack`): `.claude/rules/pstack-models.md` (project budget **medium**, effort one step below `large`; plan-execution tasks under L → `claude-sonnet-5-5`, L and up → `claude-opus-5-5`).
  - Vibe CLI (API-key sessions): `.vibe/harness/model-routing.md`.
  - Antigravity: `.agents/rules/model-routing.md`.
- **Memory bank**: `memory-bank/` is an independent gitignored repository (no Git submodule), synced on branch `translation-app-customize` via `scripts/memory-pull.sh` and `scripts/memory-push.sh`.
- **Checkpoint workflow (mandatory)**: after finishing each part/task/phase (not only at session end):
  1. Append a dated checkpoint line to `MEMORY.md` (format: `- [x] YYYY-MM-DD HH:MM UTC — <what was done> — next step — by <agent>`).
  2. Write a dated note in `memory-bank/memories/YYYY-MM-DD-<topic>.md` and register it in `memory-bank/INDEX.md`.
  3. Run `MEMORY_BRAIN_BRANCH=translation-app-customize bash scripts/memory-push.sh`, then commit the updated `MEMORY.md` + `.vibe/harness/memory-security.toml` (new `index_sha256`) in the main repo.
  This keeps memory-bank in sync at every milestone, so an interrupted session is always resumable from the latest checkpoint.

## Hard rules

- **Never read or print real env files** (`.env`, `.env.local`, `.env.*.local`,
  `.env.development|production|staging|test`). Safe: `.env.example`,
  `.env.sample`, `.env.template`. If a real value is needed, ask the user.
- **English only**: all source files, code comments, docs, commit messages,
  and file contents are written in English. (User conversation may be
  Vietnamese, but anything committed to the repo is English.)
- **File headers**: created/modified source files carry `createdAt`,
  `createdBy`, `updatedAt`, `updatedBy` in native comment syntax.
- **Business handlers**: numbered process list in the docstring + matching
  `// N.` inline markers.
- Keep replies short: Result / Changed files / Next / Notes (see `CLAUDE.md`).
