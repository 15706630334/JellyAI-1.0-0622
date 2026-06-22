#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PARENT_DIR="$(dirname "$ROOT_DIR")"
STAMP="$(date +%Y%m%d-%H%M%S)"
PACKAGE_NAME="JellyAI-product-v1.0-source-${STAMP}.zip"
PACKAGE_PATH="${PARENT_DIR}/${PACKAGE_NAME}"

cd "$PARENT_DIR"

zip -qr "$PACKAGE_PATH" "$(basename "$ROOT_DIR")" \
  -x "*/node_modules/*" \
  -x "*/dist/*" \
  -x "*/release/*" \
  -x "*/.git/*" \
  -x "*/.local/*" \
  -x "*/.venv/*" \
  -x "*/.DS_Store" \
  -x "*/.env" \
  -x "*/__pycache__/*" \
  -x "*.pyc" \
  -x "*.db" \
  -x "*.db-*" \
  -x "*.log" \
  -x "*.pid" \
  -x "*.zip" \
  -x "*.tar.gz" \
  -x "*/.jellyai-home/*" \
  -x "$(basename "$ROOT_DIR")/data/*" \
  -x "*/packages/server/data/*" \
  -x "*/services/jelly-gateway/data/*" \
  -x "*/services/jelly-gateway/node_modules/*" \
  -x "*/services/jelly-gateway/dist/*"

bash "$ROOT_DIR/scripts/verify-package.sh" "$PACKAGE_PATH"

echo "$PACKAGE_PATH"
