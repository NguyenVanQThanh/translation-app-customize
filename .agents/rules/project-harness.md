---
description: Core Antigravity workspace rules for translation-app-customize (secrets, coding standards, memory layers, verification)
trigger: always_on
---

# translation-app-customize — Antigravity Workspace Rules

## 1. Secret Safety (Hard Rule)
- Never read, print, echo, or commit real secret files: `.env`, `.env.local`, `.env.*.local`, `.env.development`, `.env.production`, `.env.staging`, `.env.test`, `*.pem`, `*.key`, `id_rsa*`, `credentials*`, `secrets*`.
- Only `.env.example`, `.env.sample`, `.env.template` are safe to inspect or commit.
- Never hardcode API keys or GitHub PATs in scripts, configs, or memory files.

## 2. Verification & Quality
- **Verify before claiming done**: run the real scripts, tests, or git/hash checks after your final edit and report only directly observed results.
- **English only**: all source files, code comments, docs, and commit messages in this repo are written in English.
- **Source file headers**: created or modified source/script files must carry `createdAt`, `createdBy`, `updatedAt`, and `updatedBy` in native comment syntax.
- **Business logic comments**: functions/handlers containing business logic must include a numbered process list in their docstring/header comment with matching `// N.` (or `# N.`) inline markers.
- **Concise responses**: follow `CLAUDE.md` — keep replies tight with `Result`, `Changed files`, `Next`, `Notes` (omitting empty sections).

## 3. Memory Layers & `memory-bank/` Convention
- **Layer 1 (`MEMORY.md`)**: in-repo checkpoints, project map, and decisions log; update at phase boundaries and before ending a session.
- **Layer 2 (`memory-bank/`)**: **independent gitignored repository (never a Git submodule)** synced with the private remote brain on branch `translation-app-customize`.
  - Never stage or commit `memory-bank/` inside `translation-app-customize`.
  - Activate the `memory-sync` skill (`.agents/skills/memory-sync/SKILL.md`) whenever pulling, checkpointing, or pushing `memory-bank/`.

## 4. Domain Scope (translation-app v1.0)
- This repository builds a **local Windows desktop app for EN↔VI / EN-EN translation and vocabulary learning**: a dashboard monitor (saved vocabulary, usage time, exercises incl. IELTS-style reading/listening, mindmap-organized topics) plus a Unikey-style background popup that translates or saves any highlighted text.
- Primary plan: `docs/plan/v1.0-translation-app-plan.md` (architecture, stack, DB schema, milestones M1–M7).
