# 16 · Languages

Simu Desk answers guests in their own language. Kenyan lodges get Swahili and English, which are proven on
live calls. Rwandan lodges get English and French, with **Kinyarwanda** as an opt-in test language until it has
been measured on phone audio and approved by native speakers. Booking logic, prices, tools and texts are the
same in every language: language is an interaction layer on top of the system.

On WhatsApp, written messages are answered in any language the guest writes in
([19](19-payments-and-whatsapp-chat.md#3-whatsapp-messages-in-any-language)). The language the lodge's own people
see (dashboard, alerts, USSD) is separate: [20](20-owner-language.md).

- [What lodge owners see](#what-lodge-owners-see)
- [How a call handles language](#how-a-call-handles-language)
- [Routing: which service hears, thinks and speaks](#routing)
- [Provider assessment (November 2026)](#provider-assessment)
- [Statuses: how Simu Desk decides what it can claim](#statuses)
- [Kinyarwanda: status and the path to production](#kinyarwanda)
- [Evaluation and native-speaker review](#evaluation)
- [Cost and latency](#cost-and-latency)
- [Adding a language](#adding-a-language)
- [Known limitations](#known-limitations)
- [Settings reference](#settings-reference)

## What lodge owners see

**Languages** (in the menu, under Receptionist):

- **Languages your receptionist speaks.** Tick the languages and choose which one *greets first*. Each
  language has a plain status: *Ready*, *Works, still being checked*, *Being tested* or *Not available yet*.
  Turning on a language that's being tested shows a reminder to check the call summaries.
- **Ask callers to choose a language.** *Only when it's not clear* (default) offers a keypad menu after two
  unclear turns. *Always* plays "For Kinyarwanda press 1, for English press 2…" before the greeting, each line
  in its own language. *Never* turns the menu off.
- **Greetings.** The lodge's own greeting per language. Without one, callers hear the first language's
  greeting plus a short hello in the second ("Muraho! Murakaza neza kuri … Nabafasha iki? Hello and welcome.
  How can I help you today?"). *Hear it* plays the phone voice.
- **Names and pronunciation.** Lodge, rooms, places and staff names, with how to say them. They go into the
  receptionist's instructions and bias speech recognition.
- **Try a language.** Pick a language and a sample question (or type one) to get a real answer with the
  lodge's own rooms and rates, plus the phone voice. Holds are released at once and no texts are sent.
- **Country and payments.** The country sets the currency and how deposits work. In Kenya, guests with a
  Kenyan number get an M-Pesa prompt during the call. Elsewhere, guests get a text with the amount and the
  owner collects it by MTN MoMo or Airtel Money. Simu Desk doesn't pretend to push a payment it can't push.

Call records show the languages the guest used, and the owner's SMS summary says "(in Kinyarwanda)" when the
guest didn't speak English.

## How a call handles language

Every call has a **language manager** (`src/lang/state.ts`):

1. It starts in the lodge's first language and greets in the first two.
2. Each guest turn is identified by a built-in detector (`src/lang/detect.ts`), which uses lexicons and spelling
   cues tuned to tell Kinyarwanda from Swahili (cy, jy, shy, nyw, pf, rw vs ch, th, dh, gh, ng'). It is combined
   with the speech-to-text provider's own guess when there is one. Providers that don't know Kinyarwanda
   label it Swahili; strong text evidence overrules them.
3. **Switching:** the first turn adopts the guest's language. Later turns switch at once on strong evidence,
   and otherwise only after two consistent turns, so one French "merci" doesn't flip a Kinyarwanda call.
4. **Explicit requests** win and stick: "in English please", "parlez-vous français", "kwa Kiswahili",
   "mu Kinyarwanda", or a keypad choice.
5. **Mixing** (Kinyarwanda or Swahili with English words) keeps the current language; the receptionist is
   told mixing is normal.
6. **A language the lodge doesn't offer** tells the receptionist to say, kindly, which languages it can help
   in. After two unclear turns, the keypad menu is offered (once per call).
7. Every turn the receptionist gets one line, such as "Answer in Kinyarwanda." Its replies and the fixed
   phrases Simu Desk says itself therefore stay in the same language: fillers, "press 1 to confirm", "are
   you still there?" and goodbyes.

**Critical details.** In every language, the receptionist must read back the dates (weekday and date), nights,
guests, room, name and phone number digit by digit and get a clear yes before holding a room. It asks again
instead of guessing. The keypad confirmation ("Mukande 1 kugira ngo mwemeze…") is spoken in the guest's
language. Booking tools always receive English values and ISO dates, whatever is spoken.

**Texts.** Booking confirmations, changes, cancellations and deposit messages go out in the language the guest
booked in (`bookings.language`). Missed-call texts use English when the lodge offers it, because nobody has
spoken yet. Owner alerts stay in English.

## Routing

`src/lang/routing.ts` picks services per language. The operator can pin a different route under
**/admin/languages**.

| Step | Options | Default |
|---|---|---|
| Realtime calls (SIP) | `live`: Gemini Live hears, thinks and speaks. `cascade`: Simu Desk's own hear → think → speak pipeline (`src/voice/engines/cascade.ts`). | Live if the language is in the Live API's list. The cascade if a speech server or translation is configured for it. |
| Hearing (STT) | `gemini` (listens to the clip directly), `gemini-transcribe` (Gemini 3.5 Transcribe), `elevenlabs` (Scribe v2), `openai-compatible` (your server at `STT_URL_<LANG>`) | `openai-compatible` if `STT_URL_<LANG>` is set, otherwise `gemini` |
| Thinking | `native`: Gemini replies in the language. `pivot`: Gemini reasons in English, and Cloud Translation translates in and out. | `pivot` for languages Gemini's text models don't list, when `TRANSLATE_API_KEY` is set |
| Speaking (TTS) | `gemini` (Gemini 3.8 Flash TTS, voice per language), `openai-compatible` (`TTS_URL_<LANG>`) | `gemini` |

On turn-based calls (Africa's Talking voice XML), documented languages keep the fast path, where Gemini
hears the recording and answers in one step. A dedicated speech server or the pivot needs the words first.

On realtime calls, if a guest switches to a language routed to the cascade, the call is **handed over
mid-conversation**. The cascade gets the last twelve lines of the conversation and carries on without greeting
again. The call record notes the switch.

The **cascade brain** uses its own voice detection, which adapts to the line's noise and lets the caller
interrupt (barge-in). It merges utterances queued while it is thinking, plays a short filler in the guest's
language if thinking takes more than 1.2 s, and speaks sentence by sentence so the first sentence plays while
the rest is synthesised. Tool calls go through the same session as every other brain: transcript, owner SMS,
cost guards and hang-up.

## Provider assessment

Checked November 2026 against each provider's own language lists. "Listed" means the provider documents the
language; it says nothing about quality on 8 kHz phone audio.

| | Kinyarwanda | French | Swahili | English |
|---|---|---|---|---|
| Gemini Live API (speech-to-speech, 99-language list) | listed | listed | listed | listed |
| Gemini 3.8 Flash TTS (130+ languages) | listed | listed | listed | listed |
| Gemini general text models ("100+ languages") | **not listed** | listed | listed | listed |
| Gemini 3.5 Transcribe (~82 codes) | **not listed** | listed | listed (sw-KE) | listed |
| ElevenLabs Scribe v2 | **not listed** | listed (≤5% WER tier) | listed (5–10% WER tier) | listed |
| Meta Omnilingual ASR, self-hosted, Apache 2.0 (published CER, read speech) | 4.4% (4,234 training hours) | 2.2% | 2.8% | 3.0% |
| Google Cloud Translation | listed | listed | listed | listed |

Other options considered:

- **Proto Voice API** (Kinyarwanda ASR + TTS). It publishes its own measurements: 6.27% WER, ASR latency
  1.75 s, TTS MOS 4/5, TTS latency 2.26 s. It is batch only (live streaming "soon"), so it isn't a call path
  today. Worth re-checking.
- **Digital Umuganda / Mbaza** open Kinyarwanda TTS (`mbazaNLP/kinyarwanda-tts-model`, MPL-2.0). A candidate for
  a self-hosted Kinyarwanda voice behind `TTS_URL_RW` if Gemini's voice rates poorly with native speakers.
- **Meta MMS TTS** covers Kinyarwanda but is CC-BY-NC (non-commercial). It is not usable in a paid product.
- **Whisper** does not include Kinyarwanda.

**Rwanda's language picture** (2022 census): Kinyarwanda is spoken by 99.7% of Rwandans. Adult literacy is
78.3% in Kinyarwanda, 21.2% in English, 8.2% in French and 4.0% in Swahili. Hotel guests split into Rwandans
(Kinyarwanda, often with English), international visitors (English first; French for Belgian, French, Congolese
and Burundian guests) and regional travellers (English, Swahili, French).

So the Rwanda order is: **Kinyarwanda** (most callers; hardest technically), **English** (tourism's working
language; ready), **French** (cross-border and francophone guests; mature technology, needs an accent check),
then **Swahili** (EAC drivers and traders; ready, low priority in Rwanda).

## Statuses

`src/lang/capability.ts` computes a status per language and per capability: Hear, Detect, Think, Speak and
Live. No status is ever typed in by hand.

| Status | Means |
|---|---|
| **Fully supported** | Proven on Simu Desk calls (English, Swahili), **or** measured on real phone clips **and** approved by native speakers above every bar below |
| **Supported with limitations** | Every layer documented and nothing measured says otherwise (French today), or measured but not yet reviewed by native speakers |
| **Experimental** | A layer is undocumented or young (Kinyarwanda: Gemini's text models don't list it), or a measurement failed a bar |
| **Unsupported** | No way to hear or speak it, or no phrase pack (Kirundi, Luo…) |

Bars for **Fully supported**:

- Speech recognition: CER ≤ 12% on 30+ real phone clips.
- Language ID: correct on 90%+ of turns.
- Bookings: 80%+ of scripted booking calls completed, with 95%+ of dates, numbers and names exact.
- Voice: native speakers rate it 3.5/5 or better (20+ ratings).
- Replies: native speakers rate them 3.5/5 or better (20+ ratings).

Synthetic tests (TTS → STT) never upgrade a language on their own. A failed measurement downgrades even a
documented language.

## Kinyarwanda

**Status today: Experimental.** The plumbing is complete and tested:

- detection, switching and mixing;
- the keypad menu;
- fixed phrases and SMS;
- the voice route;
- the pivot through translation;
- the cascade and the mid-call handover;
- the self-hosted ASR server.

What it doesn't have yet is evidence: no measurement on Rwandan phone audio, and no native-speaker review. The
built-in Kinyarwanda phrases and test sentences were written **without a native speaker**, and say so wherever
they appear.

Path to production:

1. **Turn it on for one friendly lodge** (Languages → tick Kinyarwanda, *greets first*). By default it runs on
   Gemini Live (realtime) or Gemini + Gemini TTS (turn-based).
2. **Run `bun run lang-eval rw`** with your Gemini key: synthetic voice/recognition checks plus scripted
   bookings. The replies are saved for review.
3. **Create a review link** in `/admin/languages` → Kinyarwanda and send it to 3–5 native speakers, such as hotel
   staff. Each spends about 15 minutes rating every phrase and reply, suggesting better wording, and recording
   the 12 guest sentences on their phone. Apply good corrections with *Use this*; they take effect at once,
   without a code change.
4. **Run `bun run lang-eval rw --modes=clips`** to measure recognition on the real recordings through a
   simulated phone line.
5. If Gemini's recognition misses the bar, **deploy the Omnilingual ASR server** on a GPU
   (`docker compose --profile speech-gpu up -d`, then `STT_URL_RW=http://127.0.0.1:8010`). Run the clips again
   and compare. If replies rate poorly, set `TRANSLATE_API_KEY` so the receptionist reasons in English. If the
   voice rates poorly, put a Kinyarwanda TTS behind `TTS_URL_RW`. Pin the winning route per language in the
   admin panel.
6. The status moves to *Supported with limitations*, then *Fully supported*, by itself as the evidence comes in.

## Evaluation

`bun run lang-eval [langs] [--modes=synthetic,clips,tasks] [--stt=…] [--snr=15]` runs against the real providers
and stores results in `language_evidence`. It also writes a Markdown report to `data/lang-eval/`. Run it where
the database lives: locally, or `docker compose exec app bun run lang-eval`.

- **synthetic:** Gemini TTS speaks each test sentence. The audio goes through an 8 kHz μ-law phone line with
  noise (`src/lang/metrics.ts`), then through every available STT. Reports CER, WER, booking details kept
  (names, numbers, days), language identified, empty results, latency, and the worst examples. This finds
  broken voices cheaply but proves little about real callers.
- **clips:** the review kit's real recordings go through the same phone line and every STT. This is the
  evidence that counts.
- **tasks:** scripted booking conversations run through the real receptionist on a throw-away database. It
  checks the right nights, guests and name; replies in the right language, including after "can we continue in
  English?"; and turn latency. Replies go to the review kit.

The automated suite (`bun test`) covers the logic without network access:

- detection accuracy on the labelled set (≥ 90% per language; Kinyarwanda never taken for Swahili);
- switching, mixing, explicit requests and the menu;
- statuses moving with evidence;
- routing and pins;
- prompts and greetings per market;
- phrase-pack completeness;
- deposits per market;
- a full Kinyarwanda turn-based call: greeting, voice route, keypad prompt, booking language, SMS, no M-Pesa push;
- the keypad menu;
- the translation pivot;
- the cascade with tools and barge-in;
- the realtime handover;
- the screens and the review kit;
- the evaluation script against a fake provider.

### Speech-to-text on recorded calls

`bun run lang-eval` uses synthetic speech and review-kit recordings. To choose a provider for **your callers**
(accents, background noise, phone lines), score real recorded calls:

1. Put the recordings (wav, mp3, ogg, m4a, webm, flac) in a folder, e.g. `data/stt-eval/calls/`.
2. `bun run stt-eval --init data/stt-eval/calls` writes `manifest.csv` listing them.
3. A fluent speaker fills in `reference` (exactly what was said) and, optionally, `slots`: the details that must
   come out right, separated by `|` (`Amina|15,000|Jumamosi`). Rows left blank are skipped.
4. `bun run stt-eval data/stt-eval/calls/manifest.csv` (add `--stt=gemini,elevenlabs` to limit providers,
   `--lang=sw`, `--vocab="Kijani,Naivasha"` for names).

Every configured provider hears every recording: `gemini`, `gemini-transcribe` (`GEMINI_API_KEY`), `elevenlabs`
(`ELEVENLABS_STT_KEY`) and `openai-compatible` (`STT_URL_<LANG>`, e.g. a Soniox, Intron or Whisper server behind
an OpenAI-style endpoint). The report (`data/stt-eval/`) ranks them by booking details heard exactly, then word
error rate, with character error rate, speed and the three hardest recordings per provider. A failure counts as
every word wrong, and a provider that silently fell back to Gemini is counted as failed. Use 50+ calls from
different callers before switching a route. Recordings are personal data: keep the report on your machine and
only send audio to providers your callers already reach on live calls.

## Cost and latency

These are estimates from published rates. `lang-eval` records real latencies, and the Usage page meters
actual spend: speech-to-text, translation, TTS, model tokens and phone minutes.

| Path | Per connected minute (AI only) | Time to first reply audio |
|---|---|---|
| Gemini Live (en, sw, fr, rw-default) | ≈ $0.01–0.02 (published $0.005/min audio in, $0.018/min audio out) | lowest (native speech-to-speech) |
| Cascade, Gemini hearing + Gemini TTS | ≈ $0.02–0.03 (audio tokens + 3–6 model calls + ~600 spoken characters) | ≈ 2.5–4 s (end-of-speech 0.7 s + STT + model + first sentence of TTS); a filler plays after 1.2 s |
| Cascade with Omnilingual ASR (own GPU) | + GPU time (≈ $0.35–0.50/h for a T4-class card, shared across calls) | STT ≈ 0.3–1 s on GPU (to be measured) |
| + translation pivot | + ≈ $0.016/min (≈ 800 characters at $20 per million) | + ≈ 0.2–0.5 s per direction |
| Turn-based (voice XML) | as today, plus STT/translation when routed | as today; fillers mask thinking |

English and Swahili keep their existing paths unchanged.

## Adding a language

1. Add it to `src/lang/languages.ts`, including its markets and what each provider documents, with the source.
2. Add a phrase pack in `src/lang/phrases.ts`, with every key and the same `{placeholders}`. Mark it
   `reviewed: false` until a native speaker checks it.
3. Add words to `src/lang/detect.ts` (strong markers, common words, spelling cues) and labelled sentences and
   one booking scenario to `src/lang/corpus.ts`. `bun test` checks detection accuracy.
4. Add speaking rules (numbers, dates, money) in `NUMBER_RULES` in `src/ai/prompt.ts`.
5. Configure routes if needed (`STT_URL_<LANG>`, `TTS_URL_<LANG>`, `TRANSLATE_API_KEY`), run `bun run lang-eval <code>`,
   and send review links.

No call code changes. Candidates by market and readiness (from the catalogue in `src/lang/languages.ts`):

- **Hausa and Amharic:** every Google layer documented. Next for Nigeria and Ethiopia.
- **Luganda:** Omnilingual + Gemini TTS cascade; Sunbird AI is a local partner. Next for Uganda.
- **Somali:** Live + TTS documented. Kenya's north-east, Somalia.
- **Lingala:** cascade possible. Rubavu/Goma border hotels.
- **Yoruba and Zulu:** Live only, no cascade voice.
- **Kikuyu:** cascade possible, but most guests also speak Swahili and English.
- **Kirundi, Luo, Xhosa and Shona:** no hosted voice found, so they wait for a TTS.

## Known limitations

- **No live phone calls were placed while building this.** Everything up to the provider calls is tested
  automatically, and providers were assessed from their documentation. Real Kinyarwanda and French calls on
  Africa's Talking still need doing, and `lang-eval` needs running with real keys.
- **The Kinyarwanda phrases, test sentences and speaking rules were written without a native speaker.** The
  review kit exists to fix exactly this.
- **The detector covers English, Swahili, Kinyarwanda and French.** Other languages rely on the
  speech-to-text provider's guess until they get lexicons.
- **Rwandan deposits aren't automated.** There is no MTN MoMo or Airtel Money integration, so guests are texted
  and the owner collects.
- **One time zone per server** (`TIMEZONE`). A Rwandan install should set `Africa/Kigali`.
- **Gemini Live chooses its own language.** Simu Desk can instruct it and record what the guest spoke, but on a
  Live call it can't force the voice language turn by turn. That is one reason Kinyarwanda can be pinned to
  the cascade.
- **The Omnilingual server hasn't run in CI** (it needs a GPU and a model download). Its HTTP layer is tested
  with a stub model.

## Settings reference

| Setting | Effect |
|---|---|
| Languages page | Languages, first language, keypad menu, greetings, names, country (per lodge) |
| `STT_URL_<LANG>` (+ `STT_MODEL_<LANG>`, `STT_TOKEN`) | Speech-to-text server for a language; also moves its realtime calls to the cascade |
| `TTS_URL_<LANG>` (+ `TTS_VOICE_<LANG>`, `TTS_TOKEN`) | Your own voice for a language (OpenAI-compatible, WAV) |
| `GEMINI_TTS_VOICE_<LANG>` | Gemini voice per language |
| `TRANSLATE_API_KEY` | Cloud Translation; languages Gemini's text models don't list reason in English |
| `ELEVENLABS_STT_KEY` | Scribe v2 as a hearing route / in evaluations |
| `GEMINI_TRANSCRIBE_MODEL` | Default `gemini-3.5-transcribe` |
| `/admin/languages` | Capability matrix, evidence, route pins, review links, apply corrections |
| `deploy/speech-asr` | Omnilingual ASR server (`docker compose --profile speech-gpu up -d`) |
