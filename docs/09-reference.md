# 9. Reference

## Commands

| Command | What it does |
|---|---|
| `bun install` | Install dependencies |
| `bun run dev` | Start the server and restart it when code changes |
| `bun run start` | Start the server (production) |
| `bun test` | Unit and integration tests |
| `bun run e2e` | Full-system end-to-end run, no credentials needed |
| `bun run brain-test` | Ring every voice brain with the same simulated booking calls and compare them ([guide 13](13-voice-brains.md)) |
| `bun run lang-eval` | Score a language on synthetic calls and tasks ([guide 16](16-languages.md)) |
| `bun run stt-eval <manifest>` | Speech-to-text accuracy on your own recorded calls (default Swahili): WER, CER, booking details, speed per provider ([guide 16](16-languages.md#speech-to-text-on-recorded-calls)) |
| `bun run doctor` | Check your real setup (Gemini, AT, public URL, SIP, STUN, M-Pesa) |
| `bun run doctor --call +2547…` | Also have AT ring that phone from your AT number |
| `bun run showcase` | Live demo on a fresh database, with stand-ins for AT, the guest's phone and Gemini |
| `bun run showcase --tunnel` | The same demo, plus a public HTTPS address |
| `bun run tunnel` | Public HTTPS address for this laptop (cloudflared, ngrok, or a named Cloudflare tunnel) |
| `bun run seed` | Create the demo lodge (only if it doesn't exist yet) |
| `bun run typecheck` | TypeScript check |
| `docker build -t simu-desk .` | Build the Marketplace image |
| `sudo bash deploy/install.sh` | Install on a Linux server with HTTPS ([guide 10](10-deploy.md)); `--update`, `--uninstall` |

## Settings (`.env`)

**Core**

| Variable | Default | Description |
|---|---|---|
| `PUBLIC_BASE_URL` | auto-detected | Public HTTPS URL that AT calls back. Leave empty on the Marketplace. |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Interface to listen on. `127.0.0.1` behind a reverse proxy on the same server (the deploy kit sets this) |
| `DASHBOARD_PASSWORD` | `simu-desk` | Dashboard password (user `owner`). **Change it.** |
| `WEBHOOK_SECRET` | none | Adds `?key=` to all callback URLs and rejects calls without it |
| `DATABASE_PATH` | `./data/simu-desk.sqlite` (`/data/…` in Docker) | SQLite file; cached speech goes in `media/` next to it |
| `TZ_PROPERTY` | `Africa/Nairobi` | Timezone for dates, "today" and "this Friday" |
| `BOOKING_HOLD_MINUTES` | `20` | How long a room is held while the guest confirms |
| `SEED_DEMO` | `true` | Create the demo lodge when the database is empty |
| `DEMO_OWNER_PHONE` | none | Owner phone for the demo lodge (first start only) |

**Africa's Talking**

| Variable | Default | Description |
|---|---|---|
| `AT_USERNAME` | `sandbox` | App username (`lesom_AT`) |
| `AT_API_KEY` | none | API key (SMS, outbound ring-backs, doctor) |
| `AT_PHONE_NUMBER` | none | Voice number of the demo lodge |
| `AT_SMS_SENDER_ID` | none | Registered sender ID (optional) |
| `AT_USSD_CODE` | `*384*1234#` | Shown on the Receptionist page |

**Gemini**

| Variable | Default | Description |
|---|---|---|
| `GEMINI_API_KEY` | none | Required for the AI |
| `GEMINI_AGENT_MODEL` | `gemini-2.5-flash` | Turn-based brain (listens and calls the booking tools) |
| `GEMINI_UTILITY_MODEL` | `gemini-2.5-flash-lite` | Transcripts and call summaries |
| `GEMINI_TTS_MODEL` / `GEMINI_TTS_VOICE` | `gemini-3.8-flash-tts` / `Kore` | Natural voice for turn-based calls |
| `GEMINI_LIVE_MODEL` / `GEMINI_LIVE_VOICE` | `gemini-3.8-live` / `Kore` | Realtime conversation model |
| `GEMINI_*_FALLBACKS` | see `.env.example` | Comma-separated models tried in order if one is unavailable |
| `GEMINI_LIVE_COMPRESSION` | `on` | Sliding-window context compression on Gemini Live: no 15-minute cap on calls; retried without it if a model refuses. `off` to disable |

**Voice**

| Variable | Default | Description |
|---|---|---|
| `VOICE_TTS` | `gemini` | `gemini` (Swahili + English voice) or `say` (AT built-in, English) |
| `VOICE_SAY_VOICE` | `woman` | Voice for `<Say>` |
| `VOICE_TURN_SILENCE` | `2` | Seconds of silence that end the guest's turn |
| `VOICE_MAX_TURN_SECONDS` | `25` | Longest single guest turn |
| `VOICE_SIP_AGENT` | none | External realtime bridge (FreeSWITCH/Asterisk) instead of the built-in SIP phone |

**Voice brains** ([guide 13](13-voice-brains.md))

| Variable | Default | Description |
|---|---|---|
| `VOICE_BRAINS` | `gemini` | Server-default brains, in order, for lodges without their own: `gemini`, `openai`, `elevenlabs`, `local`. `gemini,openai` gives every call a backup provider |
| `CASCADE_BACKUP` | `on` | If every brain fails to start, the turn-by-turn cascade answers instead of hanging up (needs `GEMINI_API_KEY`). `off` to hang up as before |
| `OPENAI_API_KEY` / `OPENAI_REALTIME_MODEL` / `OPENAI_REALTIME_VOICE` | none / `gpt-realtime` / `marin` | OpenAI Realtime |
| `ELEVENLABS_API_KEY` / `ELEVENLABS_AGENT_ID` | none | ElevenLabs Agents (agent with Simu Desk's client tools and overrides on) |
| `ELEVENLABS_VOICE_ID` / `ELEVENLABS_LANGUAGE` | agent default | Voice and listening language override |
| `LOCAL_VOICE_URL` / `LOCAL_VOICE_TOKEN` | none | Self-hosted brain (`deploy/voice-local`), e.g. `ws://127.0.0.1:8765` |
| `STT_URL` | none | Speech-to-text on this server (Whisper via speaches, `deploy/speech-local`), e.g. `http://127.0.0.1:8000`. Admin › Server settings overrides it once saved |
| `STT_MODEL` | `Systran/faster-whisper-small` | The Whisper model that server uses |
| `STT_SCOPE` | `desk` | `desk`: desk-phone (Co-Pilot) calls only; `all`: the AI receptionist's calls too |
| `STT_FALLBACK` | `cloud` | When that server is down: `cloud` (usual route) or `none` (no transcript, no audio sent out). Lodges can override it |
| `BROWSER_STT_MODEL_HOST` | huggingface.co | Where browsers download the Whisper model for Settings › Call transcription › On this computer: a URL with one folder per model (e.g. `https://simu.example.com/models/`) |
| `VOICE_CONNECT_TIMEOUT_MS` | `8000` | Time a brain gets to answer before the next one takes the call |
| `SECRET_KEY` | generated (`data/.secret-key`) | Encrypts the brain keys lodges store in the database. Keep it, or owners must paste keys again |

**Cost guardrails** ([guide 14](14-cost-controls.md))

| Variable | Default | Description |
|---|---|---|
| `ADMIN_PASSWORD` | none (panel off) | Operator admin panel at `/admin`, user `admin`. Different from `DASHBOARD_PASSWORD` |
| `AI_KILL_SWITCH` | off | `1` stops all AI calls on the server: calls ring the owner or become messages |
| `SERVER_BUDGET_MONTH_KES` | none | Total monthly AI spend for every lodge on this server |
| `MAX_CALL_MINUTES_CEILING` | `20` | No lodge can allow longer calls |
| `MAX_TOOL_CALLS_PER_CALL` | `30` | Booking steps allowed in one call |
| `COST_PRICES` | built-in estimates | JSON with your real AI rates (partial is fine) |

**Operator console** ([guide 15](15-operator-console.md))

| Variable | Default | Description |
|---|---|---|
| `CONSOLE_URL` | none | Your operator console, e.g. `https://console.example.com` |
| `CONSOLE_ENROL_KEY` | none | Shared key from the console's Settings; used once to get this install's own token |
| `CONSOLE_TOKEN` | none | Alternative to enrolling: a token for this install |
| `INSTALL_NAME` | first lodge's name | How the install appears in the console |
| `CONSOLE_INTERVAL_SEC` | `300` | How often to report (minimum 30) |

**Built-in SIP phone (realtime)**

| Variable | Default | Description |
|---|---|---|
| `SIP_USERNAME` | none | AT SIP phone, e.g. `agent1.lesom_AT@ke.sip.africastalking.com` |
| `SIP_PASSWORD` | none | SIP phone password |
| `SIP_DOMAIN` | from username, or `ke.sip.africastalking.com` | SIP domain / realm |
| `SIP_PROXY` | = domain | Registrar host if different |
| `SIP_PORT` | `5060` | Registrar UDP port |
| `SIP_LOCAL_PORT` | `0` (random) | Local UDP port |
| `SIP_PUBLIC_IP` | none | Set on a server with a public IP (skips NAT discovery) |
| `SIP_RTP_PORT_MIN` / `SIP_RTP_PORT_MAX` | any free port | Fixed UDP range for call audio, so a firewall can open exactly it (deploy kit: `40000`–`40100`) |
| `SIP_STUN` | `stun.l.google.com:19302` | STUN server for the media address behind NAT (empty = off) |
| `SIP_EXPIRES` | `300` | Registration lifetime in seconds (refreshed at 80%) |

**Missed calls**

| Variable | Default | Description |
|---|---|---|
| `CALLBACK_DELAY_SECONDS` | `45` | Delay before ringing back a guest who hung up before speaking |
| `CALLBACK_WINDOW_MINUTES` | `120` | At most one ring-back per guest in this window |
| `CALL_HOURS` | `8-20` | Lodge-time hours when "Let the receptionist call" may ring guests; requests outside wait for the opening |

Per-lodge settings live in the dashboard (**Receptionist → Missed calls**): forwarding on/off, ring seconds, ring-backs on/off.

**Owner phone notifications** (Settings → Phone alerts)

| Variable | Default | Description |
|---|---|---|
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | generated | Web Push keys. Made and stored (encrypted) on first use; set them only to share keys between servers |
| `VAPID_SUBJECT` | `mailto:lesomdynamics@gmail.com` | Contact the push services see |

Per lodge: alerts **by SMS** (default), **as phone notifications, SMS if they can't reach me**, or **both**. A
notification needs the dashboard installed (or open in Chrome/Edge/Firefox) with notifications turned on for
that device; on iPhone, add Simu Desk to the home screen first (iOS 16.4+).

**Connections (calendar sync)**

| Variable | Default | Description |
|---|---|---|
| `CALENDAR_SYNC_MINUTES` | `10` | Minutes between downloads of imported calendars (Booking.com, Airbnb…). `0` = only on **Sync** |

Calendar links per room type are managed in the dashboard (**Connections**).

**M-Pesa**

| Variable | Default | Description |
|---|---|---|
| `MPESA_MODE` | `demo` | `demo` (simulated, labelled) or `daraja` |
| `MPESA_ENV` | `sandbox` | `sandbox` or `production` |
| `MPESA_CONSUMER_KEY` / `MPESA_CONSUMER_SECRET` | none | Daraja app credentials |
| `MPESA_SHORTCODE` / `MPESA_PASSKEY` | `174379` / none | Lipa Na M-Pesa Online shortcode and passkey |

**SautiKit (optional second voice provider)**

| Variable | Default | Description |
|---|---|---|
| `SAUTIKIT_ENABLED` | `false` | Accept calls on `/voice/sautikit` |
| `SAUTIKIT_MODE` | `turn` | `turn` (same AT-style XML) or `stream` (realtime over their Stream action) |
| `SAUTIKIT_API_KEY`, `SAUTIKIT_WEBHOOK_SECRET`, `SAUTIKIT_STREAM_RATE` | none / none / `16000` | Credentials, signature check, stream sample rate |

## HTTP endpoints

| Method | Path | Who calls it |
|---|---|---|
| GET | `/health` | You or the doctor; includes SIP status |
| POST | `/hooks/vapi?p=<lodge>&key=<key>` | Vapi: assistant-request, tool-calls, end-of-call-report (key made by the one-click setup) |
| GET | `/api/tools/<lodge>/openapi.json` | Booking tools described for other voice platforms |
| POST | `/api/tools/<lodge>/<tool>` | Run a booking tool (`Authorization: Bearer <key from Connections>`) |
| WS | `/voice-test?token=…` | Dashboard "Talk to it" (one-time token from `/dashboard/voice/token`) |
| POST | `/voice/africastalking` | AT voice callback (new call, recordings, hang-up) |
| POST | `/voice/africastalking/turn` | AT `<Record>` result |
| POST | `/voice/africastalking/next` | AT `<Redirect>` after the filler |
| POST | `/voice/africastalking/confirm?booking=ID` | AT `<GetDigits>` result |
| POST | `/voice-events` | AT voice events URL (optional) |
| POST | `/voice/sautikit[/…]` | SautiKit (when enabled) |
| POST | `/ussd` | AT USSD callback (owner menu) |
| POST | `/payments/mpesa/callback` | Daraja STK result |
| GET | `/media/:id.wav` | Generated speech for `<Play>` |
| GET | `/calendar/:token/:roomTypeId.ics` | Booking.com / Airbnb read a room type's sold-out nights (private link) |
| WS | `/realtime/:provider` | Media streams (SautiKit Stream, FreeSWITCH) |
| GET | `/dashboard` (Today), `/dashboard/bookings[/:id]`, `/dashboard/calendar`, `/dashboard/calls[/:id]`, `/dashboard/calls?scope=outgoing` (Receptionist calls), `/dashboard/calls?scope=tests`, `/dashboard/messages`, `/dashboard/receptionist`, `/dashboard/languages`, `/dashboard/knowledge`, `/dashboard/console`, `/dashboard/spend` (Usage), `/dashboard/rooms`, `/dashboard/integrations`, `/dashboard/settings`, `/dashboard/setup` | Owner (password). `/dashboard/receptionist-calls` redirects to the Receptionist calls tab |
| POST | `/dashboard/bookings`, `/dashboard/bookings/:id/{confirm,cancel,change,sms}`, `/dashboard/block`, `/dashboard/ai`, `/dashboard/settings/*`, `/dashboard/integrations/*`, `/dashboard/spend/when-full`, `/dashboard/agent-call`, `/dashboard/receptionist-calls/:id` | Owner actions (password) |
| GET | `/admin`, `/admin/lodges/:id`, `/admin/usage`, `/admin/settings`, `/admin/languages` | Operator admin panel (user `admin`, `ADMIN_PASSWORD`). Off until that password is set |
| GET/POST | `/review/:token` | Native-speaker review of a language's phrases and voice. No password; the link is the secret |
| POST | `/api/console` | Try it out chat (password) |
| GET | `/manifest.webmanifest`, `/sw.js`, `/offline` | Installable dashboard. The service worker caches the app shell only |
| GET | `/assets/bricolage.woff2` | Dashboard font (Bricolage Grotesque, SIL Open Font License) |

## How a call flows

```
Guest dials the AT number (or the owner's phone forwards a missed call to it)
  → AT POSTs /voice/africastalking
      ├─ SIP phone registered → <Dial agent@ke.sip.africastalking.com>
      │     → AT INVITEs Simu Desk's SIP phone → RTP G.711 ⇄ Gemini Live (tools, barge-in)
      └─ otherwise (turn-based)
            greeting <Play> + <Record> → recording → Gemini hears it + calls booking tools
            → filler + <Redirect> → reply <Play> + <Record> …
            → hold_booking → <GetDigits> "press 1" → confirm
  Confirmed → M-Pesa STK push → SMS to guest + owner
  Hang-up → transcript + summary SMS to owner
          → guest never spoke? → ring-back via AT /call (clientRequestId) → "returning your call"
```

## Code map

```
src/server.ts          Bun server, WebSocket upgrade, background workers (holds, ring-backs, SIP)
src/app.ts             HTTP routes
src/config.ts          all settings
src/db.ts, repo.ts     SQLite schema + migrations, data access
src/booking.ts         availability, holds, confirm/change/cancel, owner closures
src/flows.ts           confirmation → STK push → SMS; payment results; owner summaries
src/callbacks.ts       missed-call ring-backs, and receptionist calls the owner asks for
src/lang/              language manager, detector, routing, phrase packs, evaluation corpus
src/governance.ts      cost metering, budgets, call admission, in-call limits
src/consolelink.ts     reports totals to the operator console and applies its policy
src/integrations/      calendar sync: iCal import from Booking.com/Airbnb/Google, export per room type
src/ai/                Gemini client with model fallback, prompt, booking tools, agent loop, TTS
src/voice/callflow.ts  turn-based AT call flow
src/voice/live.ts      realtime call session behind an audio-sink interface, with failover between brains
src/voice/engines/     one adapter per voice brain: Gemini Live, OpenAI Realtime, ElevenLabs Agents
src/voice/brains.ts    which brains a lodge uses, in order, with encrypted keys
src/voice/handoff/     Vapi SIP hand-off, and the Tool API for other platforms
src/voice/sip/         built-in SIP phone: messages, digest auth, SDP, RTP/G.711/DTMF/STUN, user agent
src/voice/realtime.ts  WebSocket media streams → live.ts
src/voice/xml.ts       AT voice XML builder
src/channels/          SMS (AT), owner USSD menu
src/payments/mpesa.ts  Daraja STK Push
src/web/               owner dashboard, Usage page, admin panel, PWA
console/               operator console (separate app)
deploy/voice-local/    self-hosted voice brain
scripts/e2e.ts         full-system end-to-end run
scripts/doctor.ts      real-credentials checker
scripts/showcase.ts    live demo with stand-ins
tests/                 bun tests
marketplace/           listing copy, logo
site/                  public marketing site
.github/workflows/     CI: test → build → push to the AT registry
```

## Data model (SQLite)

`properties` (lodges: number, owner, policies, forwarding/ring-back settings, budgets and call limits) · `room_types` · `inventory_blocks` (owner closures per night) · `bookings` (held/confirmed/cancelled/expired, deposit and M-Pesa status) · `faqs` · `calls` (transcript, summary, mode, origin, which brain answered) · `callbacks` (`kind` `auto` for missed-call ring-backs, `agent` for receptionist calls the owner asks for, with purpose and note) · `calendar_feeds` (imported calendar links per room type, last sync status) · `calendar_blocks` (nights taken on other channels) · `voice_connections` and `brain_runs` (per-lodge voice brains and comparison scores) · `usage_events` (metered costs) · `server_settings` · `budget_alerts` · `messages` (every SMS sent).
