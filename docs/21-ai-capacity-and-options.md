# 21 · How much AI a lodge needs, and every way to supply it

Simu Desk runs on a Google Gemini key out of the box. **A free Gemini key is enough to try Simu Desk, not to run a
lodge.** This guide explains why, then lists every option: paid Gemini, spare keys, other cloud brains, and what
can run on your own machines.

## Why the free tier runs out

Google's free tier allows a small number of requests per day for each model, counted per Google Cloud project
(not per key), and resets at midnight Pacific time (10:00 or 11:00 in East Africa). The exact numbers change and
differ by model; your project's live limits are at <https://aistudio.google.com/rate-limit>.

A single conversation makes many requests, because each step is one request:

| What happens | Requests (roughly) |
|---|---|
| Each thing the guest says | 1 |
| Each tool the receptionist uses (check rooms, hold, confirm, look up, text details…) | 1 more each |
| A booking call from start to finish | 8–15 |
| The summary texted to the owner after the call | 1 |
| Live call screens (Burn the Chat desk and guest screens) | 1 per screen update |
| Co-Pilot (each thing staff ask it to do) | 2–4 |

So a free key covers **one or two calls a day**. In testing on 13 December 2026, one free key used up the daily
quota of both Flash models in about an hour, and `gemini-3.6-flash` reported a free limit of **20 requests a
day**. After that, every call gets "Sorry, I'm having trouble on my side" until the quota resets.

## The options

| Option | What you do | Good for | Watch out for |
|---|---|---|---|
| **1. Paid Gemini key** (recommended) | In [AI Studio](https://aistudio.google.com), link a billing account to the key's project. Same key, same settings | Every lodge in production | Pay per use. Set a budget in Google Cloud *and* in Simu Desk ([Cost controls](14-cost-controls.md)) |
| **2. Spare keys** | Add more keys: `GEMINI_API_KEYS=key1,key2` or **Admin → Keys and balances** ([guide 18](18-keys-and-balances.md)). Calls move to the next key when one runs out | A backup for the paid key; demos | Keys in the same Google project share one quota. Each must come from a **different project** to add capacity. Google's terms apply to how you use free projects |
| **3. The lodge's own key** | The owner adds their own key under **Connections → Voice brain** | Lodges that want to pay Google directly | The owner sees and manages their own bill |
| **4. A cheaper or roomier model** | `GEMINI_AGENT_MODEL`, `GEMINI_AGENT_FALLBACKS`, `GEMINI_UTILITY_MODEL` ([reference](09-reference.md)) | Lowering cost per call | Smaller models make more booking mistakes. Check with **Compare brains** before switching |
| **5. Another cloud brain for phone calls** | OpenAI Realtime, ElevenLabs Agents or Vapi under **Connections → Voice brain** ([guide 13](13-voice-brains.md)) | Natural-voice phone calls when Gemini is short | Only covers realtime phone calls. Everything in the table below marked *Gemini only* still needs a Gemini key |
| **6. Run it on your own machines** | See below | Privacy; no per-request bill; offline | Needs a capable server (a GPU for the language model); Swahili and Kinyarwanda quality must be checked |

### A rough cost for option 1

A booking call is roughly 40–60 thousand input tokens (the receptionist re-reads its briefing on every step) and
2–3 thousand output tokens. At Flash-model paid prices that works out to **a few US cents per call**. This is an
estimate: check current prices at <https://ai.google.dev/gemini-api/docs/pricing>, and see real per-call costs on
the **Usage** page once calls come in. Listening to audio (speech to text) is the other cost; running speech to
text locally (below) removes it.

## What runs where

| Part of Simu Desk | Cloud | Local today |
|---|---|---|
| Speech to text (calls, Co-Pilot transcript) | Gemini | **Yes**: a local Whisper server (`STT_URL`, the `speech-cpu` profile) or Whisper in the browser ([speech-local](../deploy/speech-local/README.md)) |
| Phone calls with natural voice (realtime) | Gemini Live, OpenAI Realtime, ElevenLabs, Vapi | **Yes**: the self-hosted brain (`deploy/voice-local`: Whisper + Ollama + Kokoro/Piper, [guide 13](13-voice-brains.md#self-hosted-brain-deploy-voice-local)) |
| Step-by-step phone calls (press 1 to confirm) | Gemini only | Not yet |
| WhatsApp messages | Gemini only | Not yet |
| Co-Pilot, Live call screens, Try it out | Gemini only | Not yet |
| Call summaries and translations for the owner | Gemini only | Not yet |
| Text to speech | Gemini TTS, ElevenLabs | **Yes**, inside the self-hosted brain |

"Not yet" means those parts speak Gemini's API directly. Making them run locally means adding an
OpenAI-compatible model path (the same kind `deploy/voice-local` already uses, pointed at Ollama or vLLM) beside
the Gemini client. Until then, a fully offline lodge can use the self-hosted brain for phone calls, local speech to
text for everything that listens, and a small paid Gemini allowance for the rest.

### Local hardware, roughly

| What | Runs on | Notes |
|---|---|---|
| Whisper speech to text (`base`/`small`) | CPU, 4+ cores | A few seconds per utterance; `speaches` in the `speech-cpu` profile |
| Whisper in the browser | The owner's laptop or phone | One-time download in **Settings**; WebGPU if available |
| Language model for the self-hosted brain (`qwen2.5:7b-instruct`) | NVIDIA GPU, 8 GB+ memory | Slower replies than cloud brains; small models sometimes skip a booking step |

Before relying on any local part, run **Compare brains** (or `bun run brain-test`) on the lodge's own practice
calls and listen to a Swahili and a Kinyarwanda call.

## What we recommend

1. **Production:** one paid Gemini key in its own Google project, with a Google budget alert and a Simu Desk
   monthly budget. Add a second key from another project as a backup so a bad day doesn't stop calls.
2. **Lower the bill:** run speech to text locally (option 6) so audio isn't sent to Gemini for transcription.
3. **Privacy-first lodges with a GPU:** put the self-hosted brain first for phone calls and keep Gemini as the
   backup brain.
4. **Demos and hackathons:** spare keys from separate projects, and avoid running long test sessions on the same
   day as a live demo.
