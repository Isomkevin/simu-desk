# 10. Deploy to production (VPS, AWS, Azure)

This puts Simu Desk on a server of your own with a fixed address, HTTPS, and full realtime AI calls over Africa's Talking SIP. Your laptop can be switched off.

| Where | How | Time | Monthly cost (approx.) | Guide |
|---|---|---|---|---|
| **Any Ubuntu server** (DigitalOcean, Hetzner, Linode, Vultr, Contabo, your own) | One command over SSH, or paste a file into *User data* | 5 min | US$4–6 | this page |
| **AWS** | *Launch Stack* button (CloudFormation) or one CLI command | 7 min | ≈ US$19 (t3.small + Elastic IP) | [11-deploy-aws.md](11-deploy-aws.md) |
| **Azure** | *Deploy to Azure* button (ARM template) or one CLI command | 7 min | ≈ US$17 (B1ms + static IP) | [12-deploy-azure.md](12-deploy-azure.md) |
| **Africa's Talking Marketplace** | Customers click *Deploy* on the listing | n/a | AT pricing | [06-marketplace.md](06-marketplace.md) |

All three server routes run the same installer, `deploy/install.sh`, so they behave identically once the server is up.

## What gets installed

```
                 Internet
                    │
     80/443 tcp ────┤──► Caddy (automatic HTTPS certificate, renews itself)
                    │       └─► Simu Desk app on 127.0.0.1:3000  (dashboard, AT callbacks, USSD, M-Pesa)
                    │                 │ SQLite + cached speech in the Docker volume simu-desk_simu-data
5062 udp ───────────┤──► built-in SIP phone ── registers with ke.sip.africastalking.com
40000–40100 udp ────┘──► call audio (RTP) ⇄ Gemini Live
```

- **Docker** with two containers: `simu-desk-app-1` and `simu-desk-caddy-1`. Both restart automatically after a reboot or crash.
- **HTTPS address:** your own domain if you give one, otherwise a free `<ip-with-dashes>.sslip.io` name (e.g. `165-22-10-7.sslip.io`) with a real certificate. Azure gives you `<name>.<region>.cloudapp.azure.com` instead.
- **Settings** live in `/opt/simu-desk/deploy/.env`, readable by root only. The installer writes `PUBLIC_BASE_URL`, `SIP_PUBLIC_IP`, the SIP port and the RTP range for you, and generates `WEBHOOK_SECRET` (and a dashboard password if you don't give one).
- The app listens only on `127.0.0.1`; just Caddy is reachable from outside.

## Before you start

- An Ubuntu 22.04 or 24.04 server with a **public IPv4 address** and at least 1 GB RAM (2 GB recommended). Debian 12 also works.
- Your keys from [guide 2](02-accounts-and-keys.md): AT username, AT API key, AT voice number, Gemini API key, and ideally an AT SIP phone.
- If the server is also your laptop's SIP phone: give the server its **own** SIP phone (e.g. `agent2.…`). Two places logged in as the same SIP phone steal each other's calls.

## Option A: one command on any Ubuntu server

SSH into the server and run:

```bash
curl -fsSL https://raw.githubusercontent.com/Isomkevin/simu-desk/main/deploy/install.sh | sudo bash
```

It asks for your keys (press Enter to skip optional ones), then installs everything. The last lines look like this:

```
Simu Desk is ready
Dashboard: https://165-22-10-7.sslip.io/dashboard   (user: owner)

Paste into Africa's Talking:
  Voice callback URL  (Voice → Phone numbers → your number): https://165-22-10-7.sslip.io/voice/africastalking?key=…
  Voice events URL    (same screen, optional):              https://165-22-10-7.sslip.io/voice-events?key=…
  USSD callback URL   (USSD → Service codes):               https://165-22-10-7.sslip.io/ussd?key=…
```

> **Private repository?** `raw.githubusercontent.com` needs a token for private repos. Use:
> `curl -fsSL -H "Authorization: token <GITHUB_TOKEN>" https://raw.githubusercontent.com/Isomkevin/simu-desk/main/deploy/install.sh | sudo GITHUB_TOKEN=<GITHUB_TOKEN> bash`
> (a fine-grained token with *Contents: read* on this repo). Or clone the repo and run `sudo bash deploy/install.sh`.

### Without answering questions

Every answer can be given up front, which is how the cloud templates use it:

```bash
curl -fsSL https://raw.githubusercontent.com/Isomkevin/simu-desk/main/deploy/install.sh | sudo \
  NONINTERACTIVE=1 AT_USERNAME=lesom_AT AT_API_KEY=atsk_… AT_PHONE_NUMBER=+254711082243 \
  GEMINI_API_KEY=AIza… DASHBOARD_PASSWORD='a long password' DEMO_OWNER_PHONE=0722000111 \
  SIP_USERNAME=agent2.lesom_AT@ke.sip.africastalking.com SIP_PASSWORD=… DOMAIN=desk.mylodge.co.ke bash
```

| Variable | Meaning |
|---|---|
| `DOMAIN` | Your domain. Create its DNS **A record → the server's IP first**. Empty = `<ip>.sslip.io` |
| `PUBLIC_IP` | Override IP detection (normally automatic, including AWS and Azure metadata) |
| `SIMU_DESK_IMAGE` | Use a prebuilt image, e.g. `ghcr.io/isomkevin/simu-desk:latest`, instead of building on the server |
| `REGISTRY_USERNAME`, `REGISTRY_PASSWORD` | Login for a private image |
| `GITHUB_TOKEN` | Read token for a private repository |
| `REPO_URL`, `BRANCH`, `INSTALL_DIR` | Where to get the code and where to put it (default `/opt/simu-desk`) |

## Option B: paste into "User data" when creating the server

Most providers (DigitalOcean, Hetzner, Linode/Akamai, Vultr, Oracle Cloud, Scaleway) have a **User data** or **Cloud-init** box on the *create server* page.

1. Choose **Ubuntu 24.04**.
2. Open [`deploy/cloud-init.yaml`](../deploy/cloud-init.yaml), fill in the values between the single quotes, and paste the whole file into the box.
3. Create the server. About 5 minutes later open `https://<ip-with-dashes>.sslip.io/dashboard`.

The callback links are in the dashboard under **Settings → Links for your phone provider**, and on the server in `/opt/simu-desk/deploy/CALLBACKS.txt`. The install log is `/var/log/simu-desk-install.log`.

## Firewall

The installer opens these ports in `ufw` when it's active. **If your provider has its own firewall** (DigitalOcean Cloud Firewalls, Hetzner Firewalls, AWS security groups, Azure NSGs), open them there too. The AWS and Azure templates do this for you.

| Port | Protocol | Why |
|---|---|---|
| 80 | TCP | Certificate issuance and redirect to HTTPS |
| 443 | TCP | Dashboard and Africa's Talking callbacks |
| 5062 | UDP | SIP signalling for the built-in SIP phone |
| 40000–40100 | UDP | Call audio (RTP); about 50 simultaneous calls |
| 22 | TCP | SSH (only from your own IP if you can) |

## After it's running

1. **Paste the links into Africa's Talking** ([guide 3, step 3.4](03-run-and-connect.md)): the Voice link on your number, and the USSD link on your service code.
2. Open the dashboard → **Go-live checklist**. Everything essential should be ticked. **Settings → Realtime AI voice** should say the SIP phone is registered.
3. Call your AT number. The AI should answer within a ring or two.
4. Optional: `docker exec simu-desk-app-1 bun run doctor` runs the same checks as [guide 4](04-verify.md) from the server.

## Day-to-day

| Task | Command (on the server) |
|---|---|
| See the links again | `sudo cat /opt/simu-desk/deploy/CALLBACKS.txt` |
| Live logs | `docker logs -f simu-desk-app-1` |
| Change a setting | `sudo nano /opt/simu-desk/deploy/.env`, then `sudo bash /opt/simu-desk/deploy/install.sh --update` |
| **Update to the latest version** | `sudo bash /opt/simu-desk/deploy/install.sh --update` (keeps your settings and data) |
| Restart | `cd /opt/simu-desk/deploy && sudo docker compose restart` |
| Stop / remove (keeps data) | `sudo bash /opt/simu-desk/deploy/install.sh --uninstall` |
| Back up / restore | `sudo bash /opt/simu-desk/deploy/backup.sh`, `… restore.sh <file>` (below) |
| Remove including all data | `sudo bash /opt/simu-desk/deploy/install.sh --uninstall --purge` |

### Back up and restore

All lodge data (lodges, rooms, bookings, calls, messages, settings) is in one SQLite database.

```bash
sudo bash /opt/simu-desk/deploy/backup.sh                       # writes ./simu-desk-backup-YYYYMMDD-HHMM.sqlite
sudo bash /opt/simu-desk/deploy/restore.sh simu-desk-backup-20261126-2130.sqlite   # replaces current data
```

The backup is safe to take while calls are coming in. Cached speech isn't included; Simu Desk regenerates it. For nightly backups that keep a week, run `sudo crontab -e` and add:

```
30 2 * * * bash /opt/simu-desk/deploy/backup.sh /var/backups/simu-desk-$(date +\%a).sqlite >/dev/null
```

**Moving to a new server:** copy `/opt/simu-desk/deploy/.env` and a backup across, run the installer on the new server, then `restore.sh`. Keeping the same `WEBHOOK_SECRET` (it's in `.env`) means only the domain in the Africa's Talking links changes, or nothing at all if you use your own domain.

## Using your own domain

1. At your DNS provider, add an **A record**, e.g. `desk.mylodge.co.ke → 165.22.10.7`. Wait until `nslookup desk.mylodge.co.ke` returns that IP.
2. On the server: `sudo DOMAIN=desk.mylodge.co.ke bash /opt/simu-desk/deploy/install.sh --update`.
3. Paste the new links into Africa's Talking (the domain changed, so the links did too).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Installer says *HTTPS not answering yet* | Ports 80 and 443 aren't open in the provider's firewall, or your domain's A record doesn't point at the server yet. Caddy keeps retrying; check `docker logs simu-desk-caddy-1`. |
| `could not work out this server's public IPv4 address` | The server has no public IPv4 (IPv6-only plan, or behind NAT). Add an IPv4 address, or rerun with `PUBLIC_IP=x.x.x.x`. |
| SIP phone not registered | Wrong SIP username/password, or another machine is registered as the same SIP phone. `docker logs simu-desk-app-1 \| grep SIP` |
| Call connects but **no audio** | UDP 40000–40100 isn't open in the provider's firewall. |
| The dashboard says the receptionist can't answer | `GEMINI_API_KEY` missing or wrong. Edit `.env`, then `--update`. |
| `docker compose up failed` | The installer prints the reason. Most often port 80/443 is taken by another web server (`sudo ss -ltnp '( sport = :80 or sport = :443 )'`). |

More symptoms are in [8. Troubleshooting](08-troubleshooting.md).

## Security notes

- Use a long `DASHBOARD_PASSWORD`. The dashboard is on the public internet.
- Keep `WEBHOOK_SECRET` set. Africa's Talking callbacks without the right `?key=` are rejected.
- `.env` and `CALLBACKS.txt` are readable by root only. Don't commit them.
- Limit SSH to your own IP where possible. AWS needs no SSH at all (Session Manager).
- Updates: rerun `install.sh --update` from time to time. Ubuntu's unattended upgrades keep the OS patched.

Next: [11. AWS →](11-deploy-aws.md) · [12. Azure →](12-deploy-azure.md)
