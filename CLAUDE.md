# Project rules for Claude

## Output style — KEEP IT SHORT

Reply with only these four sections, as short as possible, omitting empty ones:

1. **Result** — 1–2 sentences on what was accomplished.
2. **Changed files** — paths with a few words each.
3. **Next** — brief bullets for follow-up work.
4. **Notes** — risks or caveats, if any.

No preamble, no recap, no restating the request, no narrating tool calls.

## Secret files — DO NOT READ

Never read or print real env files: `.env`, `.env.local`, `.env.development`, `.env.production`, `.env.staging`, `.env.test`, any `.env.*.local`. Safe: `.env.example`, `.env.sample`, `.env.template`.

If a task needs a real `.env` value: read `.env.example` for the expected keys, ask the user. Never echo/cat/grep/redirect the file.

## Agent harness — pstack (vendored)

This repo vendors the full **pstack** harness (by lauren/@poteto, from `github.com/cursor/plugins`) at:

```
.claude/pstack/
├── skills/                  # 60 skills incl. /poteto-mode + 22 playbooks + 24 principles
├── docs/guide/              # 10-step guide (setup → overnight runs)
├── docs/harness/claude-code.md  # name mapping if running under Claude Code
└── README.md
```

Working rules when doing agentic work in this repo:

- **Entry point is `/poteto-mode`**: give it a goal plus a checkable outcome; it picks a playbook (bug-fix, feature, perf, hillclimb, prototype, autopilot, shipping...) and routes the other skills. Don't micromanage skill selection.
- **Verify before claiming done** ("prove it works"): run the real flow / tests, don't trust a green build alone. Use verification skills (`create-verification-skill`, `benchmark-checklist`) for anything user-visible or numeric.
- **Parallel work = separate worktrees**: one task per branch + `git worktree`, never shared branches.
- **Model routing (tool-scoped)**:
  - Claude Code / Cursor (`pstack`): `.claude/rules/pstack-models.md` — budget **medium** (effort one step below `large`). Plan-execution tasks (plan already created by an agent/orchestrator): **under L → Sonnet** (medium), **L and up (incl. XL) → Opus** (high-fast; xhigh-fast for XL). No pre-existing plan → role defaults in that file.
  - Vibe CLI (API-key sessions): `.vibe/harness/model-routing.md`.
  - Antigravity: `.agents/rules/model-routing.md`.
- **Memory bank**: `memory-bank/` is an independent gitignored repository (no Git submodule), synced on branch `translation-app-customize` via `scripts/memory-pull.sh` and `scripts/memory-push.sh`.
- **Steer with principle names** (24 principles under `skills/principle-*`): e.g. "subtract before you add", "prove it works". Name the principle and the decision it changed in replies.
- Stuck which skill fits? `/poteto-help <question>`.
- Full details: `.claude/pstack/README.md` and `.claude/pstack/docs/guide/README.md`. Vibe-side overview: `.vibe/harness/pstack.md`.

## Coding standards

- **Protected files** — never edit `.env*`/secrets/prod config (only `*.example|sample|template`).
- **English only** — all source files, comments, docs, and commit messages in this repo are written in English.
- **File headers** — every created/modified source file carries `createdAt`, `createdBy`, `updatedAt`, `updatedBy` in native comment syntax.
- **Business handler comments** — functions with business logic get a numbered process list in the docstring + matching `// N.` markers in the body.
