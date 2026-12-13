# Speech-to-text on your own server

Simu Desk can write calls down with a Whisper server you run yourself, so call audio isn't sent to an AI
provider to be transcribed. It's the same OpenAI-compatible speech server (speaches) the self-hosted voice brain
uses, here on the CPU.

## Start it

```bash
cd deploy
docker compose --profile speech-cpu up -d
./speech-local/pull-model.sh                      # Systran/faster-whisper-small
./speech-local/pull-model.sh Systran/faster-whisper-medium   # optional, more accurate
```

On a machine with an NVIDIA GPU, the `voice-gpu` profile's `speaches` already serves speech-to-text on `:8000`.

## Turn it on

Admin › Server settings › **Speech-to-text on this server** (needs `ADMIN_PASSWORD`):

- **Address**: `http://127.0.0.1:8000`
- **Model**: start with Small on a CPU; Medium hears better and needs more CPU; the Large models want a GPU.
- **Use it for**: *Desk-phone calls* (Co-Pilot) or *Every call*. Every call includes the AI receptionist: it then
  hears through this server and runs its calls as step-by-step turns instead of Gemini Live, which is a little slower.
- **If the speech server is down**: *Fall back to the cloud* (the language's usual route transcribes) or
  *Don't send audio out* (that part of the call isn't transcribed). Each lodge can choose differently in its own
  Settings › Call transcription.
- **Test with a sample call** transcribes a short bundled clip with the address and model in the form, without saving.

Or set it in `.env` (the admin panel wins once saved there):

```
STT_URL=http://127.0.0.1:8000
STT_MODEL=Systran/faster-whisper-small
STT_SCOPE=desk        # or all
STT_FALLBACK=cloud    # or none
```

## What it covers

- Transcription only. The AI receptionist and Co-Pilot still think with their language model (Gemini by default).
- Languages Whisper doesn't know (Kinyarwanda, Kirundi, Luganda, Zulu, Xhosa, Igbo, and others in the admin
  panel's list) keep their usual route. A language with its own server (`STT_URL_RW` and so on) keeps that server.
- Whisper is strong on English and French and weaker on Swahili, Hausa and Yoruba, especially the smaller
  models on phone-quality audio. Measure with real call clips (`bun run lang-eval`) before relying on it.
- Calls transcribed here aren't metered as AI spend.

## Or: in the staff member's browser

Each lodge can also transcribe desk-phone calls (Co-Pilot) in the browser of the computer that takes them:
Settings › Call transcription › **On this computer**. Pick a model (Base is the default; Tiny is smallest; Small is
most accurate and best with a recent graphics chip), press **Download to this computer**, and it downloads once,
tests itself on a sample clip, and switches on. After that the audio is turned into text on that computer
(Whisper via transformers.js, on the graphics chip through WebGPU where the browser has it, otherwise the processor);
only the text goes to Simu Desk. It's per computer: set it up on each one. **Remove from this computer** deletes it.

On a computer where it's on, it comes before the server's speech-to-text for desk-phone calls. If it fails during a
call, that call hands transcription back to the server (and its fallback rules) for the rest of the call. The Live
call page shows "in this browser" or "on the server" beside the transcript.

The model downloads from huggingface.co. If a lodge's network blocks it, host the model yourself and set
`BROWSER_STT_MODEL_HOST` to a URL with one folder per model, e.g.
`https://simu.example.com/models/` serving `onnx-community/whisper-base/config.json`, `…/onnx/…` and so on
(a copy of the model's repository files). ONNX Runtime's own files are always served by Simu Desk itself.

Build note: `@huggingface/transformers` is a dev dependency, used only for this browser bundle. Its Node-only
packages (`onnxruntime-node`, `sharp`, ~300 MB) are replaced by an empty stand-in (`burn-ui/stt/node-stub`, via
`overrides` in package.json), since the browser build never loads them.
