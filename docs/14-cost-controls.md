# 14 · Cost controls: budgets, limits and the kill switch

Simu Desk spends money on every call: AI minutes, AI replies, spoken clips, SMS and Africa's Talking phone
minutes. These controls make sure no single call, caller or lodge can run up a surprise bill.

## What is counted

Every cost is written to a ledger (`usage_events`) with the lodge, the call and the amount in KES.

| Cost | How it's counted |
|---|---|
| Realtime AI voice (Gemini, OpenAI, ElevenLabs, self-hosted) | Connected minutes × the brain's rate |
| Vapi | The cost Vapi reports at the end of the call, else minutes × rate |
| AI replies and call summaries (turn-by-turn calls) | Tokens reported by Gemini × the text rates |
| Spoken replies (text-to-speech) | Characters, only the first time a phrase is made (repeats are cached) |
| SMS | Segments of 160 characters × the SMS rate |
| Phone minutes, including ring-backs | **The real cost Africa's Talking reports** when the call ends, else minutes × an estimate |
| Talk to it | Counted as *Tests* |

AI providers bill in US dollars and change their prices, so the AI rates are **estimates**. Set your real
ones with `COST_PRICES` (only the keys you want to change):

```
COST_PRICES={"usdToKes":129,"voiceUsdPerMin":{"gemini":0.03,"openai":0.18,"elevenlabs":0.10},"smsKes":0.8}
```

The **Spend** page shows the rates in use. Each call's page shows what that call cost.

## The Spend page (per lodge)

- **This month and today** against the budgets, with the last 30 days day by day.
- **Where it goes**: AI voice, AI replies, speech, SMS, phone minutes, tests.
- **Most expensive calls** this month, linked to their transcripts.
- **Limits** (below).

## Limits each lodge sets

| Limit | Default | What happens |
|---|---|---|
| Monthly AI budget | none | SMS to the owner at 50 %, 80 % and 100 % (once each per month) |
| Daily AI budget | none | SMS at 100 %; stops one busy or abused day from using the whole month |
| When the budget runs out | basic voice flow | **Basic**: turn-by-turn calls (cheaper, still books). **Message**: the caller hears a short message and the owner gets an SMS. **Forward**: the call rings the owner. **Alert only**: keep answering with the AI |
| Longest call | 10 min | Two minutes before the end (or at 80 %) the receptionist is told to wrap up: confirm what's ready and offer to text the rest. At the limit it says goodbye; 15 s later the line is closed |
| Calls per number per day | 8 | Further calls from that number hear a short message. The owner isn't texted for these, so a repeat caller can't run up SMS either |
| AI calls at the same time | 3 | Extra callers ring the owner (or leave a message if the owner's phone forwards to Simu Desk) |
| Blocked numbers | none | Calls are rejected before any AI or SMS is used |

Built in for every call:

- **Silent line**: if nobody speaks for 25 s the receptionist asks once whether the guest is still there;
  after 60 s without the guest saying anything the call ends.
- **Booking steps**: a call can make at most `MAX_TOOL_CALLS_PER_CALL` (30) tool calls, so a confused model
  can't loop. After that the receptionist is told to hand over to the owner and say goodbye.
- **Ring-backs** (automatic calls back to guests who hung up): one per number per day, none once the budget
  is used up (unless the lodge chose *Alert only*), and never for calls the limits turned away.

## Operator controls (environment)

Whoever runs the server can set limits no lodge can loosen:

| Variable | Effect |
|---|---|
| `AI_KILL_SWITCH=1` | No AI on any call. Calls ring the owner, or the caller leaves a message. Use it during an incident or a billing surprise |
| `SERVER_BUDGET_MONTH_KES` | Total monthly AI spend across all lodges. When it's used up, every lodge falls back as if its own budget ran out |
| `MAX_CALL_MINUTES_CEILING` (20) | Upper bound for "Longest call" |
| `MAX_TOOL_CALLS_PER_CALL` (30) | Booking steps per call |
| `COST_PRICES` | Your real rates |

Restart Simu Desk after changing these (`docker compose up -d` in the deploy kit).

## Good starting points

- A small lodge on Gemini: monthly budget KES 3,000, daily KES 300, longest call 8 minutes, 5 calls per
  number per day, 2 AI calls at a time, *Basic* when the budget runs out.
- On OpenAI or ElevenLabs (roughly 3 to 6 times Gemini's per-minute rate with the built-in estimates), raise
  the budget or keep Gemini as the brain that answers first and the pricier one as backup.

## Notes

- Comparison runs (`bun run brain-test`) happen on a copy of the database, so their AI costs don't appear on
  the Spend page; they do appear on your provider's bill.
- Budgets use the lodge's time zone (`TZ_PROPERTY`, default Africa/Nairobi) for "today" and "this month".
- Spend includes tests, because they cost real money.
