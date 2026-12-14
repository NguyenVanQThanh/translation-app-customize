#!/usr/bin/env bash
# createdAt: 2026-12-08
# createdBy: thanhnvq
# updatedAt: 2026-12-11
# updatedBy: antigravity
#
# memory-pull.sh — pull the independent remote brain repo into memory-bank/
# and verify the SHA-256 index key from .vibe/harness/memory-security.toml
# BEFORE merging (never uses a Git submodule).
set -euo pipefail
cd "$(dirname "$0")/.."

SECURITY_FILE=".vibe/harness/memory-security.toml"

compute_sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"
  elif command -v python >/dev/null 2>&1; then
    python -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"
  else
    echo "ERROR: no sha256 tool found (sha256sum/shasum/python)" >&2
    exit 1
  fi
}

compute_sha256_stdin() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 | awk '{print $1}'
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import hashlib,sys; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())'
  elif command -v python >/dev/null 2>&1; then
    python -c 'import hashlib,sys; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())'
  else
    echo "ERROR: no sha256 tool found (sha256sum/shasum/python)" >&2
    exit 1
  fi
}

read_toml_str() {
  local key="$1"
  grep -E "^${key}[[:space:]]*=" "$SECURITY_FILE" | head -n1 | sed -E 's/^[^=]*=[[:space:]]*"([^"]*)".*/\1/'
}

# 1. Resolve branch and remote URL
DEFAULT_BRANCH="$(read_toml_str "branch" || true)"
BRANCH="${MEMORY_BRAIN_BRANCH:-${DEFAULT_BRANCH:-translation-app-customize}}"
REPO_URL="${MEMORY_BRAIN_REPO:-}"

# 2. Initialize or attach origin on memory-bank/
if [ ! -d memory-bank/.git ]; then
  if [ -z "$REPO_URL" ]; then
    echo "ERROR: memory-bank/.git not found and MEMORY_BRAIN_REPO is unset." >&2
    exit 1
  fi
  rm -rf memory-bank
  git clone --branch "$BRANCH" "$REPO_URL" memory-bank
else
  if ! git -C memory-bank remote get-url origin >/dev/null 2>&1; then
    if [ -z "$REPO_URL" ]; then
      echo "ERROR: memory-bank has no origin remote; set MEMORY_BRAIN_REPO." >&2
      exit 1
    fi
    git -C memory-bank remote add origin "$REPO_URL"
  fi
fi

# 3. Fetch remote branch without merging yet
git -C memory-bank fetch origin "$BRANCH"

# 4. Verify SHA-256 of remote INDEX.md BEFORE merging
VERIFY_ON_PULL="$(grep -E '^verify_on_pull[[:space:]]*=' "$SECURITY_FILE" | head -n1 | awk -F'=' '{print $2}' | tr -d '[:space:]' | cut -d'#' -f1 || echo 'true')"
EXPECTED="$(read_toml_str "index_sha256" || true)"
REMOTE_SHA="$(git -C memory-bank show "origin/${BRANCH}:INDEX.md" | compute_sha256_stdin)"

if [ "$VERIFY_ON_PULL" = "true" ] && [ -n "$EXPECTED" ] && [ "$EXPECTED" != "$REMOTE_SHA" ]; then
  if [ "${MEMORY_ALLOW_MISMATCH:-0}" != "1" ]; then
    echo "ERROR: remote INDEX.md sha256 mismatch BEFORE merge!" >&2
    echo "  expected: $EXPECTED" >&2
    echo "  remote:   $REMOTE_SHA" >&2
    echo "Inspect origin/$BRANCH or re-run with MEMORY_ALLOW_MISMATCH=1 to override." >&2
    exit 1
  fi
  echo "WARNING: INDEX.md sha256 mismatch overridden (MEMORY_ALLOW_MISMATCH=1)" >&2
fi

# 5. Fast-forward merge after verification succeeds
git -C memory-bank checkout "$BRANCH" 2>/dev/null || git -C memory-bank checkout -b "$BRANCH" "origin/$BRANCH"
git -C memory-bank merge --ff-only "origin/$BRANCH"

ACTUAL="$(compute_sha256_file memory-bank/INDEX.md)"
echo "memory-bank pulled OK on branch '$BRANCH' (index sha256: $ACTUAL)"
