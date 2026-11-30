# 4. Verify everything

Three commands, from the fastest to the most real. Run them in a **third** PowerShell window in the project folder, while the server and tunnel keep running.

## 4.1 `bun test`: unit and integration tests (5 s)

```powershell
bun test
```

Expected without Python: `142 pass, 1 skip, 0 fail`. The skip is the self-hosted voice brain. With Python and its packages, expect `143 pass, 0 fail`. These cover the booking engine, a full AT call, USSD, missed calls and ring-backs, receptionist calls, languages, the realtime WebSocket bridge, the SIP phone against a fake AT SIP server, every voice brain, Vapi hand-off, cost controls, the admin panel, the operator console, the installable dashboard and the public site.

If many voice tests fail with `forbidden`, Bun loaded `WEBHOOK_SECRET` from `.env` and those tests called the routes without it. Run the suite without your `.env`:

```powershell
bun --no-env-file test
```

## 4.2 `bun run e2e`: the whole system, no credentials needed (60 s)

```powershell
bun run e2e
```

This starts the **real server process** on a spare port and plays the part of AT, a guest, the lodge owner and Gemini, using stand-ins for those outside services. Expected last line: `✅ All 52 end-to-end checks passed`.

It covers:
- **Turn-based call:** greeting, booking, press 1, M-Pesa, SMS, hang-up, owner summary
- **Missed calls:** forwarded pickup, ring-back answered and unanswered
- **Owner tools:** USSD and the main dashboard pages
- **Realtime call over SIP:** registration, INVITE, audio both ways, a booking lookup, hang-up, ring-back over SIP
- **Model fallback:** the default Gemini voice and Live models are "retired" on purpose, so it checks that the backups take over

If this fails, the problem is in the code or your local setup, not your accounts. Copy the ❌ lines into a chat with Claude.

## 4.3 `bun run doctor`: your real accounts and network (30 s)

```powershell
bun run doctor
```

Every line should be ✅ (⚠️ is a warning only):

| Line | What ✅ proves | If ❌ |
|---|---|---|
| Settings (.env) | All required values are filled in | Fill in the listed values |
| Gemini agent model | Your key can call the agent model | Check `GEMINI_API_KEY`; see [troubleshooting](08-troubleshooting.md#gemini-errors) |
| Gemini voice (TTS) | Natural Swahili/English voice works | ⚠️ only: calls fall back to AT's built-in voice |
| Gemini Live | Realtime conversations will work | Enable billing, or set `GEMINI_LIVE_MODEL` |
| Africa's Talking account | The API key is valid; shows your **balance** | Fix `AT_API_KEY` / top up |
| Public URL → Simu Desk | AT can reach your laptop through the tunnel | Restart the tunnel and update `PUBLIC_BASE_URL` |
| SIP phone | Registered with AT, so realtime is active | [SIP troubleshooting](08-troubleshooting.md#sip-phone-does-not-register) |
| Media path (STUN) | Your network lets call audio (UDP) through | ⚠️: switch to a phone hotspot |
| M-Pesa | Demo mode, or Daraja credentials valid | Fix the `MPESA_*` values |

## 4.4 `bun run doctor --call`: AT rings your phone

```powershell
bun run doctor --call +2547XXXXXXXX
```

AT calls that number from your AT number. Answer it and you're talking to Simu Desk, the same as a guest would.

✅ **Done when:** the doctor ends with `✅ Ready for a live call` and the test call reaches your phone.

Next: [5. First real calls →](05-first-calls.md)
