// Transcription in this browser: the choice (per computer, in localStorage), the Whisper worker, and the
// voice-activity cutter that turns a call's audio into utterances. Shared by Settings (download, test, switch on)
// and the Live call page (desk-phone calls transcribed here; only the text goes to the server).

export interface BrowserSttPrefs {
  on: boolean;
  model: string;
  device: "webgpu" | "wasm";
  /** The model finished downloading and loaded once on this computer */
  ready: boolean;
  bytes?: number;
  at?: string;
}

export const BROWSER_MODELS: { id: string; label: string; hint: string }[] = [
  { id: "onnx-community/whisper-base", label: "Base (recommended)", hint: "Good balance of speed and accuracy on most computers." },
  { id: "onnx-community/whisper-tiny", label: "Tiny", hint: "Smallest download and fastest; least accurate." },
  { id: "onnx-community/whisper-small", label: "Small", hint: "Most accurate; a bigger download, best on a computer with a recent graphics chip." },
];

const KEY = "simu.browserStt";
const ASSETS = "/dashboard/burn/assets/";

export function prefs(): BrowserSttPrefs | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}
export function savePrefs(p: BrowserSttPrefs | null) {
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify(p));
    else localStorage.removeItem(KEY);
  } catch {}
}
/** Switched on, and the model is on this computer */
export const active = () => {
  const p = prefs();
  return !!(p?.on && p.ready);
};

export async function hasWebGPU(): Promise<boolean> {
  try {
    const gpu = (navigator as any).gpu;
    return !!(gpu && (await gpu.requestAdapter()));
  } catch {
    return false;
  }
}

/** Quantisation per device: WebGPU runs a small decoder fast; on the CPU, 8-bit throughout. */
const dtypeFor = (device: "webgpu" | "wasm") => (device === "webgpu" ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8");

export class BrowserStt {
  private worker: Worker;
  private seq = 1;
  private waiting = new Map<number, { ok: (t: string) => void; fail: (e: Error) => void }>();
  private readyP: Promise<void> | null = null;
  private onProgress: ((p: { file: string; loaded: number; total: number }) => void) | null = null;

  constructor(readonly model: string, readonly device: "webgpu" | "wasm", private host?: string) {
    this.worker = new Worker(`${ASSETS}stt-worker.js`, { type: "module" });
    this.worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") this.onProgress?.(m);
      if (m.id && this.waiting.has(m.id)) {
        const w = this.waiting.get(m.id)!;
        this.waiting.delete(m.id);
        m.type === "result" ? w.ok(m.text) : w.fail(new Error(m.message));
      }
    };
  }

  /** Download (first time) and load the model. Progress is per file, in bytes. */
  load(onProgress?: (p: { file: string; loaded: number; total: number }) => void): Promise<void> {
    this.onProgress = onProgress ?? null;
    this.readyP ??= new Promise<void>((ok, fail) => {
      const h = (e: MessageEvent) => {
        if (e.data.type === "ready") {
          this.worker.removeEventListener("message", h);
          ok();
        } else if (e.data.type === "error" && !e.data.id) {
          this.worker.removeEventListener("message", h);
          this.readyP = null;
          fail(new Error(e.data.message));
        }
      };
      this.worker.addEventListener("message", h);
      this.worker.postMessage({ type: "load", model: this.model, device: this.device, dtype: dtypeFor(this.device), host: this.host, wasmPaths: ASSETS });
    });
    return this.readyP;
  }

  /** 16 kHz PCM16 → text */
  async transcribe(pcm: Int16Array, language?: string): Promise<string> {
    await (this.readyP ?? this.load());
    const audio = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) audio[i] = pcm[i] / 32768;
    const id = this.seq++;
    return new Promise((ok, fail) => {
      this.waiting.set(id, { ok, fail });
      this.worker.postMessage({ type: "transcribe", id, audio, language }, [audio.buffer]);
    });
  }

  dispose() {
    this.worker.terminate();
  }
}

let shared: BrowserStt | null = null;
/** The one engine this page uses for calls (loaded from the browser cache; no download during a call). */
export function engine(): BrowserStt | null {
  const p = prefs();
  if (!p?.on || !p.ready) return null;
  if (!shared || shared.model !== p.model || shared.device !== p.device) {
    shared?.dispose();
    shared = new BrowserStt(p.model, p.device, (window as any).__BROWSER_STT_HOST__);
  }
  return shared;
}

export async function removeFromThisComputer() {
  shared?.dispose();
  shared = null;
  savePrefs(null);
  try {
    await caches.delete("transformers-cache");
  } catch {}
}

export function newEngine(model: string, device: "webgpu" | "wasm") {
  return new BrowserStt(model, device, (window as any).__BROWSER_STT_HOST__);
}

/**
 * One speaker's call audio (PCM16 16 kHz frames) → utterances → text. The same energy rule as the server's
 * (src/burn/copilot.ts): speech starts above the noise floor, ends after 700 ms of quiet, at most 14 s.
 * Texts come out in the order they were spoken.
 */
export class BrowserEars {
  private floor = 300;
  private speaking = false;
  private quietMs = 0;
  private buf: Int16Array[] = [];
  private len = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private stt: BrowserStt,
    private onText: (text: string) => void,
    private onFail: (err: Error) => void,
  ) {}

  push(pcm: Int16Array) {
    let sum = 0;
    for (const v of pcm) sum += v * v;
    const rms = Math.sqrt(sum / Math.max(1, pcm.length));
    const ms = (pcm.length / 16000) * 1000;
    const loud = rms > Math.max(450, this.floor * 3);
    if (!this.speaking) {
      this.floor = this.floor * 0.95 + Math.min(rms, 2000) * 0.05;
      if (!loud) return;
      this.speaking = true;
      this.buf = [];
      this.len = 0;
      this.quietMs = 0;
    }
    this.buf.push(pcm);
    this.len += pcm.length;
    this.quietMs = loud ? 0 : this.quietMs + ms;
    if (this.quietMs >= 700 || (this.len / 16000) * 1000 >= 14_000) this.flush();
  }

  flush() {
    if (!this.speaking) return;
    this.speaking = false;
    if ((this.len / 16000) * 1000 - this.quietMs < 350) return;
    const out = new Int16Array(this.len);
    let o = 0;
    for (const b of this.buf) {
      out.set(b, o);
      o += b.length;
    }
    this.buf = [];
    const job = this.stt.transcribe(out);
    this.chain = this.chain.then(async () => {
      try {
        const text = (await job).trim();
        if (text && !/^\[.*\]$|^\(.*\)$/.test(text)) this.onText(text); // "[BLANK_AUDIO]", "(music)": not speech
      } catch (err) {
        this.onFail(err as Error);
      }
    });
  }
}
