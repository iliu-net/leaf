#!/usr/bin/env bash
#
# test_cli.sh — Integration tests for CLI subcommands (router.php)
#
# Self-contained: clones a throwaway instance, populates it via the sync
# API, then runs all CLI tests against it.  Does not affect the main
# integration test instance or its sync revision.
#
set -euo pipefail

BASE="${BASE_URL:?BASE_URL not set}"
ENV_DIR="${ENV_DIR:-}"

fail() { echo "  FAIL: $*" >&2; exit 1; }
pass() { echo -n "."; }

# ── Resolve paths ──────────────────────────────────────────────────────────

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

if [ -n "$ENV_DIR" ]; then
    INDEX="$ENV_DIR/api/index.php"
else
    INDEX="$ROOT_DIR/api/index.php"
fi

php() { command php "$INDEX" "$@"; }

# ── Clone a throwaway instance ─────────────────────────────────────────────
# --clone needs a source SPA. The integration env symlinks spa/ but it has
# no index.html (build output lives in dist/).  demo/spa/ always has one.

CLONE_DIR=$(mktemp -d /tmp/leaf-cli-test-XXXXXX)
rmdir "$CLONE_DIR"  # clone requires destination to not exist
trap 'rm -rf "$CLONE_DIR"' EXIT

php instance "$ROOT_DIR/demo/spa" --clone "$CLONE_DIR" --name "CLI Test" \
    > /dev/null 2>&1 || fail "instance --clone failed"

# Fix the clone's config.php — the demo uses:
#   LEAF_PHP_DIR = dirname(__DIR__) . '/../src/php/'  (points outside clone)
#   GitStorage backend
# Patch to use LEAF_PHP_DIR inside the clone and FlatFileStorage.
sed -i \
    -e "s|'/../src/php/'|'/src/php/'|" \
    -e "s|^//~ require_once.*FlatFileStorage.*|require_once LEAF_PHP_DIR . 'storage/FlatFileStorage.php';|" \
    -e "s|^require_once.*GitStorage.*|//~ require_once LEAF_PHP_DIR . 'storage/GitStorage.php';|" \
    -e "s|^//~ storage_set.*FlatFileStorage.*|storage_set(fn() => new FlatFileStorage(DATA_ROOT, DELETED_NOTE_TTL_DAYS));|" \
    -e "s|^storage_set.*GitStorage.*|//~ &|" \
    -e "/^define('STAGE_FLUSH_HOURS'/d" \
    "$CLONE_DIR/api/config.php"

ln -s "$ROOT_DIR/src" "$CLONE_DIR/src"

INDEX="$CLONE_DIR/api/index.php"

# ═══════════════════════════════════════════════════════════════════════════════
# ── 1. No subcommand → prints usage, exits 0 ───────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

USAGE=$(php 2>&1) || fail "no subcommand: expected exit 0, got $?"
echo "$USAGE" | grep -q "Available subcommands:" || fail "no subcommand: expected usage output"
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 2. Unknown subcommand → error, exits non-zero ──────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

if php nosuch > /dev/null 2>&1; then
    fail "unknown subcommand: expected non-zero exit"
fi
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 3. instance --data → correct path, creates no directories ──────────────────
# ═══════════════════════════════════════════════════════════════════════════════

DATA_ROOT=$(php instance --data)
[ -n "$DATA_ROOT" ] || fail "instance --data: no output"

# Strip trailing slash (DATA_ROOT is e.g. ".../data/")
DATA_ROOT="${DATA_ROOT%/}"

# Save and remove data dir to test that --data doesn't recreate it.
# Must preserve because subsequent tests (notes, cron) need the data.
if [ -d "$DATA_ROOT" ]; then
    mv "$DATA_ROOT" "${DATA_ROOT}.saved"
    SAVED_DATA=1
else
    SAVED_DATA=0
fi

DATA_OUT=$(php instance --data)
[ "$DATA_OUT" = "$DATA_ROOT" ] || fail "instance --data: expected '$DATA_ROOT', got '$DATA_OUT'"

# The key assertion: --data must NOT create any directories
[ ! -d "$DATA_ROOT" ] || fail "instance --data: created data/ directory — should be read-only"

# Restore for later tests
[ "$SAVED_DATA" -eq 1 ] && mv "${DATA_ROOT}.saved" "$DATA_ROOT"
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 4. spacfg → valid JSON ─────────────────────────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

php spacfg | jq . > /dev/null || fail "spacfg: invalid JSON"
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 5. instance --json → valid JSON with expected keys ─────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

INST_JSON=$(php instance --json)
echo "$INST_JSON" | jq . > /dev/null || fail "instance --json: invalid JSON"

for key in spa_dir spa config leaf_config manifest api symlinks; do
    echo "$INST_JSON" | jq -e ".$key" > /dev/null || fail "instance --json: missing key '$key'"
done
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 6. instance (inspect mode) → human-readable output ─────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

INST_OUT=$(php instance)
echo "$INST_OUT" | grep -q "Leaf SPA Instance" || fail "instance: missing header"
echo "$INST_OUT" | grep -q "SPA directory:" || fail "instance: missing SPA directory"
echo "$INST_OUT" | grep -q "apiBase:" || fail "instance: missing apiBase"
echo "$INST_OUT" | grep -q "DATA_ROOT:" || fail "instance: missing DATA_ROOT"
pass

# ── Setup: populate the clone with a test user and note ────────────────────

# Create a test user in the clone
php adduser add cliuser clipass1234 > /dev/null 2>&1 \
    || fail "setup: adduser failed"

# Start a PHP server on the clone so we can use the sync API.
# Retry on port conflict.
CLONE_PORT=""
CLONE_PID=""
for attempt in $(seq 1 5); do
    CLONE_PORT=$(shuf -i 9100-9999 -n 1)
    command php -S "127.0.0.1:$CLONE_PORT" -t "$CLONE_DIR" 2>/dev/null &
    CLONE_PID=$!
    sleep 1
    if kill -0 "$CLONE_PID" 2>/dev/null; then
        break
    fi
    CLONE_PID=""
done
[ -n "$CLONE_PID" ] || fail "setup: clone server failed to start after 5 attempts"
trap 'kill "$CLONE_PID" 2>/dev/null || true; rm -rf "$CLONE_DIR" || true' EXIT

CLONE_URL="http://127.0.0.1:$CLONE_PORT"

# Login and push a test note
TOKEN=$(curl -s -X POST "$CLONE_URL/api/index.php/auth?action=login" \
    -H 'Content-Type: application/json' \
    -d '{"username":"cliuser","password":"clipass1234"}' | jq -r '.token')
[ -n "$TOKEN" ] && [ "$TOKEN" != "null" ] || fail "setup: login failed"

AUTH=(-H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json')

SYNC_REV=$(curl -s "${AUTH[@]}" -X POST "$CLONE_URL/api/index.php/sync" \
    -d '{"syncedRevision":0,"client_id":99,"changes":[]}' | jq -r '.currentRevision')

curl -s "${AUTH[@]}" -X POST "$CLONE_URL/api/index.php/sync" \
    -d "{\"syncedRevision\":$SYNC_REV,\"client_id\":99,\"changes\":[{\"type\":1,\"key\":\"cli-test-note\",\"obj\":{\"id\":\"cli-test-note\",\"content\":\"cli test content\",\"version\":\"0\"}}]}" \
    > /dev/null || fail "setup: failed to create test note"

# ═══════════════════════════════════════════════════════════════════════════════
# ── 7. adduser list → shows cliuser ────────────────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

ADDUSER_LIST=$(php adduser list)
echo "$ADDUSER_LIST" | grep -q "cliuser" || fail "adduser list: cliuser not found in output"
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 8. adduser check → valid password passes ───────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

php adduser check cliuser clipass1234 > /dev/null || fail "adduser check: valid password should exit 0"
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 9. adduser check → wrong password fails ────────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

if php adduser check cliuser wrongpassword > /dev/null 2>&1; then
    fail "adduser check: wrong password should exit non-zero"
fi
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 10. notes --list → lists known note IDs ────────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

NOTES_LIST=$(php notes --list)
echo "$NOTES_LIST" | grep -q "cli-test-note" || fail "notes --list: 'cli-test-note' not found"
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 11. notes cli-test-note → dumps content ────────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

NOTE_CONTENT=$(php notes cli-test-note)
echo "$NOTE_CONTENT" | grep -q "cli test content" || fail "notes cli-test-note: expected 'cli test content', got '$NOTE_CONTENT'"
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 12. notes nonexistent → exits non-zero ─────────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

if php notes no-such-note > /dev/null 2>&1; then
    fail "notes nonexistent: expected non-zero exit"
fi
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 13. cron → runs cleanly ────────────────────────────────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

php cron || fail "cron: expected exit 0"
pass

# ═══════════════════════════════════════════════════════════════════════════════
# ── 14. rotatejwt → changes JWT_SECRET in config.php ───────────────────────────
# ═══════════════════════════════════════════════════════════════════════════════

CONFIG="$CLONE_DIR/api/config.php"

BEFORE=$(sed -n "s/.*define('JWT_SECRET',[[:space:]]*'\([^']*\)'.*/\1/p" "$CONFIG")
[ -n "$BEFORE" ] || fail "rotatejwt: could not extract JWT_SECRET from config.php"

php rotatejwt > /dev/null || fail "rotatejwt: expected exit 0"

AFTER=$(sed -n "s/.*define('JWT_SECRET',[[:space:]]*'\([^']*\)'.*/\1/p" "$CONFIG")
[ -n "$AFTER" ] || fail "rotatejwt: could not extract JWT_SECRET after rotation"

[ "$BEFORE" != "$AFTER" ] || fail "rotatejwt: JWT_SECRET was not changed"
[ ${#AFTER} -eq 64 ] || fail "rotatejwt: new secret length ${#AFTER}, expected 64"
echo "$AFTER" | grep -qE '^[a-f0-9]{64}$' || fail "rotatejwt: new secret is not 64-char hex"
pass

# ── Teardown ───────────────────────────────────────────────────────────────

kill "$CLONE_PID" 2>/dev/null || true
rm -rf "$CLONE_DIR"

echo ""
