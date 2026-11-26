#!/usr/bin/env bash
# Back up Simu Desk's database (lodges, rooms, bookings, calls, messages, settings) to one file.
# Safe while Simu Desk is running: SQLite's VACUUM INTO writes a consistent copy.
#
#   sudo bash /opt/simu-desk/deploy/backup.sh                 # → ./simu-desk-backup-YYYYMMDD-HHMM.sqlite
#   sudo bash /opt/simu-desk/deploy/backup.sh /root/nightly.sqlite
#
# Cached speech (/data/media) isn't included; Simu Desk regenerates it when needed.
# Nightly at 02:30, keeping one per weekday (a week) (add with: sudo crontab -e):
#   30 2 * * * bash /opt/simu-desk/deploy/backup.sh /var/backups/simu-desk-$(date +\%a).sqlite >/dev/null
set -euo pipefail
OUT="${1:-simu-desk-backup-$(date +%Y%m%d-%H%M).sqlite}"
C="${SIMU_DESK_CONTAINER:-simu-desk-app-1}"
TMP=/data/.backup.sqlite

docker inspect -f '{{.State.Running}}' "$C" 2>/dev/null | grep -q true || { echo "Simu Desk isn't running (container $C)." >&2; exit 1; }
docker exec -e T="$TMP" "$C" bun -e '
  const fs = require("fs"); const { Database } = require("bun:sqlite");
  try { fs.unlinkSync(process.env.T); } catch {}
  new Database(process.env.DATABASE_PATH || "/data/simu-desk.sqlite").run("VACUUM INTO ?", [process.env.T]);'
docker cp -q "$C:$TMP" "$OUT"
docker exec -e T="$TMP" "$C" bun -e 'require("fs").unlinkSync(process.env.T)'
chmod 600 "$OUT"
echo "Backup written: $OUT ($(du -h "$OUT" | cut -f1)). Restore with: sudo bash $(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/restore.sh $OUT"
