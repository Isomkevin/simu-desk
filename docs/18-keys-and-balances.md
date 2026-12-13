# 18 · Several AI keys, running out, and balances

A single Gemini key can run out of its daily quota in a busy day (a free key in about one or two calls: see
[guide 21](21-ai-capacity-and-options.md)). Simu Desk can hold several keys and move calls
to the next one when one runs out, with the owner or operator kept in control. It also shows every key and
balance that is running low or used up.

## Adding keys

| Whose key | Where | Used for |
|---|---|---|
| The server's Gemini keys | `GEMINI_API_KEY`, `GEMINI_API_KEYS` (comma-separated), or **Admin → Keys and balances → Add a Gemini key** | Summaries, the turn-by-turn flow, Kinyarwanda and other cascade calls, speech, and the voice of every lodge without its own brain |
| A lodge's own keys | **Connections → Voice brain** (the owner adds as many as they like: several Gemini keys, OpenAI, ElevenLabs, self-hosted, Vapi) | That lodge's calls, in the order the owner sets |

Keys from different Google projects have separate quotas; several keys in the same project share one.
Keys are stored encrypted (`SECRET_KEY`) and only ever shown masked.

## What "used up" means

Simu Desk reads each provider's own answer:

* **Used up**: a daily quota or the credits ran out (Gemini `RESOURCE_EXHAUSTED … PerDay`, OpenAI
  `insufficient_quota`, ElevenLabs `quota_exceeded`, HTTP 402). The key is skipped until its quota resets:
  Gemini at midnight in California (10:00 or 11:00 in East Africa), others are tried again after 6 hours.
* **Busy**: a per-minute rate limit. The next key is used for about 20 seconds.
* **Refused**: a wrong, revoked or expired key. Tried again after an hour, or straight away once the owner saves
  a new key or a test passes.

"Try again now" in the admin panel clears a state by hand.

## Switching when a key runs out

Each list of keys has a main key (the first). When it runs out, calls move to the **nearest** working key: another
key from the same provider first, then the others in order.

* **Switch automatically** (default): calls move straight away, including a call that's in progress (the next
  brain gets the conversation so far and carries on). A pop-up tells the owner (for the lodge's own keys) or the
  operator (for the server's keys), with **Cancel switch**. Cancelling stops that key being used while the main
  key is out; the next nearest key, if any, is offered instead, otherwise calls go to the owner or become
  messages.
* **Ask first**: nothing switches until the pop-up's **Switch** is pressed. Meanwhile calls go to the owner
  (forwarded) or become messages, and a call whose key runs out mid-call ends with an SMS asking the owner to
  call the guest back.

The operator sets this in **Admin → Keys and balances**, for the whole server and, if needed, per lodge ("Like
the server", "Switch automatically", "Ask first"). When the main key is back, calls return to it and the old
notices close, so the next run-out asks afresh.

## Seeing what's low or used up

* **Admin → Keys and balances**: every server key and every lodge's own keys with their state, uses today (and
  the daily limit if you set one), when each last worked, the Africa's Talking credit, ElevenLabs characters,
  and the recent switches.
* **Operator console**: each install reports its used-up, refused and low keys and its Africa's Talking credit
  (labels and states only, never keys). An install shows **Key used up**, **AT credit empty**, **Key running
  low** or **AT credit low**.
* **Owner dashboard**: Today lists the lodge's own keys that are used up or running low, Connections → Voice
  brain marks them, and the owner gets one SMS when one of their keys runs out or is refused (at most twice a
  day per key).

### Balances that can be read

| | How | Low when |
|---|---|---|
| Africa's Talking | `GET /version1/user` every 15 minutes | Below `AT_LOW_BALANCE` (default 200), empty at 0 |
| ElevenLabs | `GET /v1/user/subscription` every 15 minutes | 80% of the period's characters used, empty at 100% |
| Gemini, OpenAI | No balance API for a key: learnt from their answers | Optional daily request limit per key (`GEMINI_DAILY_LIMIT`, or per key in the admin panel): low at 80% |

**Check balances now** in the admin panel refreshes straight away.
