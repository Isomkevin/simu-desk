// "Talk to it": the owner talks to one voice brain from the dashboard, through the browser's microphone,
// before trusting it with real guests. Same VoiceSession, tools and prompt as a phone call, marked as a test.
//
//   dashboard ─GET /dashboard/voice/token?brain=conn:3─► short-lived token
//   browser   ─WS /voice-test?token=…─► VoiceTestBridge ⇄ VoiceSession(brains=[that brain], test=true)
//   browser → server: binary PCM16 mono 16 kHz          server → browser: binary PCM16 mono 24 kHz, JSON events
import type { ServerWebSocket } from "bun";
import { properties } from "../repo";
import { log } from "../lib/util";
import { bytesToInt16, int16ToBytes, resample } from "../lib/audio";
import { LiveSession } from "./live";
import { resolveBrains, serverBrains, type Brain } from "./brains";

export const TEST_OUT_RATE = 24000;
const tokens = new Map<string, { propertyId: number; brainId: string; exp: number }>();

export function issueVoiceTestToken(propertyId: number, brainId: string): string {
  const now = Date.now();
  for (const [k, v] of tokens) if (v.exp < now) tokens.delete(k);
  const t = crypto.randomUUID().replace(/-/g, "");
  tokens.set(t, { propertyId, brainId, exp: now + 60_000 });
  return t;
}

/** One use only. */
export function redeemVoiceTestToken(token: string) {
  const t = tokens.get(token);
  tokens.delete(token);
  return t && t.exp >= Date.now() ? t : null;
}

export async function findBrain(propertyId: number, brainId: string): Promise<Brain | null> {
  const list = brainId.startsWith("env:") ? serverBrains() : await resolveBrains(propertyId);
  return list.find((b) => b.id === brainId) ?? null;
}

export interface VoiceTestData {
  provider: string;
  query: Record<string, string>;
  bridge?: { onJson(m: any): void; onBinary(b: Uint8Array): void; close(): void };
}

export class VoiceTestBridge {
  private live: LiveSession | null = null;
  private closed = false;

  constructor(private ws: ServerWebSocket<VoiceTestData>, query: Record<string, string>) {
    const t = redeemVoiceTestToken(query.token ?? "");
    if (!t) {
      this.event({ type: "failed", text: "This test link has expired. Press Talk to it again." });
      ws.close(1008, "expired");
      return;
    }
    this.begin(t.propertyId, t.brainId).catch((e) => {
      log.error("voice test", e);
      this.event({ type: "failed", text: String((e as Error).message ?? e) });
      ws.close();
    });
  }

  private async begin(propertyId: number, brainId: string) {
    const property = properties.byId(propertyId);
    const brain = await findBrain(propertyId, brainId);
    if (!property || !brain) throw new Error("That voice brain is no longer connected.");
    if (brain.kind === "vapi") throw new Error("Vapi takes calls over the phone line. Call your number to try it.");
    if (this.closed) return;
    this.live = new LiveSession({
      property,
      sessionId: `test-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`,
      callerPhone: "",
      provider: "dashboard-test",
      mode: "voice-test",
      brains: [brain],
      test: true,
      sink: {
        play: (pcm, rate) => this.send(int16ToBytes(rate === TEST_OUT_RATE ? pcm : resample(pcm, rate, TEST_OUT_RATE))),
        clear: () => this.event({ type: "clear", text: "" }),
        hangup: () => {
          this.event({ type: "ended", text: "The receptionist ended the call." });
          setTimeout(() => this.ws.close(), 1500);
        },
      },
      onEvent: (e) => this.event(e),
    });
    this.live.start();
  }

  onJson(m: any) {
    if (m?.type === "dtmf" && typeof m.digit === "string") this.live?.pushNote(`The guest pressed ${m.digit.slice(0, 1)} on the keypad`);
  }

  onBinary(b: Uint8Array) {
    if (b.byteLength >= 2) this.live?.pushAudio(bytesToInt16(b), 16000);
  }

  close() {
    this.closed = true;
    this.live?.close();
    this.live = null;
  }

  private send(bytes: Uint8Array) {
    try {
      this.ws.send(bytes);
    } catch {}
  }
  private event(e: { type: string; text: string; role?: string }) {
    try {
      this.ws.send(JSON.stringify(e));
    } catch {}
  }
}
