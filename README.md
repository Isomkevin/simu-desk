# Simu Desk

**An AI phone-booking desk for small lodges and guesthouses.** A guest calls the lodge's number and speaks Swahili or English. Simu Desk checks live availability and books the room. The guest presses 1 to confirm, and an M-Pesa deposit prompt arrives on their phone during the call. The owner gets an SMS for every booking and call, and runs the lodge from any phone using USSD.

Built on **Africa's Talking Voice, SMS and USSD**, **M-Pesa (Daraja STK Push)** and **Google Gemini**. **SautiKit** is supported as an optional, swappable voice provider.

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
Owner ──web───► /dashboard: live bookings, transcripts, SMS log, rooms/prices/FAQs, test console
```

## Quick start

```bash
bun install
cp .env.example .env        # fill in PUBLIC_BASE_URL, AT_*, GEMINI_API_KEY at minimum
bun run dev                 # http://localhost:3000/dashboard  (user: owner, password: DASHBOARD_PASSWORD)
bun test                    # booking engine, full AT call flow, USSD
```

On first boot an empty database is seeded with a demo lodge, **Kijani Lakeview Cottages** in Naivasha, with three room types and ten FAQs. It is mapped to `AT_PHONE_NUMBER` with `DEMO_OWNER_PHONE` as the owner. Edit everything under **Lodge & rooms**.

Expose the app over HTTPS so Africa's Talking can reach it:

```bash
cloudflared tunnel --url http://localhost:3000     # or: ngrok http 3000
# then set PUBLIC_BASE_URL to the https URL and restart
```

## Connect Africa's Talking

The dashboard's **Setup** page shows every URL with your webhook secret already included.

1. **Voice**: Voice → Phone numbers → your number → **Callback URL** = `https://<host>/voice/africastalking`
2. **USSD**: create a service code → callback = `https://<host>/ussd`. Dial it from the owner phone.
3. **SMS**: uses `AT_USERNAME` + `AT_API_KEY`. Without a key, messages are logged as `dry-run` on the dashboard.
4. **M-Pesa**: `MPESA_MODE=demo` simulates the deposit (shown as *demo paid*). Use `MPESA_MODE=daraja` with sandbox or production Daraja credentials for a real STK push.

## How a call works

| Step | What happens |
|---|---|
| Call arrives | The lodge is found by the number dialled (one number per lodge; multi-lodge ready). If the AI desk is off, the call is dialled through to the owner. |
| Greeting | Bilingual greeting, then `<Record>` (ends after 2 s of silence or `#`). |
| Each turn | The recording goes straight to Gemini, which hears it and answers or calls a booking tool in one step. Meanwhile the caller hears a short filler ("Mmh, sawa") and AT follows a `<Redirect>` to collect the answer, so there is no dead air. |
| Speech | Gemini TTS renders natural Swahili/English to an 8 kHz WAV and serves it with `<Play>`. `VOICE_TTS=say` falls back to AT `<Say>`. |
| Booking | `hold_booking` reserves inventory for 20 minutes. Then `<GetDigits>`: **1** confirms (STK push + SMS), **2** releases the hold. Saying "yes" also works. |
| Transfer | Complaints, groups, discounts or emergencies are passed to the owner with `<Dial>`. |
| Hang-up | AT posts `isActive=0`. Duration and cost are saved, Gemini writes a one-line summary, and the owner gets it by SMS. |

## Voice providers (no lock-in)

- **Africa's Talking** (default): everything above.
- **SautiKit** (optional): `SAUTIKIT_ENABLED=true`, then point the number's `voice_callback_url` at `/voice/sautikit`. SautiKit accepts AT-style voice XML, so the same flow runs unchanged (`SAUTIKIT_MODE=turn`). `SAUTIKIT_MODE=stream` answers with SautiKit's Stream action instead and bridges live audio to **Gemini Live** at `/realtime/sautikit` for full-duplex, interruptible conversation. Check the action JSON with SautiKit's `validate_voice_actions` MCP tool before relying on it.
- **Realtime over AT SIP** (optional): register FreeSWITCH or Asterisk as your AT SIP phone, stream call audio (e.g. `mod_audio_stream`, 16 kHz L16) to `wss://<host>/realtime/sip?property=<slug>&rate=16000`, and set `VOICE_SIP_AGENT=<sip address>`. Inbound calls are then dialled to the realtime agent.

The realtime bridge (`src/voice/realtime.ts`) accepts Twilio-style JSON media streams (µ-law 8 kHz or PCM) and raw binary PCM. It uses the same booking tools, transcripts and owner summaries as the turn-based flow.

## Deploy (Docker / AT Marketplace)

```bash
docker build -t simu-desk .
docker run -p 3000:3000 -v simu-data:/data --env-file .env simu-desk
```

SQLite and cached speech live in `/data`, so mount a persistent volume there. Marketplace listing copy, environment variables, pricing plans and the logo are in [`marketplace/`](marketplace/LISTING.md).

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
  voice/               AT XML builder, provider normalisation, call flow, realtime bridge, SautiKit adapter
  channels/            SMS (AT), owner USSD menu
  payments/mpesa.ts    Daraja STK Push + callback parsing (demo mode built in)
  web/                 owner dashboard + browser test console
tests/                 booking engine, end-to-end AT call, USSD
marketplace/           listing copy, logo
```

## Demo script (≈ 3 minutes)

1. **Call the lodge number** in Swahili: *"Habari, mna chumba Ijumaa hii hadi Jumapili kwa watu wawili?"* The agent quotes live availability and prices.
2. Pick the Lake View Cottage and give a name. The agent reads back the booking and asks you to *"press 1 to confirm."*
3. **Press 1.** An M-Pesa prompt pops up on the caller's phone during the call, then SMS confirmations reach the guest and the owner. The dashboard updates live.
4. Hang up. The **call summary SMS** reaches the owner, and the transcript appears on the dashboard.
5. On the owner phone, **dial the USSD code → 3 Close rooms → Tonight → Lake View → 2**.
6. A second caller asks for the Lake View tonight and is offered the Garden Cottage or other dates.

Backup if the phone network misbehaves: **Test console** in the dashboard (same agent, same tools, real bookings).
