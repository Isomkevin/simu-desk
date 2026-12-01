# 13 · Voice brains: Gemini, OpenAI, ElevenLabs, Vapi or your own

The **voice brain** is the AI that talks to callers on realtime calls (the built-in SIP phone and media
streams). Simu Desk keeps everything else: the lodge's prompt, the rooms and prices, the booking rules,
M-Pesa deposits, texts to the guest and owner, transcripts, ring-backs. So you can swap the brain without
changing how bookings work.

| Brain | How it connects | Good for |
|---|---|---|
| **Google Gemini Live** | Simu Desk streams the call audio to Gemini | The default. Native audio, Swahili and English |
| **OpenAI Realtime** | Simu Desk streams to OpenAI (`gpt-realtime`) | Strong tool calling, natural voices |
| **ElevenLabs Agents** | Simu Desk streams to an agent in your ElevenLabs account | ElevenLabs voices (including cloned ones) and turn-taking |
| **Self-hosted** | Simu Desk streams to your own server (`deploy/voice-local`) | Data stays on your hardware; no per-minute AI bill |
| **Vapi** | Vapi takes the **whole call** over SIP and calls Simu Desk's booking tools | Vapi's tooling, analytics and model/voice choice |

Each lodge picks its own under **Connections → Voice brain** (keys are encrypted in the database). A lodge
that hasn't connected one uses the server defaults from `VOICE_BRAINS` (default `gemini`).

## Order and backup

Brains are tried top to bottom. If one can't answer (wrong key, provider down, out of credit), the next one
takes the call within `VOICE_CONNECT_TIMEOUT_MS` (8 s); the caller hears nothing worse than a short pause.
Use the arrows to reorder; **Switch off** keeps a brain connected but unused.

**Backup provider for the whole server.** Lodges that haven't connected their own brain use `VOICE_BRAINS`.
Set `VOICE_BRAINS=gemini,openai` (with `OPENAI_API_KEY`) and every call has a second provider if Gemini Live is
down or out of quota. Behind all brains sits the turn-by-turn cascade (`CASCADE_BACKUP`, on by default): if no
brain can start, the cascade answers instead of the call being dropped. It can also take over mid-call if a key
runs out, carrying on from what was already said.

**Call voice: Standard or Economy** (same panel). *Standard* (default) starts every call on the speech-to-speech
brain: it listens while it talks, so guests can interrupt like on a normal call. *Economy* starts on the cascade
(listen → think → speak), which costs less AI per minute but leaves a short pause between
turns; the brains stay behind it as backups. Simu Desk never switches a call between the two to save money mid-call:
a different voice and rhythm halfway through sounds broken to the guest.

Each row shows whether its last test worked and, for the last 30 days of real calls: how many it answered,
how many were booked, how quickly it started talking, and how many booking steps (tool calls) worked.

## Talk to it

**Talk to it** opens your microphone in the browser and connects you to that brain exactly as a caller
would be: same prompt, same tools. Holds and bookings you make are real; cancel them afterwards. Vapi can't
be tried this way because it only takes phone calls: ring your number instead.

## Connecting each one

**Gemini.** Paste a key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey). Model and
voice are optional.

**OpenAI.** Paste a key from [platform.openai.com/api-keys](https://platform.openai.com/api-keys). Model
defaults to `gpt-realtime`, voice to `marin`.

**ElevenLabs.** Paste an API key with Agents (Conversational AI) access. Leave *Existing agent ID* empty and
Simu Desk creates an agent in your account with the nine booking tools as client tools and prompt, first
message and language overrides switched on; every call then gets this lodge's live prompt. To reuse an agent
you built yourself, give its ID and switch those overrides on in its Security tab.

**Self-hosted.** Give the WebSocket address of your voice sidecar, for example `ws://127.0.0.1:8765`, and its
token if you set one. See below.

**Vapi.** Needs the built-in SIP phone and a public address (open the dashboard through your domain, not
`localhost`). Paste your Vapi **private** API key; Simu Desk creates a SIP number in your Vapi account
(`sip:simudesk-<lodge>-…@sip.vapi.ai`) whose webhooks point back to this server with a per-lodge key. Optional:
region `eu`, a model as `provider/model` (e.g. `openai/gpt-4o`) and a voice as `provider/voiceId`.

How a Vapi call runs:

```
guest ─► AT number ─► Simu Desk SIP phone ══ audio relay ══► Vapi SIP number
                                                               │
         Simu Desk ◄── assistant-request (today's prompt, greeting, tools)
                   ◄── tool-calls (check_availability, hold_booking … same engine)
                   ◄── end-of-call-report (transcript, summary → owner SMS, ring-back if needed)
```

If Vapi doesn't answer within 20 s (or is busy), the next brain in the list takes the call.

## Other voice platforms (Retell, Bland, your own agent)

**Connections → Booking tools for other voice platforms** gives an OpenAPI description and a key:

```
GET  /api/tools/<lodge>/openapi.json
POST /api/tools/<lodge>/check_availability
     Authorization: Bearer sdt_…
     {"args": {"check_in": "2026-12-04", "check_out": "2026-12-06", "guests": 2}, "call_id": "abc", "caller": "+2547…"}
```

Calls with the same `call_id` share one call record, so a hold made by `hold_booking` is what
`confirm_booking` confirms. Errors come back as `{"error": "...", "code": "..."}`.

## Self-hosted brain (`deploy/voice-local`)

A small Python service that speaks the part of the OpenAI Realtime protocol Simu Desk uses, built from three
OpenAI-compatible services you run yourself:

- **Speech to text:** [speaches](https://speaches.ai) (faster-whisper). Whisper understands Swahili and English.
- **Language model:** Ollama or vLLM with a model that calls tools well (default `qwen2.5:7b-instruct`).
- **Text to speech:** speaches (Kokoro or Piper voices).

On a server with an NVIDIA GPU and the deploy kit:

```bash
cd /opt/simu-desk/deploy
docker compose --profile voice-gpu up -d
./voice-local/pull-models.sh          # downloads the speech and language models once
```

Then **Connections → Voice brain → Self-hosted**, address `ws://127.0.0.1:8765`.

Things to check before you rely on it:

- **Swahili voice.** Kokoro's voices are English-first. Try **Talk to it** in Swahili; if it sounds wrong,
  pick a Piper Swahili voice in speaches (`TTS_MODEL`, `TTS_VOICE`) or keep a cloud brain first for
  Swahili-heavy lodges.
- **Speed.** Each reply waits for the caller to pause (`SILENCE_MS`, 600 ms), then runs speech to text,
  the model and speech in turn, so expect a longer pause than the cloud brains. Run the comparison below to
  measure it on your hardware.
- **Tool calling.** Small models sometimes skip a booking step. The comparison's *Steps worked* column shows it.

Settings (environment of the `voice-local` service): `STT_URL`, `STT_MODEL`, `STT_LANGUAGE`, `LLM_URL`,
`LLM_MODEL`, `LLM_API_KEY`, `TTS_URL`, `TTS_MODEL`, `TTS_VOICE`, `VAD_THRESHOLD` (700), `SILENCE_MS` (600),
`MIN_SPEECH_MS` (200), `LOCAL_VOICE_TOKEN`, `PORT` (8765).

## Which brain is best for my lodge?

**Compare brains** (or `bun run brain-test` on the server) rings every connected brain with the same
practice calls: an English booking, a Swahili booking, and a Sheng/English question about price and
directions. It runs on a copy of your data, so no real bookings, texts or M-Pesa prompts are made.

| Column | Meaning |
|---|---|
| Booked | Share of booking calls that ended with a confirmed booking |
| First words | Time from the call connecting to the receptionist's first sound |
| Replies in | Time from the caller finishing a sentence to the receptionist starting to answer |
| Steps worked | Booking tool calls that succeeded |

With a Gemini key on the server the practice caller **speaks** (phone-quality audio), which also tests how
well each brain hears; without one it types its lines (marked *text*), which tests reasoning and tools only.

```bash
bun run brain-test --brains conn:2,env:gemini --scenarios book-sw --runs 3
docker compose exec app bun scripts/brain-test.ts      # inside the deploy kit
```

## Security notes

- Brain keys are encrypted with AES-256-GCM using `SECRET_KEY` (the deploy kit generates one into
  `deploy/.env`), or else a key generated in `data/.secret-key`. Keep it with your backups; without it,
  owners have to paste their keys again.
- Vapi webhooks are refused without the lodge's key; Tool API calls without its bearer key.
- The dashboard never shows a stored key, only its first and last characters.
