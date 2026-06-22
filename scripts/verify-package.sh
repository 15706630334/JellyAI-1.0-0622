#!/usr/bin/env bash
set -euo pipefail

TARGET="${1:-.}"

if [[ ! -e "$TARGET" ]]; then
  echo "Target not found: $TARGET" >&2
  exit 1
fi

if [[ "$TARGET" == *.zip ]]; then
  LIST_CMD=(unzip -Z1 "$TARGET")
else
  LIST_CMD=(find "$TARGET" -print)
fi

FORBIDDEN_PATTERN='(^|/)(node_modules|dist|release|\.git|\.jellyai-home|\.local|\.venv|__pycache__)(/|$)|(^|/)data/knowledge/|(^|/)packages/server/data/|(^|/)services/jelly-gateway/data/|(^|/)\.env$|\.pyc$|\.db($|-)|\.log$|\.pid$|\.tar\.gz$|\.zip$'

if "${LIST_CMD[@]}" | grep -E "$FORBIDDEN_PATTERN" >/tmp/jellyai-package-forbidden.txt; then
  echo "Forbidden files found:" >&2
  cat /tmp/jellyai-package-forbidden.txt >&2
  exit 1
fi

echo "Package check passed: $TARGET"
