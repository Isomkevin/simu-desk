// Settings › Call transcription › On this computer: download Whisper once, test it, and switch on transcription
// in this browser for desk-phone calls. Plain DOM (no React): the Settings page is server-rendered.
import { BROWSER_MODELS, hasWebGPU, newEngine, prefs, removeFromThisComputer, savePrefs, type BrowserSttPrefs } from "./browserStt";

const root = document.getElementById("browser-stt");
if (root) void mount(root);

const mb = (n: number) => `${(n / 1_048_576).toFixed(n < 10_485_760 ? 1 : 0)} MB`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function mount(el: HTMLElement) {
  const gpu = await hasWebGPU();
  const device: "webgpu" | "wasm" = gpu ? "webgpu" : "wasm";
  let busy = false;
  let status = "";
  let error = "";
  let progress: { loaded: number; total: number } | null = null;
  let tested = "";
  let sel: string | null = null;

  const render = () => {
    const p = prefs();
    const model = sel ?? p?.model ?? BROWSER_MODELS[0]!.id;
    const ready = !!p?.ready;
    const pct = progress && progress.total ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : 0;
    el.innerHTML = `
<p class="prose small">Transcribe desk-phone calls (Co-Pilot) right here in this browser. The audio is turned into text on this computer: it isn't sent to any AI service, or to your speech server. It needs a one-time download; after that, transcribing doesn't need the internet. This is for this computer only; set it up on each computer that takes calls.</p>
<p class="field-h">${gpu ? "This browser can use the computer's graphics chip (WebGPU), so transcription will be quick." : "This browser will run it on the processor (no WebGPU), so pick Tiny or Base."}</p>
<div class="field"><span class="field-l">Model</span>
<div class="stack" style="gap:8px">${BROWSER_MODELS.map(
      (m) =>
        `<label class="radio-row"><input type="radio" name="bstt-model" value="${m.id}"${m.id === model ? " checked" : ""}${busy ? " disabled" : ""}><span><b>${esc(m.label)}</b><span class="field-h">${esc(m.hint)}</span></span></label>`,
    ).join("")}</div></div>
${
  busy && progress
    ? `<div class="bstt-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div class="meter"><i style="width:${pct}%"></i></div><span class="field-h">${esc(status)} ${progress.total ? `${mb(progress.loaded)} of ${mb(progress.total)}` : ""}</span></div>`
    : busy
      ? `<p class="field-h">${esc(status)}</p>`
      : ""
}
${error ? `<div class="note warn" role="alert"><span><b>That didn't work.</b> ${esc(error)}</span></div>` : ""}
${tested ? `<div class="note ok" role="status"><span>${tested}</span></div>` : ""}
${
  ready
    ? `<p class="field-h">Downloaded on this computer${p?.bytes ? ` (${mb(p.bytes)})` : ""}: ${esc(BROWSER_MODELS.find((m) => m.id === p!.model)?.label ?? p!.model)}, ${p!.device === "webgpu" ? "graphics chip" : "processor"}.</p>
<label class="tgl"><input type="checkbox" id="bstt-on"${p!.on ? " checked" : ""}${busy ? " disabled" : ""}><span class="tgl-ui" aria-hidden="true"></span><span><span class="tgl-l">Transcribe desk-phone calls in this browser</span><span class="field-h">On this computer, this comes before your server's speech-to-text. If anything goes wrong during a call, the server takes over.</span></span></label>`
    : ""
}
<div class="form-foot" style="justify-content:flex-start;gap:8px;flex-wrap:wrap">
${
  !ready || (p && p.model !== model)
    ? `<button type="button" class="btn" id="bstt-dl"${busy ? " disabled" : ""}>${ready ? "Download this model instead" : "Download to this computer"}</button>`
    : `<button type="button" class="btn btn-quiet" id="bstt-test"${busy ? " disabled" : ""}>Test with a sample call</button>`
}
${p ? `<button type="button" class="btn btn-quiet" id="bstt-rm"${busy ? " disabled" : ""}>Remove from this computer</button>` : ""}
</div>`;

    el.querySelectorAll<HTMLInputElement>('input[name="bstt-model"]').forEach((r) =>
      r.addEventListener("change", () => {
        sel = r.value;
        render();
      }),
    );
    el.querySelector("#bstt-dl")?.addEventListener("click", () => void download(selected()));
    el.querySelector("#bstt-test")?.addEventListener("click", () => void test());
    el.querySelector("#bstt-rm")?.addEventListener("click", async () => {
      await removeFromThisComputer();
      tested = error = "";
      render();
    });
    el.querySelector<HTMLInputElement>("#bstt-on")?.addEventListener("change", (e) => {
      const cur = prefs();
      if (cur) savePrefs({ ...cur, on: (e.target as HTMLInputElement).checked });
      render();
    });
  };

  const selected = () => sel ?? prefs()?.model ?? BROWSER_MODELS[0]!.id;

  /** The one-time download: every file of the model, with overall progress; then one load to prove it works. */
  async function download(model: string) {
    busy = true;
    error = tested = "";
    status = "Downloading…";
    progress = { loaded: 0, total: 0 };
    render();
    const files = new Map<string, { loaded: number; total: number }>();
    const engine = newEngine(model, device);
    try {
      await engine.load((p) => {
        if (!p.file) return;
        files.set(p.file, { loaded: p.loaded, total: Math.max(p.total, p.loaded) });
        let loaded = 0;
        let total = 0;
        for (const f of files.values()) {
          loaded += f.loaded;
          total += f.total;
        }
        progress = { loaded, total };
        status = loaded >= total && total > 0 ? "Getting it ready…" : "Downloading…";
        render();
      });
      const bytes = [...files.values()].reduce((a, f) => a + f.total, 0);
      const next: BrowserSttPrefs = { on: true, model, device, ready: true, bytes, at: new Date().toISOString() };
      savePrefs(next);
      busy = false;
      progress = null;
      render();
      await test(engine);
    } catch (err) {
      const msg = (err as Error).message || String(err);
      error = /fetch|network|load failed/i.test(msg)
        ? `Couldn't reach the model download (${(window as any).__BROWSER_STT_HOST__ || "huggingface.co"}). Check this computer's internet connection and try again. If your network blocks that site, whoever runs your Simu Desk server can host the model and set BROWSER_STT_MODEL_HOST.`
        : /quota|space|storage/i.test(msg)
          ? "This computer ran out of browser storage for the model. Free some disk space, or choose a smaller model, and try again."
          : `${msg}. Try again, or choose a smaller model.`;
      busy = false;
      progress = null;
      render();
    } finally {
      engine.dispose();
    }
  }

  /** Transcribe the bundled sample clip with the model on this computer, and say how long it took. */
  async function test(existing?: ReturnType<typeof newEngine>) {
    const p = prefs();
    if (!p?.ready) return;
    busy = true;
    status = "Listening to the sample…";
    error = tested = "";
    render();
    const engine = existing ?? newEngine(p.model, p.device);
    try {
      const wav = await (await fetch("/dashboard/burn/stt-sample.wav")).arrayBuffer();
      const pcm = new Int16Array(wav.slice(44)); // 16 kHz mono PCM16 after the 44-byte header
      await engine.load();
      const t0 = performance.now();
      const text = await engine.transcribe(pcm, "en");
      const s = ((performance.now() - t0) / 1000).toFixed(1);
      tested = `<b>It works.</b> Heard in ${s} s: “${esc(text || "(nothing)")}”<br><span class="muted small">The sample says: “Hello, I would like to book the Lake View Cottage for two nights from Friday.”</span>`;
    } catch (err) {
      error = (err as Error).message;
    } finally {
      if (!existing) engine.dispose();
      busy = false;
      render();
    }
  }

  render();
}
