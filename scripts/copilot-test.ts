// Headless check of Co-Pilot mode: a staff socket and a guest socket talk (Gemini TTS voices) through the relay;
// the co-pilot must transcribe both sides, draw the desk, and act on a staff tap.
//   GEMINI_API_KEY=… bun scripts/copilot-test.ts   (server running on :3000)
import { speak } from "./lib/voice";
const BASE = process.env.BURN_URL || "http://localhost:3000";
const AUTH = "Basic " + Buffer.from("owner:" + (process.env.DASHBOARD_PASSWORD || "simu-desk")).toString("base64");
const STAFF = { voice: "Charon", style: "In a friendly, professional voice, like lodge reception staff in Kenya" };
const GUEST = { voice: "Kore", style: "Warmly, like a guest phoning a lodge in Kenya" };
const lines: [("staff" | "guest"), string][] = [
  ["staff", "Hello, this is Grace from Kijani Lakeview Cottages. You called earlier about a stay?"],
  ["guest", "Yes, hi Grace! I'd like a cottage for this Friday, two nights, for two people."],
  ["staff", "Lovely. Let me check what we have for Friday, two nights."],
  ["guest", "Great. The name is Achieng Otieno."],
];
const pcm = [];
for (const [who, text] of lines) pcm.push(await speak(text, who === "staff" ? STAFF.voice : GUEST.voice, who === "staff" ? STAFF.style : GUEST.style));
console.log("voices ready");

const r = await fetch(`${BASE}/dashboard/burn/copilot`, { method: "POST", headers: { Authorization: AUTH, "Content-Type": "application/json" }, body: JSON.stringify({ guest: "0712345678", relayed: true }) });
const j: any = await r.json();
const events: any[] = [];
const es = await fetch(`${BASE}/dashboard/burn/events/${j.callId}`, { headers: { Authorization: AUTH } });
(async () => {
  const rd = es.body!.getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await rd.read();
    if (done) break;
    buf += new TextDecoder().decode(value);
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const d = chunk.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      if (d) try { events.push(JSON.parse(d)); } catch {}
    }
  }
})();
const open = (t: string) => new Promise<WebSocket>((res) => { const w = new WebSocket(`${BASE.replace("http", "ws")}/copilot?token=${t}`); w.binaryType = "arraybuffer"; w.onopen = () => res(w); });
const staff = await open(j.staffToken), guest = await open(j.guestToken);
let relayed = 0;
staff.onmessage = (e) => typeof e.data !== "string" && (relayed += e.data.byteLength);
const silence = new Int16Array(16000 * 0.04);
async function talk(w: WebSocket, p: Int16Array) {
  // 40 ms frames in real time, then a second of quiet so the voice detector closes the utterance
  for (let o = 0; o < p.length; o += 640) { w.send(p.slice(o, o + 640)); await Bun.sleep(40); }
  for (let k = 0; k < 30; k++) { w.send(silence); await Bun.sleep(40); }
}
for (let i = 0; i < lines.length; i++) await talk(lines[i]![0] === "staff" ? staff : guest, pcm[i]!);
await Bun.sleep(9000);
const tx = events.filter((e) => e.type === "transcript");
console.log("transcript:", tx.map((e) => `${e.role}: ${e.text}`));
const desk = events.filter((e) => e.type === "screen" || e.type === "desk" || String(e.type).includes("desk"));
console.log("desk events:", desk.length, "types:", [...new Set(events.map((e) => e.type))].join(","));
console.log("relayed guest audio to staff (bytes):", relayed);
await fetch(`${BASE}/dashboard/burn/action`, { method: "POST", headers: { Authorization: AUTH, "Content-Type": "application/json" }, body: JSON.stringify({ call: j.callId, screen: "desk", text: "Check rooms for Friday, two nights, for two" }) });
const t0 = Date.now();
while (Date.now() - t0 < 60000 && !events.some((e) => e.type === "copilot")) await Bun.sleep(500);
console.log("co-pilot said:", events.filter((e) => e.type === "copilot").map((e) => e.text));
staff.close(); guest.close();
await Bun.sleep(500);
process.exit(0);
