# Model routing — flexible GLM / Mistral / DeepSeek split (API-key models)

Scope: **Vibe CLI / API-key sessions** (Claude Code & Cursor → `.claude/rules/pstack-models.md`; Antigravity → `.agents/rules/model-routing.md`).

User-defined role split. Flexible: pick per task, escalate when stuck.
Mirrors the size rule in `.claude/rules/pstack-models.md` (plan execution runs
cheaper than planning; only project-level/hard work goes to the orchestrator).

## Roles

| Role | Model | Reasoning effort | Use for |
|---|---|---|---|
| **Orchestrator / project-level** | `zai/glm-5.4` | max | Full-workflow orchestration, multi-phase plans, very hard tasks, cross-module/project-wide decisions, final review. 1M ctx + vision when needed. |
| **Planner / hard module / testing** | `mistral-large-4-0` | high | Planning hard tasks, work on a specific module, test design & verification, deep single-area debugging. |
| **Worker / everything else** | `deepseek-v4-1-flash-1017` | medium (fallback: low) | Routine execution: edits, renames, docs, boilerplate, triage, fan-out scouting. |
| **Cheap fan-out** | `zai-glm-5-3-flash` | low | Parallel workers (one task per branch/worktree), summarization, classification. |

## Flow

1. **Orchestrate** the whole workflow with `glm-5.4` (it plans, splits, and
   decides what is "very hard").
2. **Plan hard/module/test tasks** with `mistral-large-4-0`; it can also act
   as the reviewer seat against GLM's output.
3. **Execute routine tasks** with `deepseek-v4-1-flash-1017` (or glm-5.3-flash
   when fanning out in parallel).
4. **Escalate**: worker stuck twice → Mistral; module-level complexity or
   test/verification gaps → Mistral; cross-module or project-wide impact →
   back to GLM-5.4.

## Session settings (project convention)

- **Context window**: clamp all models to **250k–300k** tokens (enforced in the
  provider/session config, not by the harness).
- **Reasoning effort** = the `reasoning_effort` argument per session/subagent
  (the pstack "budget" is a shorthand that shifts effort one step):
  - `zai/glm-5.4` → `max` (orchestrator)
  - `mistral-large-4-0` → `high` (planner/tester)
  - `deepseek-v4-1-flash-1017` → `medium` (workers; note: this model exposes
    off/low/high/max in some configs — if `medium` is rejected, use `low`)
  - `zai-glm-5-3-flash` → `low` (fan-out)
- **Memory**: all agents checkpoint into `MEMORY.md` at project root.

## Notes on GLM-5.4 (Z.ai, released 2026-11-23)

- ~750B MoE "Loop Transformer", 1M-token context, official image input.
- Vendor-reported: DeepSWE v1.1 = 66.9, Terminal-Bench 3.0 = 28.3; 7th/19 on
  KingBench 4. API: $1.40/M in, $0.26 cached, $4.40/M out (OpenRouter
  `z-ai/glm-5.4` cheapest ≈ $1.20/$4.00).
