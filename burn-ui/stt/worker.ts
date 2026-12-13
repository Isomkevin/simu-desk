// Whisper in the browser (transformers.js + ONNX Runtime Web), in a worker so the page never stalls.
// The model is downloaded once (Settings › Call transcription) and kept in the browser's cache storage; after
// that, transcribing needs no network at all.
//   in:  { type: "load", model, device, dtype, host, wasmPaths }        out: progress…, then ready | error
//   in:  { type: "transcribe", id, audio: Float32Array (16 kHz), language? }   out: result | error (with id)
import { env, pipeline } from "@huggingface/transformers";

let asr: any = null;
let loading: Promise<void> | null = null;

async function load(m: { model: string; device: "webgpu" | "wasm"; dtype: any; host?: string; wasmPaths: string }) {
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  if (m.host) {
    // Your own copy of the model (BROWSER_STT_MODEL_HOST): a plain folder per model, <host>/<model>/<files>
    env.remoteHost = m.host.replace(/\/?$/, "/");
    env.remotePathTemplate = "{model}/";
  }
  // ONNX Runtime's own files come from Simu Desk, not a CDN
  (env.backends as any).onnx.wasm.wasmPaths = m.wasmPaths;
  asr = await pipeline("automatic-speech-recognition", m.model, {
    device: m.device,
    dtype: m.dtype,
    progress_callback: (p: any) => {
      if (p.status === "progress" || p.status === "initiate" || p.status === "done")
        postMessage({ type: "progress", file: p.file ?? "", loaded: p.loaded ?? 0, total: p.total ?? 0, status: p.status });
    },
  });
  // Warm up: the first real call shouldn't pay for shader compilation
  await asr(new Float32Array(16000), { chunk_length_s: 30 });
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.type === "load") {
    try {
      loading ??= load(m);
      await loading;
      postMessage({ type: "ready" });
    } catch (err) {
      loading = null;
      postMessage({ type: "error", message: String((err as Error)?.message || err) });
    }
  } else if (m.type === "transcribe") {
    try {
      if (!asr) throw new Error("model not loaded");
      const out = await asr(m.audio, { ...(m.language ? { language: m.language, task: "transcribe" } : {}), chunk_length_s: 30 });
      postMessage({ type: "result", id: m.id, text: String(out?.text ?? "").trim() });
    } catch (err) {
      postMessage({ type: "error", id: m.id, message: String((err as Error)?.message || err) });
    }
  }
};
