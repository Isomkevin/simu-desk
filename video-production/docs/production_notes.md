# Simu Desk Live: production notes

**Format:** hybrid kept short: a title, then real product footage in framed windows with lower-third captions and voiceover, then an end card. The rules ask for about a minute and score usefulness, interface fit and polish, so most of the runtime is the product working.

## Structure

- **0:00–0:04**: Title + one-line value (VO)
- **0:04–0:13**: Guest calls; AI answers on the lodge line (real call audio)
- **0:13–0:24**: Desk screen builds itself: rooms and prices in OpenUI Lang
- **0:24–0:33**: Booked; M-Pesa prompt lands on the guest's phone mid-call
- **0:33–0:39**: PIN entered, deposit paid (sped up 2.2×, VO)
- **0:39–0:43**: Card: new Co-Pilot mode
- **0:43–1:05**: Staff call from the desk phone; guest answers; staff taps; co-pilot holds the room and sends the deposit
- **1:05–1:10**: End card: Africa's Talking, 21 mobile-money networks, built with OpenUI

## Honest notes

- Recorded on the live app (Bun server, Gemini 2.5 Flash for screens and agent) with the on-screen guest phone; caller/staff/guest voices and the receptionist voice are Kokoro through the app's own OpenAI-compatible speech route (TTS_URL_EN).
- Free-tier Gemini took 10–30 s per turn: those waits are cut. Nothing shown is staged; every screen was drawn by the model during the take.
- Gemini Live (the production voice engine) could not connect from the cloud sandbox; the recording used the app's cascade engine. On Kevin's machine `bun run record` uses Gemini Live.

## Sound

- Voiceover is **Kokoro-82M** (open-weights, Apache-2.0), run locally. Gemini's free text-to-speech quota was used up on the day; no competition rule restricts synthetic voice. On-screen captions carry the same points for muted viewers.
- Music beds are synthesised from scratch in numpy (`music.py`): no samples, no third-party music, nothing to license. Sound effects (swells, impacts) are synthesised the same way.

## Rebuilding

`project/` holds the edit script (`*_film.py`, using `film.py` and `music.py`), the voiceover lines and `finalize.py` (loudness and QA). Raw takes are in `raw/` with their moment logs (`*.marks.json`).
