#!/usr/bin/env bash
# createdAt: 2026-12-08
# createdBy: thanhnvq
# updatedAt: 2026-12-11
# updatedBy: antigravity
#
# memory-push.sh — commit memory-bank/ and push to the independent remote brain repo,
# then update the SHA-256 index key in .vibe/harness/memory-security.toml.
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

read_toml_str() {
  local key="$1"
  grep -E "^${key}[[:space:]]*=" "$SECURITY_FILE" | head -n1 | sed -E 's/^[^=]*=[[:space:]]*"([^"]*)".*/\1/'
}

# 1. Resolve branch and remote URL
DEFAULT_BRANCH="$(read_toml_str "branch" || true)"
BRANCH="${MEMORY_BRAIN_BRANCH:-${DEFAULT_BRANCH:-translation-app-customize}}"
REPO_URL="${MEMORY_BRAIN_REPO:-}"

if [ ! -d memory-bank/.git ]; then
  echo "ERROR: memory-bank/.git not found." >&2
  exit 1
fi

if ! git -C memory-bank remote get-url origin >/dev/null 2>&1; then
  if [ -z "$REPO_URL" ]; then
    echo "ERROR: memory-bank has no origin remote; set MEMORY_BRAIN_REPO." >&2
    exit 1
  fi
  git -C memory-bank remote add origin "$REPO_URL"
fi

# 2. Ensure target branch, commit changes, and push
CURRENT_BRANCH="$(git -C memory-bank symbolic-ref --short HEAD 2>/dev/null || true)"
if [ "$CURRENT_BRANCH" != "$BRANCH" ]; then
  git -C memory-bank checkout -B "$BRANCH"
fi

git -C memory-bank add -A
if ! git -C memory-bank diff --cached --quiet; then
  git -C memory-bank commit -m "memory sync $BRANCH $(date -u +%Y-%m-%dT%H:%M:%SZ)"
else
  echo "memory-bank: nothing to commit"
fi

git -C memory-bank push -u origin "$BRANCH"

# 3. Recompute SHA-256 and update memory-security.toml portably
NEW_HASH="$(compute_sha256_file memory-bank/INDEX.md)"
UPDATE_ON_PUSH="$(grep -E '^update_on_push[[:space:]]*=' "$SECURITY_FILE" | head -n1 | awk -F'=' '{print $2}' | tr -d '[:space:]' | cut -d'#' -f1 || echo 'true')"
if [ "$UPDATE_ON_PUSH" = "true" ]; then
  TMP_FILE="${SECURITY_FILE}.tmp.$$"
  awk -v h="$NEW_HASH" '{
    if ($0 ~ /^index_sha256[[:space:]]*=/) {
      print "index_sha256 = \"" h "\""
    } else {
      print $0
    }
  }' "$SECURITY_FILE" > "$TMP_FILE"
  mv "$TMP_FILE" "$SECURITY_FILE"
fi

echo "memory-bank pushed OK on branch '$BRANCH' (new index sha256: $NEW_HASH)"
