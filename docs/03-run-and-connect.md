# 3. Run Simu Desk and connect Africa's Talking

You'll use **two PowerShell windows**: one for the tunnel and one for the server. Keep both open the whole time.

## 3.1 Open the project

```powershell
cd C:\Users\Administrator\Desktop\project_N_Ideas\Simu_Desk
code .env
```

`.env` already exists with `AT_USERNAME=lesom_AT`. If it ever goes missing, run `copy .env.example .env`.

## 3.2 Fill in `.env`

Fill in these lines with the values from [guide 2](02-accounts-and-keys.md) and leave everything else as it is:

```ini
GEMINI_API_KEY=...
AT_USERNAME=lesom_AT
AT_API_KEY=...
AT_PHONE_NUMBER=+2547XXXXXXXX
DEMO_OWNER_PHONE=+2547XXXXXXXX
DASHBOARD_PASSWORD=pick-a-strong-one
WEBHOOK_SECRET=paste-a-random-string
SIP_USERNAME=agent1.lesom_AT@ke.sip.africastalking.com
SIP_PASSWORD=...
```

To make a random `WEBHOOK_SECRET`:

```powershell
[guid]::NewGuid().ToString("N")
```

> `DEMO_OWNER_PHONE` and `AT_PHONE_NUMBER` are only used to create the demo lodge on first start. If the database already exists (`data\simu-desk.sqlite`), change them in the dashboard under **Settings → Lodge details** instead. You can also delete the `data` folder to start fresh.

`PUBLIC_BASE_URL` comes from the next step.

## 3.3 Start the public tunnel

### The easy way: one command

Double-click **`tunnel.cmd`** in the project folder, or run this in PowerShell:

```powershell
bun run tunnel
```

It starts cloudflared, reads the public `https://…trycloudflare.com` address, starts Simu Desk with `PUBLIC_BASE_URL` set to it (you don't edit `.env`), checks the address answers from the internet, and prints the exact URLs for step 3.5 with your `WEBHOOK_SECRET` already in them. They are also saved to `data\public-urls.txt`. Keep the window open; **Ctrl+C** stops both. If you use this, skip 3.4: the server is already running.

To keep the **same address every run** (paste into Africa's Talking once, never again), use ngrok's free static domain:

1. Sign in at **dashboard.ngrok.com** (free). Copy your **authtoken** (Getting Started → Your Authtoken), and open **Domains** to see or claim your free static domain, e.g. `kijani-desk.ngrok-free.app`.
2. In PowerShell, once:
   ```powershell
   winget install ngrok.ngrok
   ngrok config add-authtoken <your authtoken>
   ```
   Close and reopen PowerShell.
3. Add the domain to `.env`:
   ```ini
   NGROK_DOMAIN=kijani-desk.ngrok-free.app
   ```
4. Double-click **`tunnel.cmd`**. With `NGROK_DOMAIN` set it uses ngrok automatically and prints the same callback URLs every time.

People opening the dashboard in a browser see ngrok's one-time "You are about to visit" notice; Africa's Talking's callbacks don't, because they aren't browsers. If you own a domain on Cloudflare, a named tunnel works too: set `TUNNEL_TOKEN` and `PUBLIC_BASE_URL=https://desk.yourdomain.com`, then `bun run tunnel`.

Realtime voice over SIP doesn't need the tunnel: the built-in SIP phone connects out to Africa's Talking by itself.

### The manual way: two windows

In **PowerShell window 1**:

```powershell
cloudflared tunnel --url http://localhost:3000
```

After a few seconds it prints a box with an address like `https://quiet-lake-1234.trycloudflare.com`. Copy it into `.env`:

```ini
PUBLIC_BASE_URL=https://quiet-lake-1234.trycloudflare.com
```

Leave this window running.

> ⚠️ A quick tunnel gets a **new address every time you restart it**. Each time, update `PUBLIC_BASE_URL`, restart the server, and re-paste the callback URLs from step 3.5. To avoid this, use an ngrok static domain: `ngrok http --url=<your-static-domain> 3000`.

## 3.4 Start Simu Desk

In **PowerShell window 2**:

```powershell
cd C:\Users\Administrator\Desktop\project_N_Ideas\Simu_Desk
bun run dev
```

The first time, **Windows Defender Firewall** asks about `bun.exe`. Tick **both Private and Public networks** and click **Allow access**. Without this, incoming SIP and call audio are blocked.

Read the log. You want to see:

```
Simu Desk listening on :3000 — dashboard https://…trycloudflare.com/dashboard (user "owner")
SIP: UA on udp/…, registering agent1.lesom_AT@ke.sip.africastalking.com …
SIP: public address is …:… (NAT) — updating Contact
SIP: ✅ registered agent1.lesom_AT@ke.sip.africastalking.com (expires …s)
```

No `✅ registered` line? Go to [Troubleshooting → SIP](08-troubleshooting.md#sip-phone-does-not-register). Calls still work in turn-based mode meanwhile.

`bun run dev` restarts automatically when code changes. `.env` changes need a manual restart: press **Ctrl+C**, then run `bun run dev` again.

## 3.5 Point Africa's Talking at Simu Desk

1. Open **<http://localhost:3000/dashboard>**. Log in with user `owner` and your `DASHBOARD_PASSWORD`. On the public HTTPS address you can install the dashboard like an app: **Settings → Install the app** on Android, Chrome or Edge, or Safari → Share → **Add to Home Screen** on iPhone. It opens full screen. Bookings, calls and guest details are never stored for offline use.
2. Open **Go-live checklist** (in the sidebar). It shows ✅ for each essential that is in place: public address, Africa's Talking key, Gemini and the realtime AI voice. The exact URLs to paste, with your webhook secret already included, are under **Settings → Links for your phone provider**.
3. **Voice callback**: in the AT dashboard (live app `lesom_AT`), go to **Voice → Phone numbers**, find your number, then open **Actions → … → Callback URL**. Paste the **Voice callback URL** (`https://…/voice/africastalking?key=…`) and save.
4. **Events URL** (optional, same place): paste the **Voice events URL**.
5. **USSD** (sandbox app): **USSD → your channel → Callback URL**. Paste the **USSD callback URL** (`https://…/ussd?key=…`).
6. M-Pesa needs nothing here. The callback URL is sent with every STK push.

## 3.6 Make the lodge yours (optional, good for the pitch)

These dashboard pages control everything the AI knows and does:
- **Settings → Lodge details**: name, location, the Simu Desk number and the owner phone (which gets SMS, USSD access and transfers). **Settings → Links for your phone provider** has the URLs to paste into Africa's Talking, each with a Copy button.
- **Rooms & rates**: room types with name, description, sleeps, price per night and how many rooms, plus the deposit %.
- **What it knows**: description, directions, check-in times and the answers to common guest questions (breakfast, parking, pets, activities…). The AI only answers from these, and the page shows how complete they are and the exact briefing the AI reads.
- **Receptionist**: on/off, numbers, the greetings callers hear, and **Missed calls** (forwarding settings and codes, see [guide 5](05-first-calls.md#56-missed-calls-ai-picks-up-and-rings-back)).
- **Languages**: which languages the receptionist answers in, which one greets first, and the country. Kenya starts on Swahili and English. See [guide 16](16-languages.md).

✅ **Done when:** the **Go-live checklist** shows every essential step ticked (the "Point your number at Simu Desk" step ticks after the first real call).

Next: [4. Verify everything →](04-verify.md)
