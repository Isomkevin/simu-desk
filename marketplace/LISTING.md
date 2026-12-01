# Africa's Talking Marketplace listing: Simu Desk

Copy these fields into marketplace.africastalking.dev. Logo: `marketplace/logo.png` (512×512) or `logo.svg`.

## Basics

| Field | Value |
|---|---|
| **Name** | Simu Desk |
| **Slug** | `simu-desk` |
| **AT products** | Voice, Bulk SMS, USSD |
| **Industry** | **Other** (AT's industry list is Gaming, Education, Clean Energy, Fintech, Government, Other); mention *Hospitality & Tourism* in the descriptions |
| **Container** | Built from this repo's `Dockerfile` (port 3000, health check `GET /health`) |
| **Company** | LESOM Dynamics Company Limited |
| **Website** | `https://simu-desk.vercel.app` (the public marketing site in `site/`; switch to the custom domain once connected) |
| **Privacy policy URL** | `https://simu-desk.vercel.app/privacy` |
| **Terms of service URL** | `https://simu-desk.vercel.app/terms` |
| **Support email** | `lesomdynamics@gmail.com` (phone `+254758750620`) |

**Short description (≤140 chars)**
> An AI receptionist on your lodge's phone number. Answers in the guest's language (Swahili, English, French; Kinyarwanda in testing), books rooms, and takes deposits around the clock.

**Long description**
> Most small lodges and guesthouses in Kenya take bookings by phone, but nobody can staff a front desk around the clock. Every missed call is a booking lost to an online travel agent at 15–25% commission.
>
> Simu Desk answers every call on the lodge's own Africa's Talking number. The conversation is fully natural and runs in real time over Africa's Talking SIP, so guests can interrupt it like they would a person. It speaks natural Swahili, English and French, follows guests who switch or mix languages, and offers Kinyarwanda as a clearly labelled test language for Rwandan lodges. It checks live availability, quotes prices, and answers guest questions about breakfast, directions and policies. It takes, changes and cancels bookings. To confirm, the guest presses 1 on the keypad. An M-Pesa deposit prompt then arrives on their phone while they are still on the call, followed by an SMS confirmation.
>
> It also covers the owner's own phone. Calls the owner can't answer are forwarded by the network to Simu Desk, which picks up as their assistant. Guests who hang up before speaking are rung back automatically, or sent an SMS if they don't answer.
>
> The owner gets an SMS for every booking and a one-line summary of every call. From the web dashboard they can call any guest back with one tap, straight from the browser and from the lodge's own number, using Africa's Talking WebRTC, so no handset or SIM is needed at the front desk.
>
> Away from the desk, the owner runs the lodge from any phone with the USSD menu: tonight's rooms, today's arrivals, closing a room for a night, and switching the AI desk off so calls forward to them. No smartphone or data is needed. The dashboard also shows every booking, call transcript and SMS sent.
>
> It stays in step with the lodge's online listings. Two-way calendar sync with Booking.com, Airbnb, Expedia/Vrbo and Google Calendar means a room sold online is never offered on the phone, and a room booked by phone closes online too.
>
> Simu Desk supports multiple lodges, one number each. It needs no hotel software and is priced for a 5–15 room property.

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `PUBLIC_BASE_URL` | no | Public HTTPS URL; detected automatically from the instance URL if empty |
| `AT_USERNAME` | yes | Africa's Talking app username |
| `AT_API_KEY` | yes | Africa's Talking API key (SMS) |
| `AT_PHONE_NUMBER` | yes | Voice number mapped to the app (+254…) |
| `GEMINI_API_KEY` | yes | Google Gemini key for the AI receptionist, summaries and the default voice brain |
| `VOICE_BRAINS` | optional | Server-default voice brains in order (`gemini`, `openai`, `elevenlabs`, `local`); lodges can connect their own in the dashboard |
| `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID` | optional | Keys for those default brains |
| `SERVER_BUDGET_MONTH_KES`, `AI_KILL_SWITCH`, `COST_PRICES` | optional | Cost guardrails for the whole server; lodges set their own budgets under Spend |
| `CONSOLE_URL`, `CONSOLE_ENROL_KEY` | optional | Report each install's totals and health to the operator console (no personal data) |
| `SECRET_KEY` | recommended | Encrypts the voice-brain keys lodges store (otherwise generated next to the database) |
| `DASHBOARD_PASSWORD` | yes | Owner dashboard password (user `owner`) |
| `DEMO_OWNER_PHONE` | recommended | Owner phone: SMS alerts, transfers, USSD access |
| `WEBHOOK_SECRET` | recommended | Locks webhook URLs with `?key=` |
| `AT_USSD_CODE` | optional | Owner USSD service code |
| `AT_SMS_SENDER_ID` | optional | Registered sender ID |
| `MPESA_MODE` | optional | `demo` (default) or `daraja` |
| `MPESA_ENV`, `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY` | for `daraja` | Daraja STK Push credentials |
| `VOICE_TTS` | optional | `gemini` (voice in every lodge language) or `say` (English only) |
| `TRANSLATE_API_KEY` | optional | Cloud Translation key: Kinyarwanda reasons in English and is translated |
| `STT_URL_RW` | optional | Your Kinyarwanda speech-to-text server (deploy/speech-asr) |
| `SIP_USERNAME`, `SIP_PASSWORD`, `SIP_DOMAIN` | recommended | AT SIP phone credentials for full realtime AI conversation (built-in SIP client) |
| `SIP_PUBLIC_IP`, `SIP_PORT`, `SIP_LOCAL_PORT`, `SIP_STUN` | optional | NAT / network settings for the SIP client |
| `SIP_RTP_PORT_MIN`, `SIP_RTP_PORT_MAX` | optional | Fixed UDP range for call audio when the host firewall must list ports (e.g. 40000–40100) |
| `VOICE_SIP_AGENT` | optional | SIP address of an external realtime media bridge |
| `SAUTIKIT_ENABLED`, `SAUTIKIT_API_KEY`, `SAUTIKIT_MODE` | optional | SautiKit as an extra voice provider |
| `CALENDAR_SYNC_MINUTES` | optional | Minutes between Booking.com/Airbnb calendar syncs (default 10; 0 = manual) |

## Database / storage

- **SQLite** at `DATABASE_PATH` (default `/data/simu-desk.sqlite`). Mount a **persistent volume at `/data`**, which also holds the cached speech audio (`/data/media`).
- No external database is required.
- Realtime voice needs **UDP** for SIP and RTP (set `SIP_LOCAL_PORT` and `SIP_RTP_PORT_MIN`/`MAX` to pin them). Where the platform allows HTTP only, Simu Desk automatically runs the turn-based voice flow over AT callbacks.
- Runs as a non-root user; health check is built into the image (`GET /health`).
- Self-hosting outside the Marketplace: one-command installer and AWS/Azure templates in [`deploy/`](../deploy/) ([docs/10-deploy.md](../docs/10-deploy.md)).

## Callback URLs (shown in the dashboard under **Settings → Links for your phone provider**)

- Voice callback: `{PUBLIC_BASE_URL}/voice/africastalking?key={WEBHOOK_SECRET}`
- Voice events (optional): `{PUBLIC_BASE_URL}/voice-events?key={WEBHOOK_SECRET}`
- USSD callback: `{PUBLIC_BASE_URL}/ussd?key={WEBHOOK_SECRET}`
- M-Pesa STK callback: `{PUBLIC_BASE_URL}/payments/mpesa/callback` (set automatically)
- Calendar export for Booking.com/Airbnb: `{PUBLIC_BASE_URL}/calendar/{token}/{room}.ics` (private links on the dashboard **Connections** page)

## Pricing plans

Simu Desk is sold two ways. Lodges that deploy it from this Marketplace run it on **their own Africa's Talking account**, so the Self-run plans apply. Enter these two in the Marketplace pricing form.

### Self-run: on your own Africa's Talking account

| Plan | Currency | Amount | Frequency | Description |
|---|---|---|---|---|
| **Self-run** | KES | 3,900 | Monthly | One lodge. Every Simu Desk feature, no minute limit. You pay Africa's Talking (number, calls, SMS) and Google Gemini directly from your own accounts. Updates and WhatsApp/email support included. |
| **Self-run Pro** | KES | 7,900 | Monthly | Up to 3 lodges, extra lodges at KES 2,500 a month each, M-Pesa through your own Daraja shortcode, priority support. You pay Africa's Talking and Google Gemini directly. |

A typical 10–15 room lodge pays Africa's Talking and Gemini about KES 4,000 a month on top (KES 2,320 of it is the AT number). Optional assisted setup: KES 4,900 one-off. A year costs the same as 10 months.

### Managed: LESOM runs Simu Desk for you

| Plan | Currency | Amount | Frequency | Description |
|---|---|---|---|---|
| **Msingi** | KES | 6,900 | Monthly | One lodge and its own phone number, 200 AI-answered minutes, unlimited bookings and M-Pesa deposits, owner SMS and USSD, calendar sync. Extra minutes KES 15. |
| **Lodge** | KES | 12,500 | Monthly | Most popular. One lodge and its own phone number, 500 AI-answered minutes, missed-call pickup and ring-backs, everything in Msingi. Extra minutes KES 15. |
| **Lodge Pro** | KES | 22,000 | Monthly | 1,500 AI-answered minutes, extra lodges at KES 6,500 a month each (200 minutes included), M-Pesa through your own Daraja shortcode, priority support. Extra minutes KES 15. |

Every Managed plan includes the lodge's phone number, the calls the AI answers and the SMS to guests and owners. One-off setup is KES 9,900, free with yearly billing; a year costs the same as 10 months. If Simu Desk doesn't take a booking in the first month, the next month is free. Founding offer: the first 10 lodges get the Lodge plan at KES 8,500 a month for 6 months. Managed lodges need no Africa's Talking or Gemini account.

> Why it pays: one recovered 2-night booking (≈ KES 12,000 at KES 6,000 a night) covers the Lodge plan, before counting the 10–25% Booking.com commission avoided. A single entry-level receptionist costs about KES 33,000 or more a month, and covering nights needs more than one.
