# Simu Desk documentation

Simu Desk is an AI phone desk for small lodges and guesthouses, built on Africa's Talking (AT). A guest calls the lodge and talks to the AI in their own language: Swahili and English in Kenya, and English, French and (being tested) Kinyarwanda in Rwanda. The AI books a room and collects a deposit, and the owner gets the details by SMS. If the owner misses a call on their own phone, Simu Desk picks it up.

These guides take you from "the code is on my laptop" to **a published AT Marketplace plugin and a production server**. Guides 1–9 are the original hackathon path; 10–12 put Simu Desk on your own server (any VPS, AWS or Azure). Every step says what you should see when it worked. Before submitting, go through [`marketplace/CHECKLIST.md`](../marketplace/CHECKLIST.md).

| # | Guide | What you get | Time |
|---|---|---|---|
| 1 | [Install the tools](01-install.md) | Bun, cloudflared, Docker on Windows | 15 min |
| 2 | [Accounts and keys](02-accounts-and-keys.md) | Gemini key, AT API key, AT number, SIP phone, USSD sandbox channel | 20–40 min |
| 3 | [Run Simu Desk and connect AT](03-run-and-connect.md) | Server running on a public URL, AT callbacks pointing at it | 15 min |
| 4 | [Verify everything](04-verify.md) | `bun test`, `bun run e2e`, `bun run doctor` all green | 10 min |
| 5 | [First real calls](05-first-calls.md) | A real phone call answered by the AI, booking, M-Pesa, SMS, missed calls, USSD | 30 min |
| 6 | [Publish on the AT Marketplace](06-marketplace.md) | Docker image in the AT registry, plugin submitted (**required to win**) | 45 min |
| 7 | [Demo day runbook](07-demo-day.md) | Checklists, 3-minute demo script, backup plans | read tonight |
| 8 | [Troubleshooting](08-troubleshooting.md) | Symptom → cause → fix | when needed |
| 9 | [Reference](09-reference.md) | Every setting, endpoint, script and file | when needed |
| 10 | [Deploy to production](10-deploy.md) | Your own server with HTTPS and realtime SIP: one command on any Ubuntu VPS | 5 min |
| 11 | [Deploy on AWS](11-deploy-aws.md) | Launch Stack button or one CLI command (CloudFormation) | 7 min |
| 12 | [Deploy on Azure](12-deploy-azure.md) | Deploy to Azure button or one CLI command (ARM) | 7 min |
| 13 | [Voice brains](13-voice-brains.md) | Gemini, OpenAI, ElevenLabs, Vapi or self-hosted; backups, Talk to it, comparison | 10 min |
| 14 | [Cost controls](14-cost-controls.md) | Budgets, per-call and per-caller limits, alerts, kill switch, the Usage page | 6 min |
| 15 | [Operator console](15-operator-console.md) | One sign-in for every install: health, spend, policy, kill switch | 8 min |
| 16 | [Languages](16-languages.md) | Kinyarwanda, French, Swahili, English: routing, statuses, evaluation, native review, adding a language | 15 min |
| 17 | [WhatsApp calls and mobile money](17-whatsapp-and-mobile-money.md) | Guests call from WhatsApp; MTN MoMo and Airtel Money deposits, set up per lodge under Connections | 10 min |
| 18 | [Several AI keys and balances](18-keys-and-balances.md) | Spare Gemini (and other) keys, switching when one runs out, and where to see low or used-up keys and balances | 8 min |
| 19 | [Who gets paid, payment gateways, WhatsApp messages](19-payments-and-whatsapp-chat.md) | Deposits always go to the lodge's own account; IremboPay and Paypack (cards for foreign guests); WhatsApp messages answered in any language | 10 min |
| 20 | [The lodge's own language](20-owner-language.md) | Dashboard, alerts, summaries and USSD in English, French, Swahili or Kinyarwanda | 5 min |
| 21 | [How much AI a lodge needs](21-ai-capacity-and-options.md) | Why a free Gemini key isn't enough, paid keys, spare keys, other brains, and what runs locally | 8 min |
| 22 | [To do, rules and the map pin](22-to-do-and-rules.md) | Call-backs and approvals for the owner, the cancellation policy, what needs the owner's OK, map links in texts | 5 min |
| 23 | [Simulator](23-simulator.md) | Test calls on an on-screen phone, kept out of real records; then one real call | 3 min |

## The road to the finish line

Tick these off in order. The **bold** items block the next ones.

**Tonight (before the hackathon)**
- [ ] **Submit the AT Hackathon Idea Submission Form.** You can't present without it.
- [ ] **Create an account at [marketplace.africastalking.dev](https://marketplace.africastalking.dev)**
- [ ] **Top up the AT wallet** (`lesom_AT`). Calls fail with a zero balance.
- [ ] Get your keys: Gemini, AT API key, AT number, SIP phone ([guide 2](02-accounts-and-keys.md))
- [ ] Fill in `.env` and start the server and tunnel ([guide 3](03-run-and-connect.md))
- [ ] `bun run doctor` shows no ❌ ([guide 4](04-verify.md))
- [ ] Make one real call to your AT number and book a room ([guide 5](05-first-calls.md))
- [ ] Build the Docker image once locally ([guide 6](06-marketplace.md), steps 1–3)
- [ ] Read the [demo day runbook](07-demo-day.md) and record a backup video of a full call

**At the hackathon**
- [ ] Restart the tunnel and server, update the two URLs, run `bun run doctor` ([runbook](07-demo-day.md#t-60-minutes))
- [ ] Push the image to the AT-Container registry and submit the plugin ([guide 6](06-marketplace.md))
- [ ] Demo: live call → booking → M-Pesa → SMS → USSD → missed call picked up
- [ ] In **Manage Plugins**, check the review status and publish

## What's already done for you

- All features are built and tested: 143 unit and integration tests, and 52 end-to-end checks against the real server process.
- **Dashboard phone:** the owner can call any guest back from the browser, from the lodge's own number (Africa's Talking WebRTC).
- **Production deploys:** one command on any Ubuntu server, a Launch Stack template for AWS, and a Deploy to Azure template, all with automatic HTTPS, backups and updates.
- **Realtime AI voice** runs over AT SIP with a SIP phone built into the app, so you don't need FreeSWITCH. If SIP isn't working, calls automatically switch to the turn-based mode.
- **Missed calls:** forwarding from the owner's phone, plus automatic ring-backs.
- **Owner tools:** an owner dashboard and a USSD menu.
- **Integrations:** two-way calendar sync with Booking.com, Airbnb, Google Calendar and most booking tools, so a night is never sold twice.
- **Payments and SMS:** M-Pesa deposits (demo mode or Daraja) and SMS through AT.
- **Gemini models** have automatic fallbacks, in case a model is retired.
- **Marketplace pieces:** the Docker image, the GitHub Actions pipeline to the AT registry, the listing text, the logo and the pricing plans.
- **Voice brains:** Gemini Live, OpenAI Realtime, ElevenLabs, a self-hosted brain, or Vapi, chosen per lodge, with a backup if the first can't answer ([guide 13](13-voice-brains.md)).
- **The receptionist can call:** next to Call back, the owner can have the AI ring the guest from the lodge number. Those calls live on **Calls → Receptionist calls** ([guide 5](05-first-calls.md#56-missed-calls-ai-picks-up-and-rings-back)).
- **Cost controls:** an operator admin panel (`/admin`) and a plain **Usage** page for each lodge owner ([guide 14](14-cost-controls.md)).
- **Operator console:** one sign-in for every install, with health, spend and a kill switch ([guide 15](15-operator-console.md)).
- **Installable dashboard:** the owner dashboard installs on a phone or computer and opens full screen. Bookings and calls are never cached offline.
- **Marketing site:** the public pages in `site/` deploy on their own (Vercel). An installed copy of Simu Desk only serves the dashboard.
- **Languages:** each lodge chooses its country and languages. The receptionist follows the caller, and texts go out in the language they booked in ([guide 16](16-languages.md)).

The only things left need your accounts: keys, the AT dashboard settings, and the Marketplace form.
