---
name: memory-sync
description: >-
  Use this skill when pulling, checkpointing, or pushing the independent remote
  memory-bank repository and verifying its SHA-256 index integrity in translation-app-customize.
---

# Memory Sync Runbook (`memory-bank/`)

`memory-bank/` is an **independent gitignored repository** (never a Git submodule), synced to its own remote repo on branch `translation-app-customize`.

## 1. Pre-Flight Safety Check

1. Confirm `memory-bank/` is ignored by the root `translation-app-customize` repository:
   ```powershell
   git check-ignore -v memory-bank
   git ls-files memory-bank
   ```
   `git ls-files memory-bank` must return nothing, and `.gitmodules` must not exist.
2. Never stage or commit `memory-bank/` inside `translation-app-customize`.

## 2. Pull Before Starting Work

Run via Git Bash / WSL (set `MEMORY_BRAIN_REPO` if `origin` is not already configured in `memory-bank/.git`):
```bash
MEMORY_BRAIN_BRANCH=translation-app-customize bash scripts/memory-pull.sh
```
- The script fetches `origin/translation-app-customize` and checks the SHA-256 of `origin/translation-app-customize:INDEX.md` against `index_sha256` in `.vibe/harness/memory-security.toml` **before** merging.
- If a mismatch occurs, inspect `git -C memory-bank diff HEAD..origin/translation-app-customize` before overriding with `MEMORY_ALLOW_MISMATCH=1`.

## 3. Update Memory & Checkpoints

1. Update in-repo state in `MEMORY.md` (Current state, Checkpoints, Decisions log).
2. Add dated note in `memory-bank/memories/YYYY-MM-DD-<topic>.md` and register it in `memory-bank/INDEX.md` (and `memory-bank/sketches/translation-app-customize.md` if project structure changed).
3. Keep `memory-bank/INDEX.md` with consistent LF line endings so SHA-256 hashes match across Windows and Linux/macOS.
4. **Checkpoint at every milestone (not only at session end)**: after finishing each part/task/phase, immediately (a) append a checkpoint line to `MEMORY.md`, (b) write/register the dated memory note, (c) push via `scripts/memory-push.sh` and commit the refreshed `.vibe/harness/memory-security.toml` + `MEMORY.md`. This makes every finished unit resumable if the session is interrupted.

## 4. Push & Update Integrity Key

```bash
MEMORY_BRAIN_BRANCH=translation-app-customize bash scripts/memory-push.sh
```
- Commits and pushes `memory-bank/` to `origin translation-app-customize`.
- Recomputes SHA-256 of `memory-bank/INDEX.md` and updates `index_sha256` in `.vibe/harness/memory-security.toml`.
- Verify `(Get-FileHash 'memory-bank\INDEX.md' -Algorithm SHA256).Hash.ToLower()` matches `index_sha256` in `.vibe/harness/memory-security.toml`, then commit the updated `.vibe/harness/memory-security.toml` and `MEMORY.md` in `translation-app-customize`.
