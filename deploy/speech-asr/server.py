"""Simu Desk speech-to-text server for languages hosted APIs don't cover well (Kinyarwanda first).

Wraps Meta's Omnilingual ASR (Apache 2.0; 1,600+ languages; published CER 4.4% on Kinyarwanda read speech)
behind the OpenAI-compatible endpoint Simu Desk already speaks:

    POST /v1/audio/transcriptions   multipart: file, language (ISO 639-1, e.g. "rw"), model (ignored), prompt
    -> {"text": "...", "language": "rw"}
    GET  /health

Point Simu Desk at it per language:  STT_URL_RW=http://speech-asr:8010   (see docs/16-languages.md)

Model size is OMNI_MODEL (default omniASR_LLM_1B_v2, ~6 GiB VRAM; omniASR_CTC_1B_v2 is faster, ~3 GiB;
omniASR_LLM_7B_v2 is the most accurate, ~17 GiB). Clips must be under 40 seconds (Simu Desk turns are ≤ 25 s).

Not exercised in Simu Desk's CI: it needs a GPU and the model download. Measure it with `bun run lang-eval`
against real phone clips before routing live calls to it.
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
import time
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

log = logging.getLogger("speech-asr")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

PORT = int(os.environ.get("PORT", "8010"))
MODEL = os.environ.get("OMNI_MODEL", "omniASR_LLM_1B_v2")
TOKEN = os.environ.get("STT_TOKEN", "").strip()

# ISO 639-1 (what Simu Desk sends) -> Omnilingual "{iso639-3}_{script}"
LANG_CODES = {
    "rw": "kin_Latn", "rn": "run_Latn", "lg": "lug_Latn", "luo": "luo_Latn", "ki": "kik_Latn", "nyy": "nyy_Latn",
    "sw": "swh_Latn", "en": "eng_Latn", "fr": "fra_Latn", "ha": "hau_Latn", "yo": "yor_Latn", "ig": "ibo_Latn",
    "zu": "zul_Latn", "xh": "xho_Latn", "am": "amh_Ethi", "so": "som_Latn", "wo": "wol_Latn", "sn": "sna_Latn",
    "ak": "aka_Latn", "ln": "lin_Latn",
}

_pipeline = None
_lock = threading.Lock()  # one GPU, one inference at a time


def pipeline():
    global _pipeline
    if _pipeline is None:
        from omnilingual_asr.models.inference.pipeline import ASRInferencePipeline  # heavy import

        t0 = time.time()
        _pipeline = ASRInferencePipeline(model_card=MODEL)
        log.info("loaded %s in %.1fs", MODEL, time.time() - t0)
    return _pipeline


def parse_multipart(content_type: str, body: bytes) -> dict[str, tuple[bytes, str]]:
    msg = BytesParser(policy=email_policy).parsebytes(b"Content-Type: " + content_type.encode() + b"\r\n\r\n" + body)
    out: dict[str, tuple[bytes, str]] = {}
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if name:
            out[name] = (part.get_payload(decode=True) or b"", part.get_filename() or "")
    return out


class Handler(BaseHTTPRequestHandler):
    def _json(self, code: int, obj: dict) -> None:
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            return self._json(200, {"ok": True, "model": MODEL, "loaded": _pipeline is not None})
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path.rstrip("/") != "/v1/audio/transcriptions":
            return self._json(404, {"error": "not found"})
        if TOKEN and self.headers.get("authorization", "") != f"Bearer {TOKEN}":
            return self._json(401, {"error": "unauthorized"})
        length = int(self.headers.get("content-length", "0"))
        if length <= 0 or length > 20 * 1024 * 1024:
            return self._json(400, {"error": "audio missing or too large"})
        fields = parse_multipart(self.headers.get("content-type", ""), self.rfile.read(length))
        audio = fields.get("file", (b"", ""))[0]
        lang = (fields.get("language", (b"rw", ""))[0].decode() or "rw").strip().lower()
        code = LANG_CODES.get(lang)
        if not audio or not code:
            return self._json(400, {"error": f"need an audio file and a supported language (got {lang!r})"})
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=True) as f:
            f.write(audio)
            f.flush()
            t0 = time.time()
            try:
                with _lock:
                    text = pipeline().transcribe([f.name], lang=[code], batch_size=1)[0]
            except Exception as err:  # noqa: BLE001
                log.exception("transcription failed")
                return self._json(500, {"error": str(err)})
        log.info("%s %.0f ms: %s", lang, (time.time() - t0) * 1000, text[:80])
        self._json(200, {"text": text, "language": lang})

    def log_message(self, *_args) -> None:  # quiet default access log
        pass


if __name__ == "__main__":
    if os.environ.get("PRELOAD", "1") == "1":
        pipeline()
    log.info("speech-asr on :%d (%s)", PORT, MODEL)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
