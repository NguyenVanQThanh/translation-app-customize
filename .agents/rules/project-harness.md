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
- **Source file headers**: created or modified source/script files must carry `createdAt`, `createdBy`, `updatedAt`, and `updatedBy` in native comment syntax.
- **Business logic comments**: functions/handlers containing business logic must include a numbered process list in their docstring/header comment with matching `// N.` (or `# N.`) inline markers.
- **Concise responses**: follow `CLAUDE.md` — keep replies tight with `Result`, `Changed files`, `Next`, `Notes` (omitting empty sections).

## 3. Memory Layers & `memory-bank/` Convention
- **Layer 1 (`MEMORY.md`)**: in-repo checkpoints, project map, and decisions log; update at phase boundaries and before ending a session.
- **Layer 2 (`memory-bank/`)**: **independent gitignored repository (never a Git submodule)** synced with the private remote brain on branch `translation-app-customize`.
  - Never stage or commit `memory-bank/` inside `translation-app-customize`.
  - Activate the `memory-sync` skill (`.agents/skills/memory-sync/SKILL.md`) whenever pulling, checkpointing, or pushing `memory-bank/`.

## 4. Domain Scope (AIM-2)
- This repository supports self-study and experiments for **Harvard AIM 2 (BMIF 203 / BMI 702 — Artificial Intelligence in Medicine II)**: clinical NLP, multimodal biomedical models, generative/agentic medical AI, and rigorous evaluation.
- Primary 13-week roadmap and reading list: `docs/milestones/aim-2-self-study-plan-artificial-intelligence-in-medicine-ii.md`.
