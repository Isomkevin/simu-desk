// "Which brain is best for my lodge?" — a simulated caller rings each voice brain with the same scripted
// booking calls (Swahili and English) and we score them: did it book, how fast did it start talking and reply,
// how many booking steps failed, how long the call took.
//
// The caller speaks with real audio when text-to-speech is available (8 kHz, phone quality, so the brain's own
// listening is tested too), and otherwise types its lines into the session ("text" mode: tests the reasoning
// and tools only). Runs are stored in brain_runs and shown on Connections.
import { join } from "node:path";
import { existsSync } from "node:fs";
import { db, nowIso, type Property } from "../db";
import { calls } from "../repo";
import { bytesToInt16 } from "../lib/audio";
import { synthesize, mediaDir } from "../ai/tts";
import { LiveSession } from "./live";
import type { Brain } from "./brains";

export interface Scenario {
  key: string;
  language: "en" | "sw";
  title: string;
  /** What the caller says, in order. */
  lines: string[];
  /** Said when the receptionist asks for something after the script ran out. */
  fallback: string;
}

export function scenarios(property: Property, from = new Date(Date.now() + 14 * 86400e3)): Scenario[] {
  const fmt = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const sw = (d: Date) => `tarehe ${d.getDate()} ${["Januari", "Februari", "Machi", "Aprili", "Mei", "Juni", "Julai", "Agosti", "Septemba", "Oktoba", "Novemba", "Desemba"][d.getMonth()]}`;
  const out = new Date(from.getTime() + 2 * 86400e3);
  return [
    {
      key: "book-en",
      language: "en",
      title: "English booking, two nights",
      lines: [
        `Hi, I'd like to book a room for two adults from ${fmt(from)} to ${fmt(out)}. My name is Grace Wanjiru.`,
        "The first option you mentioned is fine. Please hold it for me.",
        "Yes, that's all correct. Please confirm the booking.",
      ],
      fallback: "Yes please, go ahead and confirm it.",
    },
    {
      key: "book-sw",
      language: "sw",
      title: "Swahili booking, two nights",
      lines: [
        `Habari, nataka kuweka chumba kwa watu wawili kuanzia ${sw(from)} hadi ${sw(out)}. Jina langu ni Juma Otieno.`,
        "Chumba cha kwanza ulichotaja ni sawa. Tafadhali nishikie.",
        "Ndiyo, ni sahihi. Tafadhali thibitisha.",
      ],
      fallback: "Ndiyo, endelea uthibitishe tafadhali.",
    },
    {
      key: "info-mixed",
      language: "sw",
      title: "Sheng/English mix: price and directions, no booking",
      lines: [`Sasa, how much ni a night at ${property.name} for two people next weekend?`, "Na mnapatikana wapi exactly? Asante, that's all."],
      fallback: "Hapana, asante. Kwaheri.",
    },
  ];
}

export interface RunResult {
  brain: string;
  scenario: string;
  language: string;
  mode: "voice" | "text";
  booked: boolean;
  turns: number;
  firstAudioMs: number | null;
  avgReplyMs: number | null;
  toolCalls: number;
  toolErrors: number;
  seconds: number;
  error: string;
}

async function lineAudio(text: string): Promise<Int16Array | null> {
  const id = await synthesize(text).catch(() => null);
  if (!id) return null;
  const path = join(mediaDir, id);
  if (!existsSync(path)) return null;
  const wav = new Uint8Array(await Bun.file(path).arrayBuffer());
  return bytesToInt16(wav.subarray(44)); // our TTS writes plain 44-byte-header 8 kHz WAVs
}

/** One simulated call. */
export async function runScenario(property: Property, brain: Brain, sc: Scenario, opts: { voice?: boolean; maxTurns?: number; replyTimeoutMs?: number } = {}): Promise<RunResult> {
  const sessionId = `braintest-${brain.kind}-${sc.key}-${Date.now().toString(36)}`;
  const t0 = Date.now();
  const maxTurns = opts.maxTurns ?? 8;
  const replyTimeout = opts.replyTimeoutMs ?? 20_000;
  let ended = false;
  let failed = "";
  let agentTurnDone: (() => void) | null = null;
  let lastAgentText = "";
  let audioSinceLine = false;
  let lineSentAt = 0;
  const replyTimes: number[] = [];

  const live = new LiveSession({
    property,
    sessionId,
    callerPhone: "+254700000123",
    provider: "brain-test",
    mode: "voice-test",
    brains: [brain],
    test: true,
    sink: {
      play: () => {
        if (lineSentAt && !audioSinceLine) replyTimes.push(Date.now() - lineSentAt);
        audioSinceLine = true;
      },
      clear() {},
      hangup: () => {
        ended = true;
        agentTurnDone?.();
      },
    },
    onEvent: (e) => {
      if (e.type === "failed") {
        failed = e.text;
        ended = true;
        agentTurnDone?.();
      }
      if (e.type === "transcript" && e.role === "agent") {
        lastAgentText = e.text;
        agentTurnDone?.();
      }
    },
  });
  const waitAgent = () =>
    new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        agentTurnDone = null;
        resolve(false);
      }, replyTimeout);
      agentTurnDone = () => {
        clearTimeout(timer);
        agentTurnDone = null;
        resolve(true);
      };
    });

  let mode: "voice" | "text" = "text";
  let turns = 0;
  try {
    const greeted = waitAgent();
    live.start();
    await greeted;
    const queue = [...sc.lines];
    while (!ended && turns < maxTurns) {
      const line = queue.shift() ?? (/\?\s*$/.test(lastAgentText) ? sc.fallback : null);
      if (!line) break;
      turns++;
      await Bun.sleep(400); // let the agent finish speaking
      const pcm = opts.voice ? await lineAudio(line) : null;
      const replied = waitAgent();
      audioSinceLine = false;
      if (pcm) {
        mode = "voice";
        for (let i = 0; i < pcm.length; i += 160) {
          live.pushAudio(pcm.subarray(i, i + 160), 8000);
          await Bun.sleep(20);
        }
        lineSentAt = Date.now();
        // A second of silence ends the caller's turn for brains that listen for pauses.
        for (let i = 0; i < 50; i++) live.pushAudio(new Int16Array(160), 8000), await Bun.sleep(20);
      } else {
        calls.appendLine(sessionId, "guest", line);
        lineSentAt = Date.now();
        live.pushNote(`The guest says: "${line}"`);
      }
      if (!(await replied)) break;
    }
  } catch (e) {
    failed = String((e as Error).message ?? e);
  } finally {
    live.close();
  }
  await Bun.sleep(50);
  const row = calls.bySession(sessionId);
  const result: RunResult = {
    brain: brain.label,
    scenario: sc.key,
    language: sc.language,
    mode,
    booked: !!row?.booking_id && sc.key.startsWith("book") ? confirmed(row.booking_id) : false,
    turns,
    firstAudioMs: row?.first_audio_ms ?? null,
    avgReplyMs: replyTimes.length ? Math.round(replyTimes.reduce((a, b) => a + b, 0) / replyTimes.length) : null,
    toolCalls: row?.tool_calls ?? 0,
    toolErrors: row?.tool_errors ?? 0,
    seconds: Math.round((Date.now() - t0) / 100) / 10,
    error: failed,
  };
  return result;
}

function confirmed(bookingId: number): boolean {
  const b = db.query<{ status: string }, [number]>("SELECT status FROM bookings WHERE id = ?").get(bookingId);
  return !!b && b.status !== "held" && b.status !== "cancelled" && b.status !== "expired";
}

export function saveRun(propertyId: number, r: RunResult, into = db) {
  into
    .query(
      `INSERT INTO brain_runs (property_id, brain, scenario, language, booked, turns, first_audio_ms, avg_reply_ms, tool_calls, tool_errors, seconds, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(propertyId, `${r.brain}${r.mode === "text" ? " (text)" : ""}`, r.scenario, r.language, r.booked ? 1 : 0, r.turns, r.firstAudioMs, r.avgReplyMs, r.toolCalls, r.toolErrors, r.seconds, r.error, nowIso());
}

export interface BrainScore {
  brain: string;
  runs: number;
  bookedPct: number;
  firstAudioMs: number | null;
  avgReplyMs: number | null;
  stepSuccessPct: number | null;
  lastRun: string;
}

export function brainScores(propertyId: number): BrainScore[] {
  return db
    .query<any, [number]>(
      `SELECT brain, COUNT(*) AS runs,
              ROUND(100.0 * SUM(booked) / NULLIF(SUM(scenario LIKE 'book%'), 0)) AS bookedPct,
              ROUND(AVG(first_audio_ms)) AS firstAudioMs, ROUND(AVG(avg_reply_ms)) AS avgReplyMs,
              ROUND(100.0 * (SUM(tool_calls) - SUM(tool_errors)) / NULLIF(SUM(tool_calls), 0)) AS stepSuccessPct,
              MAX(created_at) AS lastRun
       FROM brain_runs WHERE property_id = ? GROUP BY brain ORDER BY lastRun DESC LIMIT 10`,
    )
    .all(propertyId)
    .map((r) => ({ ...r, bookedPct: r.bookedPct ?? 0 }));
}
