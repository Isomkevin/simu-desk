# 8. Troubleshooting

Start with `bun run doctor`. It usually names the problem. The server log (PowerShell window 2) shows every call, tool call, SMS and SIP event.

## Calling the number

| Symptom | Likely cause | Fix |
|---|---|---|
| Call fails or rings out immediately | AT wallet empty | Top up; check the balance with `bun run doctor` |
| *"This number is not set up yet"* | No lodge in the database matches the number | Dashboard → **Settings → Lodge details** → set the *Simu Desk number* to your AT number |
| Silence, then the call drops | AT can't reach your callback URL | Tunnel stopped or its URL changed → restart the tunnel, update `PUBLIC_BASE_URL`, restart the server, re-paste the Voice callback URL |
| *"Sorry, we are having a technical problem"* | The server threw an error | Read the log in window 2; run `bun run doctor` |
| `403 forbidden` in the tunnel log | Callback URL without `?key=` | Copy the URL again from **Settings → Links for your phone provider** or the `bun run tunnel` output (both include the key) |
| English robot voice instead of the natural one | Gemini TTS unavailable | The doctor will show it; check the key or billing, or accept `VOICE_TTS=say` |
| AI ignores what I said (turn-based) | The recording was too quiet or short | Speak after the greeting, then pause about 2 s; adjust `VOICE_TURN_SILENCE` |
| Keypad "1" does nothing | DTMF not detected | Say "yes, confirm" instead; it works in both modes |

## SIP phone does not register

| Log line | Fix |
|---|---|
| `REGISTER timed out` | UDP 5060 blocked: allow `bun.exe` in Windows Firewall (Private and Public), or switch to a phone hotspot. Check `SIP_DOMAIN` / `SIP_PROXY`. |
| `REGISTER rejected: 403` / `401` repeatedly | Wrong username or password. Copy them again from the AT dashboard and paste the full `agent…@ke.sip.africastalking.com` into `SIP_USERNAME`. Confirm with Zoiper. |
| `REGISTER rejected: 404` | Wrong domain: use the server shown in the AT dashboard as `SIP_DOMAIN` |
| Registered, but calls still use turn-based | `GEMINI_API_KEY` missing; realtime needs both SIP and Gemini |
| Registered, call connects, **no audio** | Network blocks RTP (UDP media). Use a phone hotspot, or a server installed with [`deploy/install.sh`](10-deploy.md) (it sets `SIP_PUBLIC_IP` and opens the RTP ports) |
| Calls go to Zoiper instead of Simu Desk | Remove the SIP account from Zoiper; only one device should register |
| Works, then stops after a while | Laptop slept, or the network changed. Restart `bun run dev` (it re-registers every few minutes automatically) |

Windows Firewall can also be fixed from an **admin PowerShell**:

```powershell
New-NetFirewallRule -DisplayName "Simu Desk (Bun) UDP" -Direction Inbound -Program "$env:USERPROFILE\.bun\bin\bun.exe" -Protocol UDP -Action Allow
```

## Gemini errors

| Doctor / log message | Fix |
|---|---|
| `API key not valid` | Copy the key again from AI Studio; no spaces or quotes in `.env` |
| `… is not found` / `unavailable` | Handled automatically: Simu Desk moves to the next model in `GEMINI_*_FALLBACKS`. If all fail, set a model your key can use (<https://ai.google.dev/gemini-api/docs/models>) |
| `quota` / `RESOURCE_EXHAUSTED` / `429` | Free-tier limits: enable billing on the Google Cloud project, or wait a minute |
| Live: `closed 1008` before setup | The Live model isn't available to your key; the doctor tries the fallbacks. Set `GEMINI_LIVE_MODEL` explicitly |

## SMS, USSD, M-Pesa

| Symptom | Fix |
|---|---|
| SMS show `dry-run` on the dashboard | `AT_API_KEY` is not set |
| SMS status `InsufficientBalance` | Top up the AT wallet |
| SMS status `InvalidSenderId` | Clear `AT_SMS_SENDER_ID` (uses AT's default sender) |
| USSD: *"not registered as a Simu Desk owner"* | The simulator number must equal the lodge's **owner phone** (Settings → Lodge details) |
| USSD shows nothing | Sandbox channel callback URL missing or wrong: copy it from **Settings → Links for your phone provider** |
| M-Pesa stays *pending* (Daraja) | The callback can't reach you (tunnel), or the guest didn't enter their PIN. Check the log for `STK push failed`. |
| Want a guaranteed stage demo | `MPESA_MODE=demo` (labelled *demo paid*) |

## Missed calls

| Symptom | Fix |
|---|---|
| Forwarding code shows an error on the phone | Try the international (`+254…`) and local (`07…`/`01…`) forms of the AT number; some networks only accept one. Or ask the network to set "call forwarding on no reply". |
| Forwarded call rings forever | `**61*` sets *no reply* only; also dial `**67*` (busy) and `**62*` (off) |
| No ring-back after a silent call | Ring-backs are skipped if the caller spoke, if they already got one in the last 2 h, for the owner's number, or if *Ring back guests* is unticked. Check **Missed calls & ring-backs**. |
| Ring-back says "failed · SMS sent" | AT voice API refused the call (balance, number format). Check the log line `callback to … failed: …` |
| Turn forwarding off | Dial `##002#` on the owner phone |

## Dashboard and server

| Symptom | Fix |
|---|---|
| Browser keeps asking for a password | User is `owner`; the password is `DASHBOARD_PASSWORD` from `.env` |
| `EADDRINUSE: port 3000` | Another server is running: close it, or set `PORT=3002` and run the tunnel with `--url http://localhost:3002` |
| Changes to `.env` are ignored | Restart the server (Ctrl+C, `bun run dev`). The demo lodge is created only on the first start; edit it in the dashboard |
| Want a clean slate | Stop the server and delete the `data` folder; the demo lodge is re-created on the next start |

Still stuck? Copy the doctor output and the last ~30 log lines into a chat with Claude.
