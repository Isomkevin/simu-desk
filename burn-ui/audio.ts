// Browser audio for the phone emulator: microphone → PCM16 16 kHz frames, and PCM16 24 kHz playback.

const WORKLET = `
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.ratio = sampleRate / 16000; this.pos = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    // Linear downsample to 16 kHz.
    for (; this.pos < ch.length; this.pos += this.ratio) {
      const i = Math.floor(this.pos), f = this.pos - i;
      const a = ch[i], b = i + 1 < ch.length ? ch[i + 1] : a;
      this.buf.push(a + (b - a) * f);
    }
    this.pos -= ch.length;
    if (this.buf.length >= 640) { // 40 ms
      const out = new Int16Array(this.buf.length);
      let peak = 0;
      for (let j = 0; j < this.buf.length; j++) {
        const s = Math.max(-1, Math.min(1, this.buf[j]));
        out[j] = s < 0 ? s * 0x8000 : s * 0x7fff;
        peak = Math.max(peak, Math.abs(s));
      }
      this.port.postMessage({ pcm: out.buffer, peak }, [out.buffer]);
      this.buf = [];
    }
    return true;
  }
}
registerProcessor("sd-mic", Mic);
`;

export interface Mic {
  stop(): void;
  setMuted(m: boolean): void;
}

export async function startMic(onFrame: (pcm: ArrayBuffer) => void, onLevel: (peak: number) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  const ctx = new AudioContext();
  const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
  await ctx.audioWorklet.addModule(url);
  URL.revokeObjectURL(url);
  const src = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "sd-mic");
  let muted = false;
  node.port.onmessage = (e) => {
    onLevel(muted ? 0 : e.data.peak);
    if (!muted) onFrame(e.data.pcm);
  };
  src.connect(node);
  // The worklet must reach the destination to keep running; it outputs silence.
  const sink = ctx.createGain();
  sink.gain.value = 0;
  node.connect(sink).connect(ctx.destination);
  return {
    stop() {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
    setMuted(m) {
      muted = m;
    },
  };
}

export class Speaker {
  private ctx = new AudioContext({ sampleRate: 24000 });
  private at = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private analyser = this.ctx.createAnalyser();
  constructor() {
    this.analyser.fftSize = 256;
    this.analyser.connect(this.ctx.destination);
  }
  async resume() {
    if (this.ctx.state !== "running") await this.ctx.resume();
  }
  play(buf: ArrayBuffer) {
    const pcm = new Int16Array(buf);
    if (!pcm.length) return;
    const audio = this.ctx.createBuffer(1, pcm.length, 24000);
    const ch = audio.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const src = this.ctx.createBufferSource();
    src.buffer = audio;
    src.connect(this.analyser);
    const now = this.ctx.currentTime;
    if (this.at < now + 0.02) this.at = now + 0.05;
    src.start(this.at);
    this.at += audio.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
  }
  /** Barge-in: drop whatever is queued. */
  clear() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {}
    }
    this.sources.clear();
    this.at = 0;
  }
  level(): number {
    const d = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteTimeDomainData(d);
    let peak = 0;
    for (const v of d) peak = Math.max(peak, Math.abs(v - 128) / 128);
    return peak;
  }
  close() {
    this.clear();
    void this.ctx.close();
  }
}

/** Short tones for the dialer: ring-back while connecting, a click per key. */
export function tone(freqs: number[], ms: number, gain = 0.06) {
  const ctx = new AudioContext();
  const g = ctx.createGain();
  g.gain.value = gain;
  g.connect(ctx.destination);
  for (const f of freqs) {
    const o = ctx.createOscillator();
    o.frequency.value = f;
    o.connect(g);
    o.start();
    o.stop(ctx.currentTime + ms / 1000);
  }
  setTimeout(() => void ctx.close(), ms + 100);
}
