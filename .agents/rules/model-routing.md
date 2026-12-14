---
description: Antigravity model routing and subagent tiering for translation-app-customize (Orchestrator, Neon, Carbon, Hydrogen)
trigger: always_on
---

# Antigravity Model Routing — translation-app-customize

Scope: **Antigravity** sessions and subagents. (Vibe CLI uses `.vibe/harness/model-routing.md`; Claude Code / Cursor uses `.claude/rules/pstack-models.md`.)

## Role-to-Model Tiers

| Role | Model Tier | Antigravity Mapping | Use For |
|---|---|---|---|
| **Orchestrator / Planner** | **Gemini 4 Neon (High)** / Orchestrator | Plan Mode + Final Review (`Model: "inherit"`) | Multi-phase planning, architecture decisions, cross-module coordination, complex translation/NLP pipeline design, final sign-off. |
| **Deep Engineering / Verifier** | **Gemini 4 Carbon** | Hard single-module work & adversarial review (`Model: "pro"`) | Complex PyTorch/ML pipelines, clinical NLP/multimodal experiments, deep debugging, benchmark & test verification. |
| **Standard Execution** | **Gemini 4 Neon (Medium / Standard)** | Execution phase (`Model: "inherit"`) | Implementing approved plans, structured scripts/notebooks, clean refactors, documentation updates. |
| **Fast Worker / Scout / Fan-out** | **Gemini 4 Hydrogen** | Lightweight subagents & batch runs (`Model: "flash"` / `"flash_lite"`) | Codebase scouting (`research` subagent), paper/lecture summaries, routine edits/renames, parallel batch work (`run_workflow`). |

## Execution & Escalation Rules

1. **Plan before large changes**: use Plan Mode (Orchestrator) to lock architecture and verification criteria before delegating implementation.
2. **Execute at the right tier**:
   - Approved plan tasks without deep algorithmic ambiguity → **Neon** (execution phase).
   - Hard single-module code, model training/eval bugs, or adversarial review → **Carbon** (`pro`).
   - High-volume scouting, summarizing docs/papers, or repetitive edits → **Hydrogen** (`flash` / `flash_lite`).
3. **Escalate on friction**:
   - Hydrogen worker stuck twice or producing fragile output → escalate to **Neon** or **Carbon**.
   - Single-module complexity or ambiguous evaluation metrics → **Carbon**.
   - Cross-module impact, plan assumptions broken, or two failed verification attempts → hand back to **Orchestrator (Plan Mode)**.

## Context & Handoff Hygiene

- Keep active session context clean (target ≤ 250k–300k tokens): offload wide file searches to `research` subagents and independent fan-outs to `run_workflow`.
- Checkpoint progress and key decisions into `MEMORY.md` before handoffs or session completion.
- Use isolated workspaces (`Workspace: "branch"` or `"share"`) when parallel subagents modify files concurrently.
