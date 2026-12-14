---
description: pstack per-role model choices for THIS PROJECT (overrides skill defaults)
alwaysApply: true
---

# pstack model configuration — translation-app-customize project override
# Scope: Claude Code / Cursor sessions using pstack.
# Vibe CLI uses .vibe/harness/model-routing.md; Antigravity uses .agents/rules/model-routing.md.
# One line per role. Delete a line to fall back to the upstream skill default.
# `inherit-parent` / `auto`: role runs on the parent chat model.
# Adjust slugs to the models actually detected in your session (Claude Code:
# model takes opus|sonnet|haiku|fable + effort).
# defaults: 3
# budget: medium (high)   ← project default: effort shifted ONE step down from `large`

## Plan-execution routing (project rule)
# When a task EXECUTES a plan that was already created by an agent/orchestrator
# (multi-phase-plan, session-pickup, babysit, shipping, follow-up fix rounds):
#   - task size / logic level UNDER L  → Sonnet:  claude-sonnet-5-5 at medium effort
#   - task size / logic level L and up (L, XL) → Opus: claude-opus-5-5,
#     high-fast at medium budget, xhigh-fast for XL
# Exploration/design tasks with NO pre-existing plan keep the role defaults below.

# Code roles — medium budget shifts the large-default (xhigh-fast) one step down to high-fast.
# Plan-execution tasks under L are overridden to Sonnet per the routing rule above.
feature, refactoring: claude-opus-5-5-high-fast
bug-fix: claude-opus-5-5-high-fast
perf-issue: claude-opus-5-5-high-fast
hillclimb: claude-opus-5-5-high-fast
judgment and prose: claude-opus-5-5-high-fast

# Workers: default high-fast → medium-fast at medium budget.
swarm workers: claude-opus-5-5-medium-fast

# Review/design panels — one seat each; list length sets fan-out count.
arena runners: claude-fable-5-2-medium, claude-opus-5-5-medium-fast, gemini-4-neon-high
interrogate reviewers: claude-fable-5-2-medium, claude-opus-5-5-medium-fast, gemini-4-neon-high
arena cross-judge pool: claude-opus-5-5-medium-fast, gemini-4-neon-high
