#!/usr/bin/env bash
# Download the Whisper model the speech server uses (run once after `docker compose --profile speech-cpu up -d`).
# Usage: ./speech-local/pull-model.sh [model]   default: STT_MODEL from deploy/.env, else Systran/faster-whisper-small
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a
MODEL="${1:-${STT_MODEL:-Systran/faster-whisper-small}}"
URL="${STT_URL:-http://127.0.0.1:8000}"

echo "Waiting for the speech server on ${URL}…"
for _ in $(seq 1 60); do curl -fsS "${URL}/health" >/dev/null 2>&1 && break; sleep 2; done
echo "Downloading ${MODEL} (a few hundred MB for small; several GB for large)…"
curl -fsS -X POST "${URL}/v1/models/${MODEL}" && echo
echo "Done. In Simu Desk: Admin › Server settings › Speech-to-text on this server → address ${URL}, model ${MODEL} → Test → Save."
