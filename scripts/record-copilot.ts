// Records Co-Pilot mode for the Burn the Chat film: staff call the guest from the desk phone, the on-screen guest
// phone rings and answers, both talk (scripted voices), and the AI listens: desk screen, suggestions, and the
// actions staff tap (rooms, hold, deposit) done by the co-pilot.
//   Server running; then: VOICE_SERVER=… (or GEMINI_API_KEY) RAW=1 bun scripts/record-copilot.ts
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { speak } from "./lib/voice";
import { resetDemoBookings } from "./lib/demo-reset";

resetDemoBookings(["Brian", "Mwangi"]);
const BASE = process.env.BURN_URL || `http://localhost:${process.env.PORT || 3000}`;
const OUT = join(import.meta.dir, "..", "record", "out");
mkdirSync(OUT, { recursive: true });
const STAFF_VOICE = process.env.STAFF_VOICE || "bf_emma";
const GUEST_VOICE = process.env.GUEST_VOICE || "am_puck";

type Step = { who: "staff" | "guest"; text: string } | { tap: RegExp; label: string } | { wait: number };
const SCRIPT: Step[] = [
  { who: "staff", text: "Hello, this is Grace from Kijani Lakeview Cottages. You left us a message about a stay?" },
  { who: "guest", text: "Yes, hi Grace! I'm looking for a cottage this Friday, two nights, for me and my wife." },
  { who: "staff", text: "Lovely. Give me one second, I'm checking for you now." },
  { tap: /check|room|availab/i, label: "rooms" },
  { who: "staff", text: "Good news. The Lake View Cottage is free, seven thousand five hundred shillings a night, right on the water." },
  { who: "guest", text: "That sounds perfect. Please hold it. The name is Brian Mwangi." },
  { tap: /hold|book|reserve/i, label: "hold" },
  { who: "staff", text: "Done, it's held for you, Brian. I'm sending the deposit request to your phone now." },
  { tap: /deposit|m-?pesa|payment|send/i, label: "deposit" },
  { who: "guest", text: "Great, thank you Grace. See you on Friday!" },
  { wait: 2500 },
];

const voices: string[] = [];
for (const s of SCRIPT) if ("who" in s) {
  const pcm = await speak(s.text, s.who === "staff" ? STAFF_VOICE : GUEST_VOICE, "Natural phone voice", 16000);
  voices.push(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64"));
}
console.log(`Voices ready (${voices.length} lines)`);

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
  args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--force-device-scale-factor=1", "--hide-scrollbars"],
});
const ctx = await browser.newContext({
  httpCredentials: { username: "owner", password: process.env.DASHBOARD_PASSWORD || "simu-desk" },
  viewport: { width: 1920, height: 1080 },
  recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } },
});
const page = await ctx.newPage();
const videoStart = Date.now();
const marks: { t: number; what: string }[] = [];
const mark = (what: string) => marks.push({ t: (Date.now() - videoStart) / 1000, what });
const wait = (ms: number) => page.waitForTimeout(ms);
/** Click without Playwright's scroll-into-view (it would move the filmed layout). */
const tap = (sel: string | import("playwright-core").Locator) =>
  (typeof sel === "string" ? page.locator(sel).first() : sel).evaluate((el: HTMLElement) => el.click());

process.on("uncaughtException", async (e) => {
  console.error("FAILED:", e.message.split("\n")[0]);
  try { await page.screenshot({ path: "/tmp/record-fail.jpg", type: "jpeg", quality: 70 }); } catch {}
  process.exit(1);
});
await page.addInitScript(() => {
  (window as any).__scriptedCopilot = true;
  try { localStorage.setItem("burn.copilot", "off"); } catch {}
});
await page.goto(`${BASE}/dashboard/burn`);
await page.waitForSelector(".deskphone");
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await wait(1500);
mark("copilot-on");
await tap(".dp-switch");
await wait(1200);
mark("dial");
await tap(".dp-btn.go");
await page.waitForSelector(".incoming", { timeout: 20_000 });
mark("ringing");
await wait(2600);
mark("answer");
await tap(".in-btn.accept");
await page.waitForFunction(() => (window as any).simuCall.get().phase === "live", null, { timeout: 20_000 });
await wait(800);

const said = () => page.evaluate(() => (window as any).simuCall.get().copilotSaid.length as number);
let v = 0;
for (const step of SCRIPT) {
  if ("who" in step) {
    mark(`${step.who}:${step.text}`);
    await page.evaluate(([side, b64]) => (window as any).simuCall.sayAs(side, b64), [step.who, voices[v++]!] as const);
    await wait(900);
  } else if ("tap" in step) {
    // Staff tap a button the desk screen drew: the first that fits, once the screen has drawn one
    const before = await said();
    const t0 = Date.now();
    let clicked = "";
    while (!clicked && Date.now() - t0 < 25_000) {
      const buttons = page.locator(".desk-screen button");
      const n = await buttons.count();
      for (let i = 0; i < n; i++) {
        const text = (await buttons.nth(i).innerText().catch(() => "")).trim();
        if (step.tap.test(text) && (await buttons.nth(i).isEnabled())) {
          await tap(buttons.nth(i));
          clicked = text;
          break;
        }
      }
      if (!clicked) await wait(500);
    }
    mark(`tap:${step.label}:${clicked || "(none)"}`);
    console.log(`tap ${step.label}: ${clicked || "nothing matched"}`);
    if (clicked) {
      const t1 = Date.now();
      while ((await said()) <= before && Date.now() - t1 < 45_000) await wait(400);
      mark(`copilot:${step.label}`);
      await wait(2200);
    }
  } else await wait(step.wait);
}
mark("hangup");
await tap(".dp-btn.end").catch(() => {});
await wait(3000);
mark("end");

const tape = await page.evaluate(() => (window as any).simuCall.tape());
const video = page.video()!;
await ctx.close();
await browser.close();
const webm = await video.path();
const audio = join(OUT, "copilot-audio.webm");
writeFileSync(audio, Buffer.from(tape.b64, "base64"));
const offset = Math.max(0, (tape.startedAt - videoStart) / 1000);
const mp4 = join(OUT, "simu-copilot.mp4");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", webm, "-itsoffset", offset.toFixed(3), "-i", audio, "-map", "0:v", "-map", "1:a", "-af", "aresample=async=1:first_pts=0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", mp4]);
rmSync(webm, { force: true });
writeFileSync(join(OUT, "simu-copilot.marks.json"), JSON.stringify({ offset, marks }, null, 1));
console.log("Saved", mp4);
