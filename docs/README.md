# Simu Desk documentation

Simu Desk is an AI phone desk for small lodges and guesthouses, built on Africa's Talking (AT). A guest calls the lodge and talks to the AI in Swahili or English. The AI books a room and collects an M-Pesa deposit, and the owner gets the details by SMS. If the owner misses a call on their own phone, Simu Desk picks it up.

These guides take you from "the code is on my laptop" to **a live demo on stage and a published AT Marketplace plugin**. Do them in order. Every step says what you should see when it worked.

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

- All features are built and tested: 32 unit/integration tests and 43 end-to-end checks against the real server process.
- **Realtime AI voice** runs over AT SIP with a SIP phone built into the app, so you don't need FreeSWITCH. If SIP isn't working, calls automatically switch to the turn-based mode.
- **Missed calls:** forwarding from the owner's phone, plus automatic ring-backs.
- **Owner tools:** an owner dashboard and a USSD menu.
- **Integrations:** two-way calendar sync with Booking.com, Airbnb, Google Calendar and most booking tools, so a night is never sold twice.
- **Payments and SMS:** M-Pesa deposits (demo mode or Daraja) and SMS through AT.
- **Gemini models** have automatic fallbacks, in case a model is retired.
- **Marketplace pieces:** the Docker image, the GitHub Actions pipeline to the AT registry, the listing text, the logo and the pricing plans.

The only things left need your accounts: keys, the AT dashboard settings, and the Marketplace form.
