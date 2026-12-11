// Records the Burn the Chat demo of Simu Desk Live: a real call to the lodge's AI receptionist from the on-screen
// phone, with a scripted caller voice, the desk and guest screens drawing themselves, and the deposit paid on the
// phone. Saves record/out/simu-desk-live.mp4 with both sides of the call on the soundtrack.
//
//   1. The server running with a voice brain set up (GEMINI_API_KEY in .env):  bun run burn:build && bun run start
//   2. In another terminal:                                                    bun scripts/record-call.ts
//
// The caller's lines are synthesized once with Gemini TTS (GEMINI_API_KEY, model BURN_TTS_MODEL) and cached in
// record/voice/. Uses your installed Chrome (CHROME_PATH for another). Needs ffmpeg for the final MP4.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { speak } from "./lib/voice";
import { resetDemoBookings } from "./lib/demo-reset";
resetDemoBookings();
// RAW=1: no title cards or captions burnt in (the film is edited afterwards); moments are logged to marks.json
const RAW = !!process.env.RAW;
const marks: { t: number; what: string }[] = [];

const BASE = process.env.BURN_URL || `http://localhost:${process.env.PORT || 3000}`;
const OUT = join(import.meta.dir, "..", "record", "out");
const VOICE = join(import.meta.dir, "..", "record", "voice");
const KEY = process.env.GEMINI_API_KEY || "";
const TTS = process.env.BURN_TTS_MODEL || "gemini-2.5-flash-preview-tts";
const VOICE_NAME = process.env.BURN_TTS_VOICE || "Kore";
mkdirSync(OUT, { recursive: true });
mkdirSync(VOICE, { recursive: true });

/** What the caller says, in order. `after` waits for a moment of the call before the line. */
const SCRIPT: { text: string; after?: "deposit" | "paid"; caption: string }[] = [
  { text: "Hi! I'd like to book a cottage for this Friday, two nights, for two people.", caption: "A guest calls the lodge. The AI receptionist answers, and the <b>desk screen builds itself</b>." },
  { text: "The lake view one sounds lovely. Please book it under Achieng Otieno.", caption: "Rooms, prices and the booking appear as they're said" },
  { text: "Yes, please send the payment request to this phone.", caption: "The guest's phone gets its own screen, still on the call" },
  { text: "Done, I've paid. What time is check-in?", after: "paid", caption: "The deposit is paid with <b>M-PESA</b> on the phone, and the booking confirms" },
  { text: "Perfect. Asante sana, bye!", caption: "Every screen is written live in <b>OpenUI Lang</b> as the call goes on" },
];

async function tts(text: string, _i: number): Promise<string> {
  const pcm = await speak(text, VOICE_NAME, "Warmly and naturally, like a guest phoning a lodge in Kenya");
  return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64");
}

const lines = await Promise.all(SCRIPT.map((l, i) => tts(l.text, i)));
console.log(`Caller voice ready (${lines.length} lines)`);

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
  args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--force-device-scale-factor=1", "--hide-scrollbars"],
});
const ctx = await browser.newContext({ httpCredentials: { username: "owner", password: process.env.DASHBOARD_PASSWORD || "simu-desk" }, viewport: { width: 1920, height: 1080 }, recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
const videoStart = Date.now();
const wait = (ms: number) => page.waitForTimeout(ms);
/** Click without Playwright's scroll-into-view (it would move the filmed layout). */
const tap = (sel: string | import("playwright-core").Locator) =>
  (typeof sel === "string" ? page.locator(sel).first() : sel).evaluate((el: HTMLElement) => el.click());

await page.addInitScript(() => ((window as any).__scriptedCall = true));
await page.goto(`${BASE}/dashboard/burn`);
await page.waitForSelector(".phone");
// Filmed at 1920 x 1080 with the page zoomed, so the interface reads large on a phone (after load: Next.js
// replaces the head while it hydrates); the Next.js dev badge hidden
await page.addStyleTag({ content: "html{zoom:1.2} nextjs-portal{display:none!important}" });
await page.addStyleTag({
  content: `#rec-cap{position:fixed;left:50%;bottom:30px;transform:translateX(-50%);z-index:9998;max-width:1100px;padding:14px 24px;border-radius:14px;background:rgba(14,33,28,.9);color:#fff;font:700 24px/1.3 ui-sans-serif,system-ui;text-align:center;opacity:0;transition:opacity .35s}#rec-cap.on{opacity:1}#rec-cap b{color:#9be7c4}
#rec-card{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 40%,#0f3d2e,#06140f 70%);color:#fff;font-family:ui-sans-serif,system-ui;transition:opacity .6s;text-align:center}
#rec-card .t{font-size:72px;font-weight:900;letter-spacing:-.02em}#rec-card .s{font-size:26px;opacity:.85;margin-top:14px}#rec-card .b{margin-top:36px;font-size:18px;opacity:.6;letter-spacing:.2em;text-transform:uppercase}`,
});
const mark = (what: string) => marks.push({ t: (Date.now() - videoStart) / 1000, what });
const caption = (h: string) =>
  RAW ? Promise.resolve(void mark("cap:" + h)) : page.evaluate((h) => {
    let c = document.getElementById("rec-cap");
    if (!c) {
      c = document.createElement("div");
      c.id = "rec-cap";
      document.body.appendChild(c);
    }
    c.innerHTML = h;
    c.classList.toggle("on", !!h);
  }, h);
const card = async (t: string, s: string, b: string, ms: number) => {
  if (RAW) return void mark("card:" + t);
  await page.evaluate(([t, s, b]) => {
    const d = document.createElement("div");
    d.id = "rec-card";
    d.innerHTML = `<div><div class="t">${t}</div><div class="s">${s}</div><div class="b">${b}</div></div>`;
    document.body.appendChild(d);
  }, [t, s, b]);
  await wait(ms);
  await page.evaluate(() => {
    const d = document.getElementById("rec-card")!;
    d.style.opacity = "0";
    setTimeout(() => d.remove(), 700);
  });
  await wait(700);
};
process.on("uncaughtException", async (e) => {
  console.error("FAILED:", e.message.split("\n")[0]);
  try {
    await page.screenshot({ path: "/tmp/record-fail.jpg", type: "jpeg", quality: 70 });
    console.error(JSON.stringify(await page.evaluate(() => { const s = (window as any).simuCall.get(); return { phase: s.phase, deposit: s.deposit, notice: s.notice, lines: s.transcript.slice(-3) }; })));
  } catch {}
  process.exit(1);
});
const state = () => page.evaluate(() => {
  const s = (window as any).simuCall.get();
  return { phase: s.phase, lines: s.transcript.length, agent: s.transcript.filter((t: any) => t.role !== "guest").length, deposit: s.deposit?.state ?? "", guest: s.guestOffered };
});
/** Wait for the receptionist to finish answering: a new reply, then 1.4 s of quiet. */
async function answered(prevAgent: number, maxMs = 30_000) {
  const t0 = Date.now();
  let quietSince = 0;
  while (Date.now() - t0 < maxMs) {
    const s = await state();
    const speaking = await page.evaluate(() => (window as any).simuCall.agentSpeaking());
    if (s.agent > prevAgent && !speaking) {
      quietSince ||= Date.now();
      if (Date.now() - quietSince > 1400) return;
    } else quietSince = 0;
    await wait(200);
  }
}

await card("Simu Desk <span style='color:#9be7c4'>Live</span>", "One phone call. Two screens that build themselves.", "Built with OpenUI · Burn the Chat", 3200);
await caption("Calling the lodge from the guest's phone…");
await tap(".home-grid >> text=Phone");
await wait(800);
await tap(".dialer .btn-call");
await page.waitForFunction(() => (window as any).simuCall.get().phase === "live", null, { timeout: 30_000 });
await answered(0, 15_000); // the greeting

for (let i = 0; i < SCRIPT.length; i++) {
  const step = SCRIPT[i]!;
  if (step.after === "paid") {
    // The deposit prompt: open the stay details first if they came, then pay with the PIN
    await page.waitForFunction(() => ["asked"].includes((window as any).simuCall.get().deposit?.state), null, { timeout: 90_000 });
    await wait(1200);
    for (const k of "1234") {
      await tap(`.numpad >> text='${k}'`);
      await wait(180);
    }
    await wait(500);
    await tap(".stk .send");
    await page.waitForFunction(() => (window as any).simuCall.get().deposit?.state === "paid", null, { timeout: 60_000 });
    await wait(2500);
  }
  await caption(step.caption);
  const before = (await state()).agent;
  await page.evaluate((b64) => (window as any).simuCall.say(b64), lines[i]!);
  await answered(before);
  // The guest screen, when it has arrived: show it on the phone once
  const s = await state();
  if (s.guest && i === 2) {
    const banner = page.locator(".banner");
    if (await banner.count()) await tap(banner);
    else await tap(page.locator(".round", { hasText: "stay details" })).catch(() => {});
    await wait(4500);
  }
}
await caption("");
await tap(".btn-end").catch(() => {});
await wait(2500);
await card("Simu Desk <span style='color:#9be7c4'>Live</span>", "Real calls on Africa's Talking · 21 mobile-money networks · any language", "OpenUI · @openuidev · #BurnTheChat", 3500);

const tape = await page.evaluate(() => (window as any).simuCall.tape());

const video = page.video()!;
await ctx.close();
await browser.close();
const webm = await video.path();
const audio = join(OUT, "call-audio.webm");
writeFileSync(audio, Buffer.from(tape.b64, "base64"));
const offset = Math.max(0, (tape.startedAt - videoStart) / 1000);
const mp4 = join(OUT, "simu-desk-live.mp4");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", webm, "-itsoffset", offset.toFixed(3), "-i", audio, "-map", "0:v", "-map", "1:a", "-af", "aresample=async=1:first_pts=0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", mp4]);
rmSync(webm, { force: true });
writeFileSync(join(OUT, "simu-desk-live.marks.json"), JSON.stringify({ offset, marks }, null, 1));
console.log("Saved", mp4);
