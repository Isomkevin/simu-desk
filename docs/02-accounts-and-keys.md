# 2. Accounts and keys

You'll collect these values and paste them into `.env` in [guide 3](03-run-and-connect.md). Keep this list handy:

| `.env` setting | Where it comes from | Required |
|---|---|---|
| `GEMINI_API_KEY` | Google AI Studio | ✅ |
| `AT_USERNAME` | Your AT app username: `lesom_AT` (already filled in) | ✅ |
| `AT_API_KEY` | AT dashboard → Settings → API Key | ✅ |
| `AT_PHONE_NUMBER` | AT dashboard → Voice → Phone numbers | ✅ |
| `SIP_USERNAME`, `SIP_PASSWORD`, `SIP_DOMAIN` | AT dashboard → Voice → SIP phones (2 were allocated to you) | for realtime AI |
| `DEMO_OWNER_PHONE` | Your own mobile number (you play the lodge owner) | ✅ |
| `DASHBOARD_PASSWORD` | Make one up | ✅ |
| `WEBHOOK_SECRET` | Make one up (random string) | recommended |
| `MPESA_*` | Safaricom Daraja (optional; demo mode works without it) | optional |

> **Never** paste keys into chats, slides or commits. `.env` is already in `.gitignore`.

## 2.1 Gemini API key (the AI brain and voice)

1. Go to <https://aistudio.google.com/apikey> and sign in with your Google account.
2. Click **Create API key**, then pick or create a Google Cloud project.
3. Copy the key into `GEMINI_API_KEY`.

Simu Desk uses three kinds of model: a text agent, a voice (TTS) model and a Live (realtime) model. `bun run doctor` checks all three for your key and falls back to other models automatically. If the doctor reports quota or permission errors on the Live or TTS model, enable billing on that Google Cloud project (AI Studio → **Billing**).

## 2.2 Africa's Talking: API key

1. Log in at <https://account.africastalking.com>.
2. Open your **live** app `lesom_AT` (not the sandbox).
3. Go to **Settings → API Key**, enter your password, and click **Generate**.
4. Copy the key straight away into `AT_API_KEY`. AT shows it only once.

> Generating a new key invalidates the old one. If you ever regenerate it, update `.env` and restart the server.

## 2.3 Africa's Talking: wallet

AT's voice team: *"ensure you have a positive wallet balance for successful calls."* Top up from the dashboard (**Billing / Payments → Top up**, by M-Pesa Paybill or card). KES 500–1,000 is plenty for testing and the demo. `bun run doctor` shows your balance.

## 2.4 Africa's Talking: your voice number

AT mapped a test voice number to `lesom_AT` for two weeks.

1. Go to **Voice → Phone numbers**.
2. Copy the number in international format (`+2547…` / `+2541…` / `+25420…`) into `AT_PHONE_NUMBER`.

> This number is for the hackathon only. AT was clear that it is **not** a commercial line. Using it with real guests needs commercial onboarding and KYC afterwards.

## 2.5 Africa's Talking: SIP phone (realtime AI conversation)

Two SIP phones were allocated to your account. Simu Desk logs in as one of them. That's what makes the conversation fully realtime: the guest can interrupt it, with no turn delays.

1. Go to **Voice**, and find **SIP phones** (sometimes listed with the phone numbers).
2. For one SIP phone, copy:
   - **Username / SIP address**, e.g. `agent1.lesom_AT@ke.sip.africastalking.com`. Paste the **whole address** into `SIP_USERNAME`. The part after `@` becomes the domain automatically.
   - **Password** → `SIP_PASSWORD`
   - If the dashboard shows a different SIP **server/domain**, put it in `SIP_DOMAIN`.
3. Can't see the credentials? Reply on the AT email thread (Maggy Nyokabi, voice@africastalking.com) and ask for the *username, password and SIP server* of the two SIP phones allocated to `lesom_AT`.

**Optional sanity check:** install **Zoiper** on your phone or PC and register with the same credentials. If Zoiper registers, the credentials are right. Then remove the account from Zoiper, otherwise it competes with Simu Desk for incoming calls.

No SIP credentials yet? Simu Desk still works. Calls use the turn-based AI voice (the AI listens, then answers). You can add SIP later.

## 2.6 Africa's Talking: USSD for the owner menu (sandbox)

A live USSD code costs money and takes time to get. For the demo, use AT's **sandbox** USSD with the online phone simulator:

1. In the AT dashboard, switch to the **Sandbox** app (top-left app switcher → *Go to sandbox app*).
2. Go to **USSD → Create channel** and pick a free code, e.g. `*384*1234#`.
3. For the **callback URL**, use the USSD link from Simu Desk's **Settings → Links for your phone provider**. You'll have it after [guide 3](03-run-and-connect.md).
4. Put the same code in `.env` as `AT_USSD_CODE`. It's only used for display.

You'll test it at <https://simulator.africastalking.com> using the **owner's phone number** (`DEMO_OWNER_PHONE`). The USSD menu only answers the registered owner's number.

## 2.7 M-Pesa deposits (optional)

The default is `MPESA_MODE=demo`. The deposit request is simulated and confirmed after about 6 seconds, and it shows as **demo paid** on the dashboard and in the SMS. This is the safest choice for a stage demo.

For a real STK push prompt:

1. Create an account at <https://developer.safaricom.co.ke>, then **My Apps → Add a new app**, ticking *Lipa Na M-Pesa Sandbox*.
2. Copy **Consumer Key** and **Consumer Secret** into `MPESA_CONSUMER_KEY` and `MPESA_CONSUMER_SECRET`.
3. Copy the sandbox **Passkey** (Daraja → APIs → *M-Pesa Express* simulator) into `MPESA_PASSKEY`. Keep `MPESA_SHORTCODE=174379`.
4. Set `MPESA_MODE=daraja` and `MPESA_ENV=sandbox`.

✅ **Done when:** you have values for every ✅ row in the table at the top.

Next: [3. Run Simu Desk and connect AT →](03-run-and-connect.md)
