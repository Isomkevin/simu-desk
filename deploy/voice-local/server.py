"""Simu Desk self-hosted voice brain.

A small WebSocket server that speaks the part of the OpenAI Realtime protocol Simu Desk uses, built from
three open, OpenAI-compatible HTTP services you run yourself:

    caller audio ─► voice detection ─► speech-to-text  (POST {STT_URL}/v1/audio/transcriptions)
                                        language model  (POST {LLM_URL}/v1/chat/completions, with tools)
                    caller ◄─ audio ◄── text-to-speech  (POST {TTS_URL}/v1/audio/speech, response_format=pcm)

Works with e.g. speaches (faster-whisper STT + Kokoro/Piper TTS) and Ollama or vLLM for the language model.
Simu Desk connects with the "Self-hosted" brain: ws://<host>:8765 (token optional).

Protocol subset (client → server): session.update, input_audio_buffer.append, conversation.item.create
(user text or function_call_output), response.create, response.cancel.
Server → client: session.created, session.updated, input_audio_buffer.speech_started/stopped,
conversation.item.input_audio_transcription.completed, response.output_audio.delta,
response.output_audio_transcript.delta, response.function_call_arguments.done, response.done, error.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import math
import os
import time
import uuid
import wave
from array import array

import httpx
import websockets
from websockets.asyncio.server import ServerConnection, serve

RATE = 24000  # PCM16 mono in and out, like OpenAI Realtime

log = logging.getLogger("voice-local")


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


class Config:
    def __init__(self) -> None:
        self.port = int(env("PORT", "8765"))
        self.token = env("LOCAL_VOICE_TOKEN")
        self.stt_url = env("STT_URL", "http://speaches:8000").rstrip("/")
        self.stt_model = env("STT_MODEL", "Systran/faster-whisper-small")
        self.stt_language = env("STT_LANGUAGE")  # empty = auto (Swahili and English both work with Whisper)
        self.llm_url = env("LLM_URL", "http://ollama:11434").rstrip("/")
        self.llm_model = env("LLM_MODEL", "qwen2.5:7b-instruct")
        self.llm_key = env("LLM_API_KEY", "none")
        self.tts_url = env("TTS_URL", "http://speaches:8000").rstrip("/")
        self.tts_model = env("TTS_MODEL", "speaches-ai/Kokoro-82M-v1.0-ONNX")
        self.tts_voice = env("TTS_VOICE", "af_heart")
        self.vad_threshold = float(env("VAD_THRESHOLD", "700"))  # RMS of PCM16 that counts as speech
        self.silence_ms = int(env("SILENCE_MS", "600"))  # pause that ends the caller's turn
        self.min_speech_ms = int(env("MIN_SPEECH_MS", "200"))


def rms(pcm: bytes) -> float:
    a = array("h")
    a.frombytes(pcm[: len(pcm) - len(pcm) % 2])
    if not a:
        return 0.0
    return math.sqrt(sum(s * s for s in a) / len(a))


def wav_bytes(pcm: bytes, rate: int = RATE) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buf.getvalue()


def parse_wav_or_pcm(data: bytes) -> bytes:
    """Some TTS servers ignore response_format=pcm and send WAV: strip the header (assumes 24 kHz mono)."""
    if data[:4] == b"RIFF":
        with wave.open(io.BytesIO(data)) as w:
            pcm = w.readframes(w.getnframes())
            if w.getframerate() != RATE:
                pcm = resample(pcm, w.getframerate(), RATE)
            return pcm
    return data


def resample(pcm: bytes, src: int, dst: int) -> bytes:
    a = array("h")
    a.frombytes(pcm[: len(pcm) - len(pcm) % 2])
    if src == dst or not a:
        return pcm
    n = int(len(a) * dst / src)
    out = array("h", [0]) * n
    for i in range(n):
        x = i * src / dst
        j = int(x)
        f = x - j
        s0 = a[min(j, len(a) - 1)]
        s1 = a[min(j + 1, len(a) - 1)]
        out[i] = int(s0 + (s1 - s0) * f)
    return out.tobytes()


class Session:
    """One phone call."""

    def __init__(self, ws: ServerConnection, cfg: Config, http: httpx.AsyncClient) -> None:
        self.ws = ws
        self.cfg = cfg
        self.http = http
        self.instructions = "You are a helpful hotel phone receptionist. Keep replies short."
        self.voice = cfg.tts_voice
        self.tools: list[dict] = []
        self.history: list[dict] = []
        self.speech = bytearray()
        self.in_speech = False
        self.voiced_ms = 0.0
        self.silent_ms = 0.0
        self.pre = bytearray()  # a little audio before speech started, so the first syllable isn't cut
        self.response: asyncio.Task | None = None
        self.turn_lock = asyncio.Lock()

    async def send(self, msg: dict) -> None:
        msg.setdefault("event_id", f"evt_{uuid.uuid4().hex[:12]}")
        try:
            await self.ws.send(json.dumps(msg))
        except websockets.ConnectionClosed:
            pass

    async def run(self) -> None:
        await self.send({"type": "session.created", "session": {"type": "realtime", "model": "simu-desk-local"}})
        async for raw in self.ws:
            if isinstance(raw, bytes):
                continue
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            await self.on_message(msg)
        self.cancel_response()

    async def on_message(self, msg: dict) -> None:
        t = msg.get("type")
        if t == "session.update":
            s = msg.get("session") or {}
            self.instructions = s.get("instructions") or self.instructions
            out = ((s.get("audio") or {}).get("output") or {})
            self.voice = out.get("voice") or s.get("voice") or self.voice
            if self.voice in ("marin", "cedar", "alloy"):  # OpenAI names: use the server default
                self.voice = self.cfg.tts_voice
            self.tools = [
                {"type": "function", "function": {"name": x["name"], "description": x.get("description", ""), "parameters": x.get("parameters", {"type": "object"})}}
                for x in s.get("tools") or []
                if x.get("name")
            ]
            await self.send({"type": "session.updated", "session": {"type": "realtime"}})
        elif t == "input_audio_buffer.append":
            await self.on_audio(base64.b64decode(msg.get("audio") or ""))
        elif t == "conversation.item.create":
            item = msg.get("item") or {}
            if item.get("type") == "function_call_output":
                self.history.append({"role": "tool", "tool_call_id": item.get("call_id", ""), "content": str(item.get("output", ""))})
            elif item.get("type") == "message":
                text = " ".join(c.get("text", "") for c in item.get("content") or [] if isinstance(c, dict))
                if text.strip():
                    self.history.append({"role": item.get("role") or "user", "content": text})
        elif t == "response.create":
            self.start_response()
        elif t == "response.cancel":
            self.cancel_response()

    # ── Turn taking ──────────────────────────────────────────────
    async def on_audio(self, pcm: bytes) -> None:
        if not pcm:
            return
        ms = len(pcm) / 2 / RATE * 1000
        loud = rms(pcm) >= self.cfg.vad_threshold
        if not self.in_speech:
            self.pre += pcm
            del self.pre[: max(0, len(self.pre) - RATE * 2 * 3 // 10)]  # keep 300 ms
            self.voiced_ms = self.voiced_ms + ms if loud else 0
            if self.voiced_ms >= self.cfg.min_speech_ms:
                self.in_speech = True
                self.silent_ms = 0
                self.speech = bytearray(self.pre)
                self.cancel_response()  # barge-in
                await self.send({"type": "input_audio_buffer.speech_started"})
            return
        self.speech += pcm
        self.silent_ms = 0 if loud else self.silent_ms + ms
        if self.silent_ms >= self.cfg.silence_ms or len(self.speech) > RATE * 2 * 30:
            utterance = bytes(self.speech)
            self.in_speech = False
            self.voiced_ms = 0
            self.speech = bytearray()
            self.pre = bytearray()
            await self.send({"type": "input_audio_buffer.speech_stopped"})
            self.start_response(utterance)

    def start_response(self, utterance: bytes | None = None) -> None:
        self.cancel_response()
        self.response = asyncio.create_task(self.respond(utterance))

    def cancel_response(self) -> None:
        if self.response and not self.response.done():
            self.response.cancel()
        self.response = None

    async def respond(self, utterance: bytes | None) -> None:
        async with self.turn_lock:
            try:
                if utterance is not None:
                    text = await self.transcribe(utterance)
                    item_id = f"item_{uuid.uuid4().hex[:10]}"
                    await self.send({"type": "conversation.item.input_audio_transcription.completed", "item_id": item_id, "transcript": text})
                    if not text.strip():
                        return
                    self.history.append({"role": "user", "content": text})
                await self.think_and_speak()
            except asyncio.CancelledError:
                await self.send({"type": "response.done", "response": {"status": "cancelled", "output": []}})
                raise
            except Exception as e:  # keep the call alive: tell the client, let the next turn try again
                log.exception("turn failed")
                await self.send({"type": "error", "error": {"type": "server_error", "message": str(e)[:300]}})

    async def transcribe(self, pcm: bytes) -> str:
        files = {"file": ("speech.wav", wav_bytes(pcm), "audio/wav")}
        data = {"model": self.cfg.stt_model, "response_format": "json"}
        if self.cfg.stt_language:
            data["language"] = self.cfg.stt_language
        r = await self.http.post(f"{self.cfg.stt_url}/v1/audio/transcriptions", files=files, data=data)
        r.raise_for_status()
        return str(r.json().get("text", "")).strip()

    async def think_and_speak(self) -> None:
        body: dict = {"model": self.cfg.llm_model, "messages": [{"role": "system", "content": self.instructions}, *self.history], "stream": False}
        if self.tools:
            body["tools"] = self.tools
        t0 = time.monotonic()
        r = await self.http.post(f"{self.cfg.llm_url}/v1/chat/completions", json=body, headers={"Authorization": f"Bearer {self.cfg.llm_key}"})
        r.raise_for_status()
        msg = (r.json().get("choices") or [{}])[0].get("message") or {}
        log.info("llm %.0f ms", (time.monotonic() - t0) * 1000)
        calls = msg.get("tool_calls") or []
        if calls:
            self.history.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            output = []
            for c in calls:
                fn = c.get("function") or {}
                args = fn.get("arguments")
                args = args if isinstance(args, str) else json.dumps(args or {})
                call_id = c.get("id") or f"call_{uuid.uuid4().hex[:10]}"
                c["id"] = call_id
                await self.send({"type": "response.function_call_arguments.done", "call_id": call_id, "name": fn.get("name", ""), "arguments": args})
                output.append({"type": "function_call", "call_id": call_id, "name": fn.get("name", ""), "arguments": args})
            await self.send({"type": "response.done", "response": {"status": "completed", "output": output}})
            return
        text = str(msg.get("content") or "").strip()
        if not text:
            await self.send({"type": "response.done", "response": {"status": "completed", "output": []}})
            return
        self.history.append({"role": "assistant", "content": text})
        await self.send({"type": "response.output_audio_transcript.delta", "delta": text})
        await self.speak(text)
        await self.send({"type": "response.done", "response": {"status": "completed", "output": [{"type": "message", "role": "assistant"}]}})

    async def speak(self, text: str) -> None:
        body = {"model": self.cfg.tts_model, "input": text, "voice": self.voice, "response_format": "pcm", "speed": 1.0}
        async with self.http.stream("POST", f"{self.cfg.tts_url}/v1/audio/speech", json=body) as r:
            r.raise_for_status()
            if "wav" in r.headers.get("content-type", ""):
                pcm = parse_wav_or_pcm(await r.aread())
                for i in range(0, len(pcm), 4800):
                    await self.send({"type": "response.output_audio.delta", "delta": base64.b64encode(pcm[i : i + 4800]).decode()})
                return
            pending = b""
            async for chunk in r.aiter_bytes():
                pending += chunk
                cut = len(pending) - len(pending) % 4800  # 100 ms frames, whole samples
                if cut:
                    await self.send({"type": "response.output_audio.delta", "delta": base64.b64encode(pending[:cut]).decode()})
                    pending = pending[cut:]
            if pending[: len(pending) - len(pending) % 2]:
                await self.send({"type": "response.output_audio.delta", "delta": base64.b64encode(pending[: len(pending) - len(pending) % 2]).decode()})


async def main() -> None:
    logging.basicConfig(level=env("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    cfg = Config()
    http = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=5.0))

    async def handler(ws: ServerConnection) -> None:
        if cfg.token:
            auth = ws.request.headers.get("Authorization", "") if ws.request else ""
            if auth != f"Bearer {cfg.token}":
                await ws.close(1008, "unauthorized")
                return
        log.info("call connected from %s", ws.remote_address)
        await Session(ws, cfg, http).run()
        log.info("call ended")

    async def health(conn, request):
        if request.path == "/health":
            return conn.respond(200, "ok\n")
        return None

    async with serve(handler, "0.0.0.0", cfg.port, process_request=health, max_size=2**22):
        log.info("Simu Desk voice sidecar on :%d — STT %s, LLM %s (%s), TTS %s", cfg.port, cfg.stt_url, cfg.llm_url, cfg.llm_model, cfg.tts_url)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
