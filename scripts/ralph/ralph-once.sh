#!/usr/bin/env bash
#
# HITL (Human-in-the-Loop) single-iteration Ralph runner for Antigravity CLI (agy).
# Runs ONE fresh-context iteration using the shared prompt.md and your host
# Google subscription login (OS Keyring) with agy's built-in terminal sandbox.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

PROMPT_FILE="${RALPH_PROMPT_FILE:-$SCRIPT_DIR/prompt.md}"
MODE="${RALPH_AGY_MODE:-auto}"
USE_SANDBOX=1
MODEL="${RALPH_MODEL:-}"
EFFORT="${RALPH_EFFORT:-}"
PRINT_TIMEOUT="${RALPH_PRINT_TIMEOUT:-15m}"
HEADLESS_PRINT=0

usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS]

Run a single HITL (human-in-the-loop) Ralph iteration via Antigravity CLI (agy).

Options:
  --prompt <file>         Path to prompt file (default: $PROMPT_FILE)
  --mode <mode>           agy mode: auto | accept-edits | default | plan (default: $MODE)
  --model <slug>          Model slug from 'agy models' (default: agy default)
  --effort <level>        Reasoning effort: low | medium | high | xhigh | max
  --timeout <duration>    Timeout when --print is used (default: $PRINT_TIMEOUT)
  --print                 Run single-shot headless stream instead of interactive TUI
  --no-sandbox            Disable agy's --sandbox terminal containment flag
  -h, --help              Show this help message and exit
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
    --print)
      HEADLESS_PRINT=1
      shift
      ;;
    --no-sandbox)
      USE_SANDBOX=0
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

case "$MODE" in
  auto|accept-edits|default|plan) ;;
  *)
    echo "Error: invalid --mode '$MODE' (expected: auto, accept-edits, default, plan)" >&2
    exit 2
    ;;
esac

if [[ ! -r "$PROMPT_FILE" ]]; then
  echo "Error: prompt file not found or unreadable: $PROMPT_FILE" >&2
  exit 1
fi

command -v agy >/dev/null 2>&1 || {
  echo "Error: 'agy' CLI not found on PATH" >&2
  exit 1
}

CMD=(agy "--mode=${MODE}")
(( USE_SANDBOX )) && CMD+=(--sandbox)
[[ -n "$MODEL" ]] && CMD+=(--model "$MODEL")
[[ -n "$EFFORT" ]] && CMD+=(--effort "$EFFORT")

BEFORE_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)"

echo "=== Ralph HITL Single Iteration via agy (mode: $MODE, sandbox: $USE_SANDBOX) ==="
echo "Prompt: $PROMPT_FILE"
[[ -n "$BEFORE_COMMIT" ]] && echo "Base commit: $BEFORE_COMMIT"

if (( HEADLESS_PRINT )); then
  command -v jq >/dev/null 2>&1 || {
    echo "Error: 'jq' is required for --print streaming mode" >&2
    exit 1
  }
  INPUT_TMP="$(mktemp)"
  trap 'rm -f "$INPUT_TMP"' EXIT INT TERM
  jq -nc --rawfile content "$PROMPT_FILE" '{event:"user",message:{content:$content}}' > "$INPUT_TMP"

  STREAM_FILTER='if .event == "step_update" then (if .step_update.step_type == "agent_response" and (.step_update.text_delta // "") != "" then .step_update.text_delta elif .step_update.step_type == "tool" and .step_update.state == "DONE" then "\n[tool] " + (.step_update.tool_name // "unknown") + "\n" else empty end) else empty end'

  set +e
  "${CMD[@]}" --input-format stream-json --output-format stream-json --print-timeout "$PRINT_TIMEOUT" < "$INPUT_TMP" \
    | grep --line-buffered '^{' \
    | jq --unbuffered -rj "$STREAM_FILTER"
  PIPE_RC=("${PIPESTATUS[@]}")
  set -e
  printf '\n'
  (( PIPE_RC[0] == 0 )) || exit "${PIPE_RC[0]}"
else
  PROMPT_CONTENT="$(cat "$PROMPT_FILE")"
  "${CMD[@]}" -i "$PROMPT_CONTENT"
fi

AFTER_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)"
if [[ -n "$BEFORE_COMMIT" && -n "$AFTER_COMMIT" && "$BEFORE_COMMIT" != "$AFTER_COMMIT" ]]; then
  echo ""
  echo "=== Latest Commit ==="
  git log -1 --stat
fi
