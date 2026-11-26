#!/usr/bin/env bash
# Restore a backup made by backup.sh. Replaces ALL current Simu Desk data on this server.
#
#   sudo bash /opt/simu-desk/deploy/restore.sh simu-desk-backup-20261126-2130.sqlite
#
# Moving to a new server: run install.sh there with the same WEBHOOK_SECRET (copy deploy/.env), then restore.
set -euo pipefail
IN="${1:?usage: restore.sh <backup.sqlite>}"
DEPLOY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
C="${SIMU_DESK_CONTAINER:-simu-desk-app-1}"
compose() { docker compose --project-directory "$DEPLOY" -f "$DEPLOY/docker-compose.yml" "$@"; }

[ -f "$IN" ] || { echo "No such file: $IN" >&2; exit 1; }
[ "$(head -c 15 "$IN")" = "SQLite format 3" ] || { echo "$IN is not a SQLite database." >&2; exit 1; }
docker inspect "$C" >/dev/null 2>&1 || { echo "Simu Desk isn't installed here (container $C). Run install.sh first." >&2; exit 1; }

if [ -z "${YES:-}" ] && [ -t 0 ]; then
  read -r -p "This replaces all current Simu Desk data with $IN. Continue? [y/N] " a
  [ "$a" = y ] || [ "$a" = Y ] || { echo "Cancelled."; exit 1; }
fi

compose stop app >/dev/null 2>&1
docker cp -q "$IN" "$C:/data/.restore.sqlite"
# Put the file in place and give it to the app's user (docker cp leaves it owned by root).
compose run --rm --no-deps --user root app bun -e '
  const fs = require("fs"); const db = process.env.DATABASE_PATH || "/data/simu-desk.sqlite";
  const { uid, gid } = fs.statSync("/data");
  for (const s of ["-wal", "-shm"]) { try { fs.unlinkSync(db + s); } catch {} }
  fs.renameSync("/data/.restore.sqlite", db);
  fs.chownSync(db, uid, gid);' >/dev/null 2>&1
compose start app >/dev/null 2>&1

PORT="$(grep -E "^PORT=" "$DEPLOY/.env" 2>/dev/null | cut -d"'" -f2)"; PORT="${PORT:-3000}"
for _ in $(seq 1 30); do curl -fsS -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1 && { echo "Restored from $IN. Simu Desk is running."; exit 0; }; sleep 2; done
echo "Restored, but Simu Desk didn't come back up. Check: docker logs $C" >&2; exit 1
