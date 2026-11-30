#!/usr/bin/env bash
# Simu Desk one-command installer for any Ubuntu/Debian server (VPS, AWS EC2, Azure VM, DigitalOcean, Hetzner…).
#
#   curl -fsSL https://raw.githubusercontent.com/Isomkevin/simu-desk/main/deploy/install.sh | sudo bash
#   sudo bash deploy/install.sh            # from a clone
#   sudo bash deploy/install.sh --update   # later: pull the latest code/image and restart, keeping settings
#   sudo bash deploy/install.sh --uninstall [--purge]
#
# What it does: installs Docker, gets Simu Desk, asks for your Africa's Talking / Gemini keys (or reads them
# from the environment), works out the server's public IP and an HTTPS address, opens the firewall, starts the
# app behind Caddy (automatic HTTPS), and prints the links to paste into Africa's Talking.
#
# Every setting can be passed as an environment variable instead of answering prompts (the AWS/Azure templates
# and cloud-init do this): AT_USERNAME AT_API_KEY AT_PHONE_NUMBER GEMINI_API_KEY DASHBOARD_PASSWORD
# DEMO_OWNER_PHONE SIP_USERNAME SIP_PASSWORD DOMAIN PUBLIC_IP
# Install options: REPO_URL BRANCH INSTALL_DIR GITHUB_TOKEN (private repo) SIMU_DESK_IMAGE (use a prebuilt image
# instead of building) REGISTRY_USERNAME REGISTRY_PASSWORD (private image) NONINTERACTIVE=1
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/Isomkevin/simu-desk.git}"
BRANCH="${BRANCH:-main}"
INSTALL_DIR="${INSTALL_DIR:-/opt/simu-desk}"
APP_PORT=3000
SIP_PORT_LOCAL=5062
RTP_MIN=40000
RTP_MAX=40100

MODE=install
PURGE=0
for a in "$@"; do
  case "$a" in
    --update) MODE=update ;;
    --uninstall) MODE=uninstall ;;
    --purge) PURGE=1 ;;
    -h|--help) sed -n '2,20p' "$0" 2>/dev/null || true; exit 0 ;;
    *) echo "Unknown option: $a" >&2; exit 2 ;;
  esac
done

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
info() { printf '  \033[32m•\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m! %s\033[0m\n' "$*" >&2; }
die() { printf '\033[31mError: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root: curl -fsSL …/install.sh | sudo bash"
command -v apt-get >/dev/null || die "this installer supports Ubuntu/Debian (apt). On other systems use deploy/docker-compose.yml directly (docs/10-deploy.md)."

# Prompts read from the terminal even when the script itself arrives through a pipe.
TTY=0
if [ -z "${NONINTERACTIVE:-}" ] && [ "$MODE" = install ] && (exec </dev/tty) 2>/dev/null; then TTY=1; fi

# ── Source code ─────────────────────────────────────────────────────────────
SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi
if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/../src/server.ts" ]; then
  SRC="$(cd "$SCRIPT_DIR/.." && pwd)"
else
  SRC="$INSTALL_DIR"
fi
DEPLOY="$SRC/deploy"
ENV_FILE="$DEPLOY/.env"
compose() { docker compose --project-directory "$DEPLOY" -f "$DEPLOY/docker-compose.yml" "$@"; }

if [ "$MODE" = uninstall ]; then
  [ -f "$DEPLOY/docker-compose.yml" ] || die "no installation found in $SRC"
  bold "Stopping Simu Desk"
  if [ "$PURGE" = 1 ]; then compose down --volumes; warn "data volumes deleted"; else compose down; info "data kept (volumes simu-desk_simu-data, simu-desk_caddy-data). Add --purge to delete them."; fi
  exit 0
fi

bold "Simu Desk installer"

# ── Docker ──────────────────────────────────────────────────────────────────
export DEBIAN_FRONTEND=noninteractive
need=()
for c in curl git openssl; do command -v "$c" >/dev/null || need+=("$c"); done
if [ ${#need[@]} -gt 0 ]; then
  info "installing ${need[*]}"
  apt-get update -qq && apt-get install -y -qq "${need[@]}" ca-certificates >/dev/null
fi
if ! command -v docker >/dev/null; then
  info "installing Docker (get.docker.com)"
  curl -fsSL https://get.docker.com | sh >/dev/null
fi
systemctl enable --now docker >/dev/null 2>&1 || true
docker compose version >/dev/null 2>&1 || { apt-get install -y -qq docker-compose-plugin >/dev/null || die "Docker Compose v2 is required"; }

# ── Get / update the code ───────────────────────────────────────────────────
auth_url() { if [ -n "${GITHUB_TOKEN:-}" ]; then printf '%s' "$REPO_URL" | sed "s#https://#https://x-access-token:${GITHUB_TOKEN}@#"; else printf '%s' "$REPO_URL"; fi; }
if [ "$SRC" = "$INSTALL_DIR" ]; then
  if [ -d "$SRC/.git" ]; then
    info "updating code in $SRC"
    git -C "$SRC" fetch -q "$(auth_url)" "$BRANCH" && git -C "$SRC" reset -q --hard FETCH_HEAD
  else
    info "downloading Simu Desk into $SRC"
    git clone -q --depth 1 --branch "$BRANCH" "$(auth_url)" "$SRC" || die "could not clone $REPO_URL (private repo? set GITHUB_TOKEN)"
    git -C "$SRC" remote set-url origin "$REPO_URL" # don't leave the token in .git/config
  fi
fi

# ── Settings (.env) ─────────────────────────────────────────────────────────
touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
getv() { local l; l="$(grep -E "^$1=" "$ENV_FILE" | tail -n1 || true)"; l="${l#*=}"; l="${l#\'}"; l="${l%\'}"; printf '%s' "$l"; }
setv() {
  local k="$1" v="$2"
  case "$v" in *"'"*|*$'\n'*) die "$k cannot contain a single quote or newline" ;; esac
  local tmp; tmp="$(mktemp)"
  grep -vE "^$k=" "$ENV_FILE" > "$tmp" || true
  printf "%s='%s'\n" "$k" "$v" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"; rm -f "$tmp"
}
# value precedence: environment variable > existing .env > prompt > default
ask() {
  local k="$1" label="$2" def="${3:-}" secret="${4:-}" cur val=""
  cur="${!k:-}"; [ -n "$cur" ] || cur="$(getv "$k")"
  if [ "$TTY" = 1 ] && [ "$MODE" = install ]; then
    local shown="$cur"; [ -n "$secret" ] && [ -n "$cur" ] && shown="(keep current)"; [ -z "$shown" ] && shown="$def"
    if [ -n "$secret" ]; then read -r -s -p "  $label [$shown]: " val </dev/tty; echo >/dev/tty; else read -r -p "  $label [$shown]: " val </dev/tty; fi
  fi
  [ -n "$val" ] || val="${cur:-$def}"
  setv "$k" "$val"
}

if [ "$TTY" = 1 ]; then bold "Your keys (press Enter to keep the value in brackets)"; fi
ask AT_USERNAME "Africa's Talking username" "sandbox"
ask AT_API_KEY "Africa's Talking API key" "" secret
ask AT_PHONE_NUMBER "Africa's Talking voice number (e.g. +254711082XXX)" ""
ask GEMINI_API_KEY "Gemini API key (aistudio.google.com/apikey)" "" secret
ask DEMO_OWNER_PHONE "Owner phone for SMS summaries and transfers" ""
ask SIP_USERNAME "AT SIP phone, e.g. agent1.myapp@ke.sip.africastalking.com (Enter to skip)" ""
[ -n "$(getv SIP_USERNAME)" ] && ask SIP_PASSWORD "SIP phone password" "" secret

GEN_PASS=""
ask DASHBOARD_PASSWORD "Dashboard password (Enter to generate one)" "" secret
case "$(getv DASHBOARD_PASSWORD)" in
  change-me|simu-desk|password|admin) warn "the dashboard password is a well-known placeholder; generating a strong one"; setv DASHBOARD_PASSWORD "" ;;
esac
if [ -n "$(getv DASHBOARD_PASSWORD)" ] && [ "$(getv DASHBOARD_PASSWORD | wc -c)" -lt 8 ]; then warn "the dashboard password is shorter than 8 characters; generating a strong one"; setv DASHBOARD_PASSWORD ""; fi
if [ -z "$(getv DASHBOARD_PASSWORD)" ]; then GEN_PASS="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"; setv DASHBOARD_PASSWORD "$GEN_PASS"; fi
[ -n "$(getv WEBHOOK_SECRET)" ] || setv WEBHOOK_SECRET "$(openssl rand -hex 16)"
# Encrypts the voice-brain keys lodges save in the dashboard. Kept in .env so a restored backup still decrypts.
[ -n "$(getv SECRET_KEY)" ] || setv SECRET_KEY "$(openssl rand -hex 32)"
# Operator admin panel (/admin, user "admin"): budgets, guardrails and rates for every lodge.
GEN_ADMIN=""
[ -n "$(getv ADMIN_PASSWORD)" ] || { GEN_ADMIN="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)"; setv ADMIN_PASSWORD "$GEN_ADMIN"; }

# Public IP: given > cloud metadata (AWS, Azure) > public lookup services.
detect_ip() {
  local ip="" t
  t="$(curl -fsS -m 2 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token 2>/dev/null || true)"
  [ -n "$t" ] && ip="$(curl -fsS -m 2 -H "X-aws-ec2-metadata-token: $t" http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || true)"
  [ -n "$ip" ] || ip="$(curl -fsS -m 2 -H Metadata:true 'http://169.254.169.254/metadata/instance/network/interface/0/ipv4/ipAddress/0/publicIpAddress?api-version=2021-02-01&format=text' 2>/dev/null || true)"
  for u in https://api.ipify.org https://checkip.amazonaws.com https://ifconfig.me; do
    [ -n "$ip" ] && break; ip="$(curl -fsS -m 5 "$u" 2>/dev/null | tr -d '[:space:]' || true)"
  done
  printf '%s' "$ip"
}
IP="${PUBLIC_IP:-}"
[ -n "$IP" ] || IP="$(detect_ip)"
[[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "could not work out this server's public IPv4 address; rerun with PUBLIC_IP=x.x.x.x"
info "public IP: $IP"

DEF_DOMAIN="${IP//./-}.sslip.io"
ask DOMAIN "Domain for HTTPS (its DNS A record must point to $IP; Enter to use a free sslip.io name)" "$DEF_DOMAIN"
DOMAIN_V="$(getv DOMAIN)"; DOMAIN_V="${DOMAIN_V#https://}"; DOMAIN_V="${DOMAIN_V%%/*}"; setv DOMAIN "$DOMAIN_V"

setv PORT "$APP_PORT"
setv NODE_ENV production
setv PUBLIC_BASE_URL "https://$DOMAIN_V"
setv SIP_PUBLIC_IP "$IP"
setv SIP_LOCAL_PORT "$SIP_PORT_LOCAL"
setv SIP_RTP_PORT_MIN "$RTP_MIN"
setv SIP_RTP_PORT_MAX "$RTP_MAX"
[ -n "${SIMU_DESK_IMAGE:-}" ] && setv SIMU_DESK_IMAGE "$SIMU_DESK_IMAGE"
info "settings saved to $ENV_FILE (only root can read it)"

# ── Firewall ────────────────────────────────────────────────────────────────
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  info "opening firewall: 22, 80, 443/tcp, 5061/tcp (WhatsApp calls), $SIP_PORT_LOCAL/udp, $RTP_MIN-$RTP_MAX/udp"
  ufw allow 22/tcp >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 5061/tcp >/dev/null
  ufw allow "$SIP_PORT_LOCAL/udp" >/dev/null; ufw allow "$RTP_MIN:$RTP_MAX/udp" >/dev/null
fi

# ── Image ───────────────────────────────────────────────────────────────────
IMAGE="$(getv SIMU_DESK_IMAGE)"
if [ -n "$IMAGE" ]; then
  if [ -n "${REGISTRY_USERNAME:-}" ] && [ -n "${REGISTRY_PASSWORD:-}" ]; then
    printf '%s' "$REGISTRY_PASSWORD" | docker login "${IMAGE%%/*}" -u "$REGISTRY_USERNAME" --password-stdin >/dev/null
  fi
  info "pulling $IMAGE"
  if ! docker pull -q "$IMAGE" >/dev/null 2>&1; then
    docker image inspect "$IMAGE" >/dev/null 2>&1 || die "could not pull $IMAGE (private? set REGISTRY_USERNAME/REGISTRY_PASSWORD, or unset SIMU_DESK_IMAGE to build from source)"
    warn "could not pull $IMAGE; using the copy already on this machine"
  fi
else
  info "building the image from source (first time takes a minute or two)"
  compose build -q app
fi

info "starting Simu Desk and Caddy"
compose pull -q caddy >/dev/null 2>&1 || true
compose up -d --remove-orphans >/tmp/simu-desk-up.log 2>&1 || { cat /tmp/simu-desk-up.log >&2; die "docker compose up failed"; }

# ── Wait and report ─────────────────────────────────────────────────────────
ok=0
for _ in $(seq 1 60); do curl -fsS -m 2 "http://127.0.0.1:$APP_PORT/health" >/dev/null 2>&1 && { ok=1; break; }; sleep 2; done
[ "$ok" = 1 ] || { compose logs --tail 40 app >&2; die "the app did not start; logs above"; }
info "app is running"
https_ok=0
for _ in $(seq 1 45); do curl -fsS -m 4 "https://$DOMAIN_V/health" >/dev/null 2>&1 && { https_ok=1; break; }; sleep 2; done
if [ "$https_ok" = 1 ]; then info "HTTPS is live at https://$DOMAIN_V"; else warn "HTTPS not answering yet. Ports 80/443 must be open to the internet and $DOMAIN_V must point to $IP. Caddy keeps retrying (logs: docker logs simu-desk-caddy-1)."; fi

BASE="https://$DOMAIN_V"; KEY="$(getv WEBHOOK_SECRET)"
CALLBACKS="$DEPLOY/CALLBACKS.txt"
cat > "$CALLBACKS" <<EOF
Simu Desk — $(date -u +%Y-%m-%dT%H:%MZ)

Dashboard: $BASE/dashboard   (user: owner)

Paste into Africa's Talking:
  Voice callback URL  (Voice → Phone numbers → your number): $BASE/voice/africastalking?key=$KEY
  Voice events URL    (same screen, optional):              $BASE/voice-events?key=$KEY
  USSD callback URL   (USSD → Service codes):               $BASE/ussd?key=$KEY

Firewall / security group must allow: 80/tcp, 443/tcp, $SIP_PORT_LOCAL/udp, $RTP_MIN-$RTP_MAX/udp
Update later:  sudo bash $DEPLOY/install.sh --update
Logs:          docker logs -f simu-desk-app-1
EOF
chmod 600 "$CALLBACKS"

echo
bold "Simu Desk is ready"
sed -n '3,9p' "$CALLBACKS"
[ -n "$GEN_PASS" ] && { echo; bold "Dashboard password (generated, also in $ENV_FILE): $GEN_PASS"; }
[ -n "$GEN_ADMIN" ] && { echo; bold "Admin panel: https://$DOMAIN/admin  user admin  password (also in $ENV_FILE): $GEN_ADMIN"; }
echo
info "these links are saved in $CALLBACKS"
missing=""
for k in AT_API_KEY AT_PHONE_NUMBER GEMINI_API_KEY; do [ -n "$(getv "$k")" ] || missing="$missing $k"; done
[ -z "$missing" ] || warn "not set yet:$missing — edit $ENV_FILE, then run: sudo bash $DEPLOY/install.sh --update"
