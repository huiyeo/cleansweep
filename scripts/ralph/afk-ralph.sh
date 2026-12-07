#!/usr/bin/env bash
#
# AFK (Away-from-Keyboard) lightweight outer loop for Antigravity CLI (agy).
# Runs up to <iterations> fresh-context agy sessions via JSONL stream-json,
# preserves host Google Keyring auth, relies on agy's built-in OS terminal
# sandbox (--mode=auto --sandbox) by default, and exits on <promise>COMPLETE</promise>.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

PROMPT_FILE="${RALPH_PROMPT_FILE:-$SCRIPT_DIR/prompt.md}"
MODE="${RALPH_AGY_MODE:-auto}"
USE_SANDBOX=1
SKIP_PERMISSIONS=1
USE_WORKTREE=0
MODEL="${RALPH_MODEL:-}"
EFFORT="${RALPH_EFFORT:-}"
PRINT_TIMEOUT="${RALPH_PRINT_TIMEOUT:-15m}"
MAX_ITERATIONS=""

CURRENT_TMP=""
INPUT_TMP=""
cleanup() {
  if [[ -n "$CURRENT_TMP" && -f "$CURRENT_TMP" ]]; then
    rm -f "$CURRENT_TMP"
  fi
  if [[ -n "$INPUT_TMP" && -f "$INPUT_TMP" ]]; then
    rm -f "$INPUT_TMP"
  fi
}
trap cleanup EXIT INT TERM

usage() {
  cat <<EOF
Usage: $(basename "$0") <iterations> [OPTIONS]

Run a lightweight AFK Ralph outer loop via Antigravity CLI (agy).

Arguments:
  <iterations>                    Required positive integer cap (e.g. 5-10 small, 20-50 large)

Options:
  --prompt <file>                 Path to prompt file (default: $PROMPT_FILE)
  --mode <mode>                   agy mode: auto | accept-edits (default: $MODE)
  --model <slug>                  Model slug from 'agy models' (default: agy default)
  --effort <level>                Reasoning effort: low | medium | high | xhigh | max
  --timeout <duration>            Per-iteration --print-timeout (default: $PRINT_TIMEOUT)
  --worktree                      Run the batch on a temporary branch in an isolated git worktree
  --no-sandbox                    Disable agy's --sandbox terminal containment flag
  --dangerously-skip-permissions  Auto-approve all tool calls (default in this repo's AFK loop)
  --no-skip-permissions           Use --mode/--sandbox instead of --dangerously-skip-permissions
  -h, --help                      Show this help message and exit
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prompt)
      [[ $# -ge 2 ]] || { echo "Error: --prompt requires a file path" >&2; exit 2; }
      PROMPT_FILE="$2"
      shift 2
      ;;
    --mode)
      [[ $# -ge 2 ]] || { echo "Error: --mode requires a value" >&2; exit 2; }
      MODE="$2"
      shift 2
      ;;
    --model)
      [[ $# -ge 2 ]] || { echo "Error: --model requires a slug" >&2; exit 2; }
      MODEL="$2"
      shift 2
      ;;
    --effort)
      [[ $# -ge 2 ]] || { echo "Error: --effort requires a level" >&2; exit 2; }
      EFFORT="$2"
      shift 2
      ;;
    --timeout)
      [[ $# -ge 2 ]] || { echo "Error: --timeout requires a duration" >&2; exit 2; }
      PRINT_TIMEOUT="$2"
      shift 2
      ;;
    --worktree)
      USE_WORKTREE=1
      shift
      ;;
    --no-sandbox)
      USE_SANDBOX=0
      shift
      ;;
    --dangerously-skip-permissions)
      SKIP_PERMISSIONS=1
      shift
      ;;
    --no-skip-permissions)
      SKIP_PERMISSIONS=0
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [[ -z "$MAX_ITERATIONS" ]]; then
        MAX_ITERATIONS="$1"
      else
        echo "Unexpected positional argument: $1" >&2
        usage >&2
        exit 2
      fi
      shift
      ;;
  esac
done

if [[ -z "$MAX_ITERATIONS" ]] || ! [[ "$MAX_ITERATIONS" =~ ^[1-9][0-9]*$ ]]; then
  echo "Error: <iterations> must be a positive integer." >&2
  usage >&2
  exit 2
fi

case "$MODE" in
  auto|accept-edits) ;;
  *)
    echo "Error: invalid --mode '$MODE' for AFK (expected: auto, accept-edits)" >&2
    exit 2
    ;;
esac

if [[ ! -r "$PROMPT_FILE" ]]; then
  echo "Error: prompt file not found or unreadable: $PROMPT_FILE" >&2
  exit 1
fi

PROMPT_FILE="$(cd "$(dirname "$PROMPT_FILE")" && pwd)/$(basename "$PROMPT_FILE")"

command -v agy >/dev/null 2>&1 || {
  echo "Error: 'agy' CLI not found on PATH" >&2
  exit 1
}

command -v jq >/dev/null 2>&1 || {
  echo "Error: 'jq' is required for JSONL prompt encoding and stream parsing." >&2
  exit 1
}

WORKTREE_DIR=""
WORKTREE_BRANCH=""
ORIG_BRANCH=""
if (( USE_WORKTREE )); then
  REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
  [[ -n "$REPO_ROOT" ]] || { echo "Error: --worktree requires a git repository." >&2; exit 1; }
  ORIG_BRANCH="$(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "HEAD")"
  WORKTREE_BRANCH="ralph/$(date +%Y%m%d-%H%M%S)"
  WORKTREE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ralph-wt.XXXXXX")"
  git -C "$REPO_ROOT" worktree add -b "$WORKTREE_BRANCH" "$WORKTREE_DIR" HEAD >/dev/null
  cd "$WORKTREE_DIR"
  echo "=== Created isolated worktree: $WORKTREE_DIR (branch: $WORKTREE_BRANCH) ==="
fi

CMD=(
  agy
  --input-format stream-json
  --output-format stream-json
  --print-timeout "$PRINT_TIMEOUT"
)

if (( SKIP_PERMISSIONS )); then
  echo "Warning: running agy with --dangerously-skip-permissions." >&2
  CMD+=(--dangerously-skip-permissions)
else
  CMD+=("--mode=${MODE}")
  (( USE_SANDBOX )) && CMD+=(--sandbox)
fi

[[ -n "$MODEL" ]] && CMD+=(--model "$MODEL")
[[ -n "$EFFORT" ]] && CMD+=(--effort "$EFFORT")

STREAM_FILTER='if .event == "step_update" then (if .step_update.step_type == "agent_response" and (.step_update.text_delta // "") != "" then .step_update.text_delta elif .step_update.step_type == "tool" and .step_update.state == "DONE" then "\n[tool] " + (.step_update.tool_name // "unknown") + "\n" else empty end) else empty end'

START_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)"

if (( SKIP_PERMISSIONS )); then
  echo "=== Ralph AFK Loop Start via agy (max iterations: $MAX_ITERATIONS, dangerously-skip-permissions: 1) ==="
else
  echo "=== Ralph AFK Loop Start via agy (max iterations: $MAX_ITERATIONS, mode: $MODE, sandbox: $USE_SANDBOX) ==="
fi
[[ -n "$START_COMMIT" ]] && echo "Base commit for /code-review: $START_COMMIT"

for ((i = 1; i <= MAX_ITERATIONS; i++)); do
  echo ""
  echo "=== Ralph AFK Iteration $i/$MAX_ITERATIONS ==="

  INPUT_TMP="$(mktemp)"
  CURRENT_TMP="$(mktemp)"

  jq -nc --rawfile content "$PROMPT_FILE" '{event:"user",message:{content:$content}}' > "$INPUT_TMP"

  # Redirect from $INPUT_TMP so `agy` stays at PIPESTATUS[0] and its exit code is never masked.
  set +e
  "${CMD[@]}" < "$INPUT_TMP" \
    | grep --line-buffered '^{' \
    | tee "$CURRENT_TMP" \
    | jq --unbuffered -rj "$STREAM_FILTER"
  PIPE_RC=("${PIPESTATUS[@]}")
  set -e

  printf '\n'

  rm -f "$INPUT_TMP"
  INPUT_TMP=""

  AGY_RC="${PIPE_RC[0]}"
  if [[ "$AGY_RC" -ne 0 ]]; then
    echo "Error: iteration $i failed (agy exit code $AGY_RC). Stopping loop." >&2
    rm -f "$CURRENT_TMP"
    CURRENT_TMP=""
    exit "$AGY_RC"
  fi

  RESULT_STATUS="$(jq -rs '[.[] | select(.event == "result")] | last | .result.status // empty' "$CURRENT_TMP" 2>/dev/null || true)"
  RESULT_TEXT="$(jq -rs '[.[] | select(.event == "result")] | last | .result.response // empty' "$CURRENT_TMP" 2>/dev/null || true)"
  RESULT_ERROR="$(jq -rs '[.[] | select(.event == "result")] | last | .result.error // empty' "$CURRENT_TMP" 2>/dev/null || true)"
  TOTAL_TOKENS="$(jq -rs '[.[] | select(.event == "result")] | last | .result.usage.total_tokens // empty' "$CURRENT_TMP" 2>/dev/null || true)"

  rm -f "$CURRENT_TMP"
  CURRENT_TMP=""

  [[ -n "$TOTAL_TOKENS" ]] && echo "[iteration $i] total tokens: $TOTAL_TOKENS"

  if [[ -n "$RESULT_STATUS" && "$RESULT_STATUS" != "SUCCESS" ]]; then
    echo "Error: iteration $i ended with status '$RESULT_STATUS': ${RESULT_ERROR:-no error detail}" >&2
    exit 1
  fi

  if [[ "$RESULT_TEXT" == *"<promise>COMPLETE</promise>"* ]]; then
    echo ""
    echo "=== Ralph complete after $i iteration(s) ==="
    if (( USE_WORKTREE )); then
      echo "Worktree path:   $WORKTREE_DIR"
      echo "Worktree branch: $WORKTREE_BRANCH (merge into $ORIG_BRANCH when reviewed)"
    fi
    if [[ -n "$START_COMMIT" ]]; then
      COMMIT_COUNT="$(git rev-list --count "${START_COMMIT}..HEAD" 2>/dev/null || echo 0)"
      echo "Commits created since $START_COMMIT: $COMMIT_COUNT"
      if (( USE_WORKTREE )); then
        echo "Next: cd $WORKTREE_DIR, delete scripts/ralph/progress.txt, then run /code-review $START_COMMIT (branch: $WORKTREE_BRANCH) -> /pr -> /retro"
      else
        echo "Next: delete scripts/ralph/progress.txt, then run /code-review $START_COMMIT -> /pr -> /retro"
      fi
    else
      echo "Next: delete scripts/ralph/progress.txt, then run /code-review -> /pr -> /retro"
    fi
    exit 0
  fi
done

echo ""
echo "=== Reached max iterations ($MAX_ITERATIONS) without <promise>COMPLETE</promise> ==="
if (( USE_WORKTREE )); then
  echo "Worktree preserved at: $WORKTREE_DIR (branch: $WORKTREE_BRANCH)"
  echo "Review inside worktree: cd $WORKTREE_DIR"
fi
if [[ -n "$START_COMMIT" ]]; then
  COMMIT_COUNT="$(git rev-list --count "${START_COMMIT}..HEAD" 2>/dev/null || echo 0)"
  echo "Commits created since $START_COMMIT: $COMMIT_COUNT (base: $START_COMMIT)"
fi
echo "Review progress.txt and git log before starting another batch."
exit 0
