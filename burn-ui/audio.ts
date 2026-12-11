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

/**
 * A scripted caller instead of the microphone, for recordings (scripts/record-call.ts): it sends the line it is given
 * as PCM16 16 kHz frames in real time, and silence in between, exactly like the microphone would.
 */
export interface ScriptedMic extends Mic {
  say(pcm: Int16Array): Promise<void>;
}

export function startScriptedMic(onFrame: (pcm: ArrayBuffer) => void, onLevel: (peak: number) => void): ScriptedMic {
  const FRAME = 640; // 40 ms
  let queue: Int16Array | null = null;
  let pos = 0;
  let done: (() => void) | null = null;
  let muted = false;
  let stopped = false;
  const timer = setInterval(() => {
    const out = new Int16Array(FRAME);
    let peak = 0;
    if (queue) {
      out.set(queue.subarray(pos, pos + FRAME));
      pos += FRAME;
      for (const v of out) peak = Math.max(peak, Math.abs(v) / 0x8000);
      if (pos >= queue.length) {
        queue = null;
        done?.();
        done = null;
      }
    }
    onLevel(muted ? 0 : peak);
    if (!muted) onFrame(out.buffer);
  }, 40);
  return {
    say(pcm) {
      if (stopped) return Promise.resolve();
      queue = pcm;
      pos = 0;
      return new Promise((r) => (done = r));
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      done?.();
      done = null;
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
  /** Both sides of the call, for a recording's soundtrack */
  private tape = this.ctx.createMediaStreamDestination();
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  tapeStartedAt = 0;
  constructor() {
    this.analyser.fftSize = 256;
    this.analyser.connect(this.ctx.destination);
    this.analyser.connect(this.tape);
  }
  /** The scripted caller's line, onto the soundtrack (and the speakers) */
  playCaller(pcm16k: Int16Array) {
    if (!pcm16k.length) return;
    const audio = this.ctx.createBuffer(1, pcm16k.length, 16000);
    const ch = audio.getChannelData(0);
    for (let i = 0; i < pcm16k.length; i++) ch[i] = pcm16k[i] / 0x8000;
    const src = this.ctx.createBufferSource();
    src.buffer = audio;
    src.connect(this.tape);
    src.connect(this.ctx.destination);
    src.start();
  }
  startTape() {
    this.chunks = [];
    this.recorder = new MediaRecorder(this.tape.stream, { mimeType: "audio/webm;codecs=opus" });
    this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.recorder.start(1000);
    this.tapeStartedAt = Date.now();
  }
  stopTape(): Promise<Blob> {
    const r = this.recorder;
    if (!r) return Promise.resolve(new Blob());
    return new Promise((res) => {
      r.onstop = () => res(new Blob(this.chunks, { type: "audio/webm" }));
      r.stop();
    });
  }
  async resume() {
    if (this.ctx.state !== "running") await this.ctx.resume();
  }
  /** Each lane (a voice on the line) keeps its own playback cursor, so two voices mix instead of queueing. */
  private lanes = new Map<string, number>();
  play(buf: ArrayBuffer, lane = "") {
    const pcm = new Int16Array(buf);
    if (!pcm.length) return;
    const audio = this.ctx.createBuffer(1, pcm.length, 24000);
    const ch = audio.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const src = this.ctx.createBufferSource();
    src.buffer = audio;
    src.connect(this.analyser);
    const now = this.ctx.currentTime;
    let at = lane ? (this.lanes.get(lane) ?? 0) : this.at;
    if (at < now + 0.02) at = now + 0.05;
    src.start(at);
    at += audio.duration;
    if (lane) this.lanes.set(lane, at);
    else this.at = at;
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
    this.lanes.clear();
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
