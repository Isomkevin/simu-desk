# 7. Demo day runbook

Africa's Talking Open Hackathon: Hospitality & Tourism, **Thursday 26 Nov, 8:00 AM – 8:00 PM EAT**, Nairobi.

## The night before

- [ ] Idea Submission Form sent, and your Marketplace account works
- [ ] AT wallet topped up (`bun run doctor` shows the balance)
- [ ] `bun run doctor` → `✅ Ready for a live call`
- [ ] One full real call: book → press 1 or say yes → SMS received → summary SMS
- [ ] Missed-call forwarding codes dialled on the owner phone; tested once
- [ ] `docker build` works locally ([guide 6](06-marketplace.md#61-build-the-image-locally-checks-the-dockerfile-works))
- [ ] **Backup video** recorded: screen-record the dashboard plus the phone on speaker during a full call (Windows: **Win + Alt + R** in Xbox Game Bar, or OBS)
- [ ] Lodge details look real: name, prices, FAQs. Clear old test bookings by deleting `data\simu-desk.sqlite` if you want a clean dashboard (it is re-seeded on start).
- [ ] Set `CALLBACK_DELAY_SECONDS=10` so ring-backs happen fast on stage
- [ ] Phone fully charged, airtime on the guest phone, phone hotspot ready
- [ ] Laptop charger, and a phone-to-speaker option so the room can hear the call (phone on speaker next to the mic)

## Morning at the venue

1. Plug in. Connect to the venue Wi-Fi.
2. Double-click `tunnel.cmd` (or `bun run tunnel`). It starts the tunnel and the server together. Wait for `SIP: ✅ registered` and `✔ Africa's Talking can reach Simu Desk`.
3. Nothing to edit in `.env`: the script sets `PUBLIC_BASE_URL` itself.
4. Re-paste the Voice callback URL it printed into the AT dashboard (also in `data\public-urls.txt` and under **Settings → Links for your phone provider**), plus the sandbox USSD callback URL. With an ngrok static domain the URLs don't change, so skip this.
5. `bun run doctor`.
6. **If "Media path (STUN)" is ⚠️ or calls connect with no audio**, venue Wi-Fi is blocking UDP. Switch the laptop to your **phone hotspot**, restart the server, and run the doctor again. Turn-based voice works on any network, so you're never stuck.

### Backup demo that needs no network luck

If the phone network or venue Wi-Fi lets you down, run the showcase instead: double-click **`showcase-public.cmd`** (or `bun run showcase --tunnel`). It replays a booking call, a realtime call, a missed call with ring-back, USSD and SMS on the real product with stand-in phones. It prints a public link judges can open on their phones (they sign in as `owner` with your `DASHBOARD_PASSWORD`). Close any running `tunnel.cmd` first, or give the showcase another port with `--port 3001`.

## T-60 minutes

- [ ] `bun run doctor` → all ✅
- [ ] Quick test call (30 s), then **Cancel** that booking on the dashboard
- [ ] Image pushed to the registry; plugin submitted ([guide 6](06-marketplace.md))
- [ ] Dashboard open on **Today**, zoomed to 125% so the room can read it
- [ ] Second tab: **Try it out**, ready as a backup
- [ ] Phone volume up, ringtone on, Do Not Disturb off on the owner phone

## The 3-minute demo

**0:00 The problem (20 s)**
> "Small lodges get most bookings by phone, but nobody can staff a front desk 24/7. Every missed call is a guest lost to Booking.com at 15–25% commission. Simu Desk is an AI receptionist on the lodge's own Africa's Talking number."

**0:20 Live call (75 s).** Call the AT number on speaker:
- *"Habari, mna chumba Ijumaa hii kwa watu wawili?"* → it quotes real availability and price
- Interrupt it mid-sentence to show it's **realtime** and handles barge-in
- *"Lake View, jina ni Amina"* → say *"ndiyo"* (or press 1) → reference read out
- Point at the dashboard: booking confirmed → deposit paid; show the SMS on the phone

**1:35 Owner side (35 s)**
- Hang up → the **call summary SMS** arrives on the owner phone
- USSD simulator: **3 → Tonight → Lake View → 2**. The lodge is now full on any phone, no data needed.

**2:10 Missed calls (35 s)**
- Call the **owner's own number** and don't answer → after 20 s the AI picks up: *"Wanjiku can't pick up right now, I'm the assistant…"*
- *"And if a guest hangs up, Simu Desk rings them back."* Point at **Today → Missed calls** and the **recovered** badge.

**2:45 Close (15 s)**
> "Voice, SMS and USSD on Africa's Talking, M-Pesa deposits, Swahili and English, published on the AT Marketplace. Any lodge can deploy it today. One recovered booking a month pays for it."

## If something breaks on stage

| What fails | Do this, without apologising, just switch |
|---|---|
| Realtime SIP not registered | Nothing: calls automatically use turn-based voice. Say "this is the turn-based mode, it works on any network". |
| Call connects but there's no audio | Hang up, switch the laptop to the phone hotspot, restart, call again. Or use **Try it out**. |
| AT number doesn't answer / wallet issue | Dashboard → **Try it out** (same AI, real bookings, *Read replies aloud* on). |
| Gemini errors | Doctor showed a fallback model? It's automatic. Otherwise play the **backup video**. |
| Venue internet down | Play the backup video, then show the dashboard and code. |
| SMS not arriving | Show the **SMS sent** panel on the dashboard (every message and its status). |

## Likely judge questions

- **"How much does it cost a lodge?"** Two ways. Managed by us: the Lodge plan is KES 12,500 a month, including the lodge's number, 500 AI-answered minutes and all SMS (Msingi KES 6,900, Lodge Pro KES 22,000). Self-run from the AT Marketplace on the lodge's own AT account: KES 3,900 a month, plus about KES 4,000 paid straight to Africa's Talking and Gemini. One recovered 2-night booking (about KES 12,000) covers it, before the 10–25% OTA commission saved, and it costs about a third of one receptionist's salary while answering around the clock.
- **"How good is the Swahili?"** Gemini handles Swahili, English and code-switching. Every call has a transcript, so the owner can review it.
- **"What if the AI gets something wrong?"** It only quotes availability from the booking engine, and confirms with a keypad press or an explicit yes. Holds expire after 20 minutes. Anything sensitive goes to the owner.
- **"Why Africa's Talking?"** Local numbers, Voice + SIP for realtime AI, SMS, USSD for owners without smartphones, one wallet, and the Marketplace to distribute to every lodge.
- **"Multi-property?"** Yes. One number per lodge; the dashboard has a lodge switcher.
- **"Privacy?"** Data stays in each customer's own isolated instance. The dashboard is password-protected and webhooks are locked with a secret.
