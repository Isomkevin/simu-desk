# 15 · Operator console: every install in one place

Each Simu Desk install (a Marketplace install, a VPS, AWS, Azure) runs its own copy with its own database.
The **operator console** is a separate small app you run once. Installs report to it, and it sends your
policy back, so you see and steer all of them from one sign-in.

```
install A ─┐   heartbeat every 5 min: version, health, per-lodge totals    ┌─► console (you)
install B ─┼─────────────────────────────────────────────────────────────►─┤   health, spend, policy,
install C ─┘ ◄──────── policy: kill switch, budgets, ceilings, rates ───────┘   kill switch, audit log
```

## What installs send, and what they don't

Sent: install ID and name, version, public URL, uptime, health (phone line registered, Africa's Talking
and Gemini keys present, AI switched on), and per lodge: name, which voice brains it uses, spend this month
and today by cost type, budgets and whether they're used up, calls, bookings, minutes and budget alerts.

Never sent: transcripts, recordings, guest names or phone numbers, owner phone numbers, booking details,
API keys. The aim is that the console holds business totals, not personal data. Mention the reporting in
your terms and privacy policy, and get them checked against Kenya's Data Protection Act before you rely on
them.

If the console is down or unreachable, installs keep their last policy and keep answering calls.

## Set up the console

On a small server (1 vCPU / 1 GB is plenty) with Docker, and a DNS name pointing at it:

```bash
git clone https://github.com/Isomkevin/simu-desk.git && cd simu-desk/deploy/console
cp .env.example .env && nano .env            # CONSOLE_DOMAIN=console.yourdomain.co.ke
docker compose up -d --build
docker compose logs console | grep "setup token"
```

Open `https://CONSOLE_DOMAIN/setup`:

1. Enter the setup token from the log, your email and a password of at least 12 characters.
2. Add the key it shows to an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…)
   and enter the 6-digit code. Every sign-in needs a code from then on.
3. In **Settings**, press **Make an enrol key** and copy the two lines it shows:

```
CONSOLE_URL=https://console.yourdomain.co.ke
CONSOLE_ENROL_KEY=sdenrol_…
```

The key is shown once; making a new one stops the old one working (installs already enrolled carry on).

Running it on the same server as a Simu Desk install also works: run it on another port and add a second
site for `CONSOLE_DOMAIN` to that server's Caddyfile pointing at it.

## Connect installs

Add the two lines to each install's environment: `deploy/.env` on a VPS (then `docker compose up -d`), the
environment section of the Africa's Talking Marketplace listing for every Marketplace install, or the app
settings on AWS/Azure. Optional: `INSTALL_NAME` to choose how it's listed.

On its first report the install uses the enrol key once and receives its own token, stored in its database.
It appears in the console within a minute.

## Using the console

**Installs**: every install with its status (*Healthy*, *Over budget*, *SIP down*, *AI off*,
*Not reporting* after 15 minutes of silence), version, lodges, spend this month, calls, bookings, cost per
booking and last report. The totals at the top cover all installs.

![Operator console: every install, with spend, calls and status](ScreenShots/overview.png)

**An install**: spend by day, health, every lodge's numbers, and its **policy**:

- switch the AI off on this install,
- its monthly budget, longest call allowed and booking steps per call,
- each lodge's monthly and daily allowance.

Empty fields use the global settings. The install picks up changes with its next report (within 5 minutes).
**Open its admin panel** goes to that install's `/admin`, which still asks for that install's admin password.
**Revoke** stops an install reporting or receiving policy; it keeps its last settings and keeps answering
calls. A revoked install can be deleted.

![One install: health, lodge spend, and the policy sent back](ScreenShots/install.png)

*Policy fields left empty keep that install's own settings. Save policy, and the install applies it on its next report.*

**Settings**: the kill switch for every install, default limits, your real rates (sent to every install), and
the enrol key.

**Audit log**: sign-ins (and failed ones), enrolments, policy changes and revocations, with IP addresses.

## How console policy combines with an install's own settings

| Setting | Where it can be set | Which wins |
|---|---|---|
| Kill switch | console (global or per install), install admin panel, `AI_KILL_SWITCH` | Any one of them switches the AI off |
| Server budget, call-length ceiling, booking steps, rates | console, install admin panel, environment | Console, then admin panel, then environment |
| Lodge allowances | console (per lodge), install admin panel | The console, if it sets one (re-applied with every report); otherwise the admin panel |

The install's admin panel shows *Set by your operator console* next to values that came from the console.

## Security

- The console is a separate app with its own database; a compromised install can only send its own
  reports, never read other installs.
- Each install has its own token (stored hashed in the console). Revoke one without touching the rest.
- Sign-in: email, password (argon2id) and an authenticator code; 5 failed attempts from one IP lock it for
  15 minutes; sessions last 12 hours in an HttpOnly, SameSite=Strict, Secure cookie; forms from other sites are
  refused; pages aren't framed or cached.
- Back up the console's data volume (`console-data`) like any database.
