# Simu Desk

**An AI phone-booking desk for small lodges and guesthouses.** Guests have a **full, natural conversation** with it. It runs on Gemini Live over Africa's Talking SIP, so callers can interrupt it mid-sentence and there are no turn delays. A guest calls the lodge's number and speaks their language: Swahili and English in Kenya; English, French and (being tested) Kinyarwanda in Rwanda. Simu Desk checks live availability and books the room. The guest presses 1 to confirm, and an M-Pesa deposit prompt arrives on their phone during the call. The owner gets an SMS for every booking and call, and runs the lodge from any phone using USSD.

Built on **Africa's Talking Voice, SMS and USSD**, **M-Pesa (Daraja STK Push)** and **Google Gemini**. **SautiKit** is supported as an optional, swappable voice provider.

### Realtime mode (default when a SIP phone is configured)

```
Guest ──PSTN──► AT number ──callback──► /voice/africastalking  →  <Dial phoneNumbers="agent1.app@ke.sip.africastalking.com"/>
                                                                        │ SIP INVITE
                                        Simu Desk built-in SIP phone ◄──┘ (registered with your AT SIP credentials)
                                                │ RTP G.711 8 kHz  ⇄  Gemini Live native audio (16k in / 24k out)
                                                │ same booking tools · keypad DTMF · barge-in · transcripts
                                                └─ agent says goodbye → BYE → owner gets the call summary by SMS
```

No FreeSWITCH or Asterisk is needed. The SIP client (`src/voice/sip/`) is part of the app: digest REGISTER, INVITE/ACK/BYE/CANCEL, SDP, RTP with PCMU/PCMA, RFC 4733 DTMF, and NAT traversal (rport, STUN, keep-alives, symmetric RTP). If the SIP phone isn't registered, calls automatically use the turn-based flow below.

### Turn-based fallback

```
Guest ──call──► AT number ──callback──► /voice/africastalking
                                         │  greeting + <Record>
                                         ▼
                       Gemini listens to the turn + calls booking tools
              (check_availability · hold_booking · change · cancel · transfer)
                                         │  Gemini TTS → <Play>
                                         ▼
                 hold placed → <GetDigits> "press 1 to confirm"
                                         │
          ┌──────────────────────────────┼───────────────────────────────┐
     M-Pesa STK push               SMS to guest                  SMS to owner
     (deposit, live)            (ref + directions)        (new booking, call summary)

Owner ──USSD──► /ussd: tonight's rooms · arrivals · close/reopen rooms · AI desk on/off · recent calls
Owner ──web───► /dashboard: Today, bookings, calendar, calls + transcripts, messages, receptionist, knowledge, rooms & rates, test chat
Booking.com / Airbnb ◄──iCal──► /dashboard/integrations: imported nights come off sale; phone bookings close online
```

> 📘 **Step-by-step guides are in [`docs/`](docs/README.md)**: install, keys, connecting Africa's Talking, verifying, first calls, publishing on the Marketplace, the demo-day runbook, troubleshooting and the full reference.

## Quick start

```bash
bun install
cp .env.example .env        # fill in PUBLIC_BASE_URL, AT_*, GEMINI_API_KEY at minimum
bun run dev                 # http://localhost:3000/dashboard  (user: owner, password: DASHBOARD_PASSWORD)
bun test                    # unit + integration tests
bun run e2e                 # full end-to-end run against the real server process
```

On first boot an empty database is seeded with a demo lodge, **Kijani Lakeview Cottages** in Naivasha, with three room types and ten FAQs. It is mapped to `AT_PHONE_NUMBER` with `DEMO_OWNER_PHONE` as the owner. Edit it under **Settings**, **Rooms & rates** and **What it knows**.

Expose the app over HTTPS so Africa's Talking can reach it. One command starts the tunnel **and** the server, sets `PUBLIC_BASE_URL` for you, checks the address works from the internet, and prints the callback URLs to paste (on Windows you can double-click `tunnel.cmd`):

```bash
bun run tunnel                                  # cloudflared quick tunnel (new address each run)
NGROK_DOMAIN=your-name.ngrok-free.app bun run tunnel --ngrok   # same address every run
TUNNEL_TOKEN=… PUBLIC_BASE_URL=https://desk.example.com bun run tunnel   # your own Cloudflare named tunnel
```

## See it work without any keys: the live showcase

```bash
bun run showcase            # or double-click showcase.cmd
bun run showcase --tunnel   # same, plus a public https:// address (or double-click showcase-public.cmd)
```

Runs the real Simu Desk server on a fresh demo database, with stand-ins playing Africa's Talking, the guests' phones and Gemini. Six scenes play out in the terminal while the dashboard updates live: a booking by phone with an M-Pesa deposit, a realtime SIP call, a forwarded missed call, a hang-up and ring-back, the owner's USSD menu, and every SMS sent.

With `--tunnel` (cloudflared, or `--ngrok`) the demo also gets a public address, so judges can open the dashboard on their own phones. On your laptop, localhost needs no password. Anyone using the public link signs in as `owner` with `DASHBOARD_PASSWORD`, and the showcase-only debug routes are never served over the tunnel. If no tunnel tool is installed, the showcase says so and carries on locally.

## The owner dashboard

Built for a lodge owner on a phone as much as on a laptop: a sidebar on desktop, a bottom tab bar on mobile, and side sheets that become bottom sheets on small screens. Pages refresh in place when a call, booking or payment comes in.

| Page | What it's for |
|---|---|
| **Today** | What needs the owner (unconfirmed holds, failed deposits, double bookings, sync errors, missed guests, follow-ups), tonight's rooms as a key board, guests arriving and leaving, latest calls, ring-backs |
| **Bookings** | Search and filter every stay; booking detail with stay, payment, the call it came from and every SMS; add a walk-in booking, change dates or room (re-priced), text the guest, cancel |
| **Calendar** | Two weeks of free rooms per room type; pick a night for arrivals, departures and who's in; close or reopen rooms; book a night |
| **Calls** | Every call with its outcome (booked, needs you, answered, hung up early, ring-back) and language; the conversation as a chat with the AI's actions in plain words. **Receptionist calls** lists the calls you asked the AI to make, with Change, Call now and Cancel |
| **Messages** | Every SMS to guests and to the owner, with delivery status |
| **Receptionist** | On/off, numbers, the exact greetings callers hear, what it does and when it hands over, voice mode, missed-call forwarding codes |
| **Languages** | Which languages the receptionist answers in, which one greets first, the keypad language menu, the lodge's own greetings, names and pronunciation, and the country (currency and how deposits are collected) |
| **What it knows** | Lodge facts and FAQ answers, a completeness check, and the exact briefing the AI reads before each call |
| **Try it out** | Chat with the same AI as a guest would, with ready-made scenarios in English and Swahili |
| **Usage** | This month's allowance in plain words, where the money went, what happens when it runs out, and numbers to block. Raising the allowance is on the operator admin panel (`/admin`), not here |
| **Rooms & rates** | Room types, rates, capacity, how many of each, the deposit rule |
| **Connections** | Booking.com / Airbnb calendar sync per room type, and the status of Africa's Talking, Gemini, M-Pesa, realtime voice and SautiKit |
| **Settings** / **Go-live checklist** | Lodge details, provider links, more lodges; a step-by-step checklist from first setup to live calls |

**Dashboard phone.** The green phone button (bottom right) is a full softphone on Africa's Talking WebRTC. Tap any guest's number anywhere in the dashboard, or use the keypad, and the guest's phone rings from the **lodge's own number**. It also takes calls, with mute and hang up. It needs the dashboard on HTTPS (a tunnel or a deployed server) and microphone permission in the browser. The AT API key and voice number are all it uses; no extra setup.

No frontend framework: server-rendered HTML from Hono with one small progressive-enhancement script (sheets, confirmations, toasts, filters, live refresh). Headings use Bricolage Grotesque (SIL OFL), self-hosted in `src/web/assets`.

### Install as an app (PWA)

The owner dashboard installs on a phone or computer and opens full screen like an app.

- **Android, or Chrome or Edge on a computer:** open **Settings → Install the app** and tap **Install Simu Desk**, or use the install icon in the address bar.
- **iPhone or iPad:** open the dashboard in Safari, tap Share, then **Add to Home Screen**.

Installing needs HTTPS, or `localhost` on your own machine, so use the public address from `bun run tunnel` or your deployment. You still sign in with the owner password. The service worker (`src/web/assets/sw.js`) caches only the app shell and the offline page. Bookings, calls, guest details and the API are never cached. With no connection, the app shows **You're offline** (`/offline`).

The icons in `src/web/assets/icons` come from the logo. Regenerate them after a logo change with `bun scripts/make-icons.ts`, which uses the Chrome or Edge already installed on your machine.

## Public website (`site/`)

The LESOM Dynamics marketing site is a static site in `site/`: landing page, pricing, FAQ, contact, `/terms` and `/privacy`. It has no server and no secrets, so it is deployed on its own to Vercel and does not run inside the Simu Desk app. Installed instances only serve the dashboard, and `/` there redirects to the dashboard.

```bash
cd site
vercel login
vercel --prod
```

Prices and plan names in `site/index.html` must match `marketplace/LISTING.md`. `bun test tests/site.test.ts` checks this, the contact details, the security headers and that the site links to nothing in the app.

The `/terms` and `/privacy` pages are drafts for review by a lawyer. Remove the **Draft for legal review** notice from both pages once they are approved.

When you connect a custom domain, update the canonical links in `site/*.html`, `site/robots.txt`, `site/sitemap.xml` and the Website, Privacy policy and Terms URLs in `marketplace/LISTING.md`.

## Check everything before a live call

```bash
bun run e2e        # whole system, no credentials needed: boots the real server and drives it like AT, a guest,
                   # the owner and Gemini would (turn-based call, realtime SIP call, M-Pesa, SMS, USSD, dashboard)
bun run doctor     # YOUR setup, with real credentials: Gemini (agent, voice, Live), AT account + balance,
                   # public URL, SIP registration, UDP/STUN media path, M-Pesa
bun run doctor --call +2547XXXXXXXX   # AT rings that phone from your AT number. Answer it and talk to Simu Desk.
```

Gemini models: the defaults are `gemini-2.5-flash` (agent), `gemini-3.8-flash-tts` (voice) and `gemini-3.8-live` (realtime). Each has fallbacks (`GEMINI_*_FALLBACKS`), so a retired or unavailable model is skipped automatically. The doctor reports which model actually answered.

## Connect Africa's Talking

The dashboard's **Settings → Links for your phone provider** shows every URL with your webhook secret already included, each with a Copy button.

1. **Voice**: Voice → Phone numbers → your number → **Callback URL** = `https://<host>/voice/africastalking`
2. **USSD**: create a service code → callback = `https://<host>/ussd`. Dial it from the owner phone.
3. **SMS**: uses `AT_USERNAME` + `AT_API_KEY`. Without a key, messages are logged on the dashboard's **Messages** page as *Logged only*.
4. **M-Pesa**: `MPESA_MODE=demo` simulates the deposit (shown as *demo paid*). Use `MPESA_MODE=daraja` with sandbox or production Daraja credentials for a real STK push.

## Missed calls: Simu Desk picks up

Guests keep calling the owner's usual number. If the owner doesn't answer, is busy or has their phone off, the phone network forwards the call to the Simu Desk number. The AI answers as the owner's assistant: *"Wanjiku can't pick up right now, I'm the lodge's assistant"*. It can book a room or take a message for the owner.

1. **Receptionist → Missed calls**: switch on *Catch the calls you miss on your own phone* and choose how long it rings (20 s by default).
2. On the owner's phone, dial the codes shown there once. These are standard GSM codes, e.g. `**61*+2547…*11*20#` for no answer, `**67*…#` for busy and `**62*…#` for switched off. `##002#` turns forwarding off. The owner can also get the codes from the USSD menu (option 7) or with **Text these codes to my phone**.

**Automatic ring-backs.** If a guest hangs up before speaking, the call drops, or it never reaches the AI, Simu Desk calls them back from the lodge number about 45 s later (`CALLBACK_DELAY_SECONDS`). It opens with *"this is Kijani Lakeview Cottages returning your call"*. If they don't answer, they get a "sorry we missed your call" SMS. There's at most one ring-back per guest every 2 hours, none if the guest has already called back and spoken, and never to the owner's own number. Ring-backs go through the realtime SIP agent when it's registered.

Two safeguards against loops: when forwarding is on, *transfer to owner* and *AI desk off* send the owner an SMS asking them to call back instead of dialling the owner's phone, which would bounce straight back to Simu Desk.

## Integrations: sync with Booking.com, Airbnb and other booking tools

Most lodges also sell rooms online. Simu Desk keeps its availability in step with those channels using calendar links (iCal/.ics), which Booking.com, Airbnb, Expedia/Vrbo, Google Calendar and most booking tools support. Set it up under **Connections** in the dashboard. Each room type has two links:

- **Import:** paste each listing's calendar export link (Booking.com: *Rates & availability → Sync calendars*; Airbnb: *Calendar → Availability → Connect to another website*). Simu Desk downloads it every `CALENDAR_SYNC_MINUTES` (10 by default) and takes those nights off sale, so the AI never offers a room that was sold online. Each imported booking takes one room of that type for each night it covers.
- **Export:** paste the room type's private Simu Desk link into the same screen. It lists the nights that type is sold out (phone bookings, owner closures and other channels), so rooms booked by phone close online too.

If a download fails, the last good copy stays in force and the error shows on the Connections page and on Today. When a night ends up sold twice anyway (for example, a guest booked online and by phone before the next sync), the page lists it under **Double bookings to sort out**. **New export links** replaces the private links if one leaks.

Owner's own system instead of a calendar link? `src/booking.ts` is the only place availability is decided, so a connector for a specific system can feed the same `calendar_blocks` table.

## Turn on realtime voice (AT SIP)

1. In the AT dashboard, open **Voice → SIP phones** and copy one SIP phone's username, password and SIP domain.
2. Put them in `.env` as `SIP_USERNAME`, `SIP_PASSWORD` and `SIP_DOMAIN`.
3. Start the app and look for `SIP: ✅ registered …` in the log, or check **Settings → Realtime AI voice** in the dashboard, or `/health`.
4. Call your AT number. The guest talks to Gemini Live in real time.

Running on a laptop: Windows will ask whether Bun may use the network. **Allow** it on private and public networks, otherwise incoming SIP/RTP UDP is blocked. On a server, `deploy/install.sh` sets `SIP_PUBLIC_IP`, a fixed SIP port (5062) and RTP range (40000–40100) and opens them; see [docs/10-deploy.md](docs/10-deploy.md).

Troubleshooting: if registration fails, first register the same SIP phone in Zoiper to confirm the credentials and domain. If the call connects but there's no audio, your network is blocking UDP media; try another network or run the app on a VPS.

## How a turn-based call works

| Step | What happens |
|---|---|
| Call arrives | The lodge is found by the number dialled (one number per lodge; multi-lodge ready). If the AI desk is off, the call is dialled through to the owner. |
| Greeting | Bilingual greeting, then `<Record>` (ends after 2 s of silence or `#`). |
| Each turn | The recording goes straight to Gemini, which hears it and answers or calls a booking tool in one step. Meanwhile the caller hears a short filler ("Mmh, sawa") and AT follows a `<Redirect>` to collect the answer, so there is no dead air. |
| Speech | Gemini TTS renders each lodge language to an 8 kHz WAV and serves it with `<Play>`; languages can be routed to your own speech servers (docs/16-languages.md). `VOICE_TTS=say` falls back to AT `<Say>` (English). |
| Booking | `hold_booking` reserves inventory for 20 minutes. Then `<GetDigits>`: **1** confirms (STK push + SMS), **2** releases the hold. Saying "yes" also works. |
| Transfer | Complaints, groups, discounts or emergencies are passed to the owner with `<Dial>`. |
| Hang-up | AT posts `isActive=0`. Duration and cost are saved, Gemini writes a one-line summary, and the owner gets it by SMS. If the guest never spoke, a ring-back is scheduled. |

## Voice brains: Gemini, OpenAI, ElevenLabs, Vapi or self-hosted

The AI that talks on realtime calls is swappable per lodge under **Connections → Voice brain**: Google Gemini
Live (default), OpenAI Realtime, ElevenLabs Agents (agent created in the owner's account in one click), a
self-hosted brain on your own GPU (`deploy/voice-local`, `docker compose --profile voice-gpu`), or Vapi, which
takes the whole call over SIP and books through Simu Desk's tools. Brains are tried in order, so a backup
answers if the first can't. **Talk to it** tries any brain from the browser, and **Compare brains**
(`bun run brain-test`) scores them on the same English and Swahili booking calls. Other platforms (Retell,
Bland, your own agent) can use the booking tools through `/api/tools/<lodge>` (OpenAPI). See
[docs/13-voice-brains.md](docs/13-voice-brains.md).

## Let the receptionist call

Next to every **Call back** button the owner can have the AI make the call instead: pick the purpose
(finish a booking, answer a question, confirm details), add a note, choose when. It calls from the lodge's
number within calling hours, knows the guest's last call and booking, retries once, then texts the guest.

## Cost guardrails

Every AI minute, AI reply, spoken clip, SMS and phone charge is metered per lodge and per call. The operator
gets an **admin panel** (`/admin`, `ADMIN_PASSWORD`) with every lodge's spend, guardrails, rates and a kill
switch; lodge owners get a plain-language **Usage** page. Each lodge has a monthly and daily budget (SMS alerts at 50/80/100 %), what happens when it
runs out (basic voice flow, take a message, ring the owner, or alert only), the longest call (the AI wraps up
politely before the cap), calls per number per day, simultaneous AI calls and a blocklist. The operator has a
server-wide budget, call-length ceiling and a kill switch. See [docs/14-cost-controls.md](docs/14-cost-controls.md).

## Operator console (all your installs)

Every Marketplace or self-hosted install can report to one **operator console** (`console/`, its own
server, its own sign-in with an authenticator code). It shows each install's health, version, lodges,
spend, calls, bookings and cost per booking, and sends policy back: kill switch, budgets, call-length
ceiling and rates. Installs send totals only, never transcripts or phone numbers, and keep answering calls
if the console is down. See [docs/15-operator-console.md](docs/15-operator-console.md).

## Languages (Kenya, Rwanda and beyond)

Each lodge chooses its country and languages on the **Languages** page. The receptionist answers in the
caller's language, follows switches and mixing mid-call, offers a keypad language menu when it can't tell,
reads booking details back in the guest's language, and texts confirmations in it. Booking logic is the same
in every language. Each language has a **computed status** (Fully supported / Supported with limitations /
Experimental / Unsupported) built from provider documentation, phone-audio measurements (`bun run lang-eval`)
and native-speaker reviews collected through shareable review links. Kinyarwanda can be routed through a
self-hosted Omnilingual ASR server and through Cloud Translation when that measures better. See
[docs/16-languages.md](docs/16-languages.md).

## Voice providers (no lock-in)

- **Africa's Talking** (default): everything above.
- **SautiKit** (optional): `SAUTIKIT_ENABLED=true`, then point the number's `voice_callback_url` at `/voice/sautikit`. SautiKit accepts AT-style voice XML, so the same flow runs unchanged (`SAUTIKIT_MODE=turn`). `SAUTIKIT_MODE=stream` answers with SautiKit's Stream action instead and bridges live audio to **Gemini Live** at `/realtime/sautikit` for full-duplex, interruptible conversation. Check the action JSON with SautiKit's `validate_voice_actions` MCP tool before relying on it.
- **Realtime over AT SIP**: built in (see above). You can also use an external FreeSWITCH or Asterisk bridge instead: stream audio to `wss://<host>/realtime/sip?property=<slug>&rate=16000` and set `VOICE_SIP_AGENT`.

The realtime bridge (`src/voice/realtime.ts`) accepts Twilio-style JSON media streams (µ-law 8 kHz or PCM) and raw binary PCM. It uses the same booking tools, transcripts and owner summaries as the turn-based flow.

## Deploy to production

A server of your own with a fixed address, automatic HTTPS and realtime SIP calls. Every route runs the same installer and ends by printing the links to paste into Africa's Talking.

| Where | One click / one command | Guide |
|---|---|---|
| Any Ubuntu server (DigitalOcean, Hetzner, Linode, Vultr, …) | `curl -fsSL https://raw.githubusercontent.com/Isomkevin/simu-desk/main/deploy/install.sh \| sudo bash` | [docs/10-deploy.md](docs/10-deploy.md) |
| AWS | **Launch Stack** (CloudFormation: EC2 + Elastic IP + security group + Session Manager) | [docs/11-deploy-aws.md](docs/11-deploy-aws.md) |
| Azure | [![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2FIsomkevin%2Fsimu-desk%2Fmain%2Fdeploy%2Fazure%2Fazuredeploy.json) | [docs/12-deploy-azure.md](docs/12-deploy-azure.md) |
| Africa's Talking Marketplace | The container image (`Dockerfile`, port 3000, `GET /health`, volume `/data`) | [docs/06-marketplace.md](docs/06-marketplace.md) |

Updates keep your settings and data: `sudo bash /opt/simu-desk/deploy/install.sh --update`. Backups: `deploy/backup.sh` and `deploy/restore.sh`.

Plain Docker works too:

```bash
docker build -t simu-desk .
docker run -p 3000:3000 -v simu-data:/data --env-file .env simu-desk
```

SQLite and cached speech live in `/data`, so mount a persistent volume there. CI publishes the image to `ghcr.io/isomkevin/simu-desk` (amd64 + arm64) on every push to `main`, and to the AT registry when its secrets are set. Marketplace listing copy, environment variables, pricing plans and the logo are in [`marketplace/`](marketplace/LISTING.md).

## Project layout

```
src/
  server.ts            Bun server + WebSocket upgrade for realtime audio
  app.ts               HTTP routes (voice, USSD, M-Pesa, media, dashboard API)
  config.ts            all settings from env
  db.ts / repo.ts      SQLite schema + data access
  booking.ts           availability, holds, confirm/change/cancel, owner closures
  flows.ts             confirmation → STK push → SMS; payment results; owner summaries
  ai/                  Gemini client, receptionist prompt, tools, agent loop, TTS
  voice/               AT XML builder, provider normalisation, turn-based call flow, SautiKit adapter
  voice/live.ts        realtime call session (tools, barge-in, transcripts, failover between brains) behind an audio-sink interface
  voice/engines/       one adapter per voice brain: Gemini Live, OpenAI Realtime (also self-hosted), ElevenLabs Agents
  voice/brains.ts      which brains a lodge uses, in what order, with encrypted keys; health checks; ElevenLabs setup
  voice/handoff/       Vapi (SIP hand-off + webhooks) and the Tool API for other platforms
  voice/braintest.ts   simulated-caller comparison behind `bun run brain-test`
  governance.ts        cost metering, budgets and alerts, call admission, in-call limits
  web/pages/admin.ts   operator admin panel (/admin); web/pages/spend.ts is the owners' Usage page
  consolelink.ts       reports totals to the operator console and applies its policy
console/               the operator console (separate app: bun console/server.ts; deploy/console for HTTPS)
  voice/sip/           built-in SIP phone: SIP messages, digest auth, SDP, RTP/G.711/DTMF/STUN, user agent
  voice/realtime.ts    WebSocket media streams (SautiKit Stream, FreeSWITCH) → live.ts
  channels/            SMS (AT), owner USSD menu
  integrations/        calendar sync (iCal import/export) with Booking.com, Airbnb, Google Calendar
  payments/mpesa.ts    Daraja STK Push + callback parsing (demo mode built in)
  web/                 owner dashboard: ui.ts (design system + app shell), pages/ (one file per page),
                       data.ts (read-only queries), parts.ts (bookings, calls, room key board)
site/                  public marketing site for Vercel (landing, pricing, contact, terms, privacy)
tests/                 booking engine, calendar sync, AT turn-based call, USSD, WebSocket realtime, SIP realtime (fake AT SIP + fake Gemini Live),
                       every voice brain against a protocol-faithful fake, Vapi SIP hand-off, self-hosted sidecar, comparison harness
deploy/voice-local/    self-hosted voice brain (Python; speaches + Ollama/vLLM)
marketplace/           listing copy, logo
```

## Demo script (≈ 3 minutes)

1. **Call the lodge number** in Swahili: *"Habari, mna chumba Ijumaa hii hadi Jumapili kwa watu wawili?"* The agent quotes live availability and prices.
2. Pick the Lake View Cottage and give a name. The agent reads back the booking and asks you to *"press 1 to confirm."*
3. **Press 1.** An M-Pesa prompt pops up on the caller's phone during the call, then SMS confirmations reach the guest and the owner. The dashboard updates live.
4. Hang up. The **call summary SMS** reaches the owner, and the transcript appears on the dashboard.
5. On the owner phone, **dial the USSD code → 3 Close rooms → Tonight → Lake View → 2**.
6. A second caller asks for the Lake View tonight and is offered the Garden Cottage or other dates.

Backup if the phone network misbehaves: **Try it out** in the dashboard (same agent, same tools, real bookings).
