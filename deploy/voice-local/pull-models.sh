#!/usr/bin/env bash
# Download the models the self-hosted voice brain uses (run once after `docker compose --profile voice-gpu up -d`).
# Override with the same variables as deploy/.env: STT_MODEL, TTS_MODEL, LLM_MODEL.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a
STT_MODEL="${STT_MODEL:-Systran/faster-whisper-small}"
TTS_MODEL="${TTS_MODEL:-speaches-ai/Kokoro-82M-v1.0-ONNX}"
LLM_MODEL="${LLM_MODEL:-qwen2.5:7b-instruct}"

echo "Waiting for speaches on :8000…"
for _ in $(seq 1 60); do curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1 && break; sleep 2; done
for m in "$STT_MODEL" "$TTS_MODEL"; do
  echo "speaches: downloading $m"
  curl -fsS -X POST "http://127.0.0.1:8000/v1/models/$m" && echo
done
echo "ollama: pulling $LLM_MODEL"
docker compose --profile voice-gpu exec -T ollama ollama pull "$LLM_MODEL"
echo "Done. In the dashboard: Connections → Voice brain → Self-hosted, address ws://127.0.0.1:8765"
