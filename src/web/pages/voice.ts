// Connections → Voice brain: which AI answers this lodge's calls, in what order, and a way to try each one.
import type { Hono } from "hono";
import { db, type Property } from "../../db";
import { config } from "../../config";
import { escapeHtml as h } from "../../lib/util";
import { isLocalUrl } from "../../lib/origin";
import { maskSecret, decryptSecret } from "../../lib/secrets";
import {
  BRAIN_KINDS,
  KIND_SPECS,
  provisionElevenLabs,
  serverBrains,
  testBrain,
  voiceConnections,
  type BrainKind,
  type VoiceConnectionRow,
} from "../../voice/brains";
import { provisionVapi } from "../../voice/handoff/vapi";
import { toolApiKey } from "../../voice/handoff/toolapi";
import { findBrain, issueVoiceTestToken } from "../../voice/voicetest";
import { sipStatus } from "../../voice/sip/ua";
import { brainScores } from "../../voice/braintest";
import { join } from "node:path";
import { current, go, hidden } from "../ctx";
import { describeState, keyHealth, keyUsable, reportKeyFailure } from "../../ai/keys";
import { brainKey } from "../../voice/brains";
import { voiceTier } from "../../voice/live";
import { properties } from "../../repo";
import { ago, badge, confirmForm, copyField, field, href, icon, input, layout, pageHead, panel, sheet } from "../ui";

const ENGINE_PREFIX: Record<BrainKind, string> = { gemini: "Gemini%", openai: "OpenAI%", elevenlabs: "ElevenLabs%", local: "Self-hosted%", vapi: "vapi" };

/** Last 30 days of real calls answered by this kind of brain. */
export function engineStats(propertyId: number, kind: BrainKind) {
  const since = new Date(Date.now() - 30 * 86400e3).toISOString();
  return db
    .query<{ n: number; first: number | null; tools: number | null; errs: number | null; booked: number }, [number, string, string]>(
      `SELECT COUNT(*) AS n, AVG(first_audio_ms) AS first, SUM(tool_calls) AS tools, SUM(tool_errors) AS errs, SUM(booking_id IS NOT NULL) AS booked
       FROM calls WHERE property_id = ? AND engine LIKE ? AND started_at >= ? AND mode != 'voice-test'`,
    )
    .get(propertyId, ENGINE_PREFIX[kind], since)!;
}

function statsLine(propertyId: number, kind: BrainKind): string {
  const s = engineStats(propertyId, kind);
  if (!s.n) return "No calls in the last 30 days.";
  const parts = [`${s.n} call${s.n === 1 ? "" : "s"} in 30 days`, `${s.booked} booked`];
  if (s.first != null) parts.push(`starts talking in ${(s.first / 1000).toFixed(1)} s`);
  if (s.tools) parts.push(`${Math.round((100 * (s.tools - (s.errs ?? 0))) / s.tools)}% of bookings steps worked`);
  return parts.join(", ") + ".";
}

const statusBadge = (row: VoiceConnectionRow) =>
  !row.enabled ? badge("muted", "Off") : row.status === "ok" ? badge("ok", "Working") : row.status === "error" ? badge("bad", "Not working") : badge("warn", "Not tested");

/** The panel at the top of Connections. */
export async function voiceBrainPanel(p: Property): Promise<string> {
  const rows = voiceConnections.forProperty(p.id);
  const sip = sipStatus();
  const act = (id: number, what: string) => href(`/dashboard/voice/${id}/${what}`, p);
  const order = (i: number) => (i === 0 ? "Answers calls" : `Backup ${i}`);
  let list = "";
  let enabledIndex = 0;
  for (const [i, row] of rows.entries()) {
    const spec = KIND_SPECS[row.kind];
    const s = voiceConnections.settings(row);
    const key = maskSecret(await decryptSecret(row.secret));
    const role = row.enabled ? order(enabledIndex++) : "Switched off";
    const detail = [
      spec.way === "handoff" ? (s.sipUri ? `Calls are handed to ${h(s.sipUri)}.` : "Not set up yet: press Set up.") : "",
      key ? `Key ${h(key)}.` : "",
      row.status_detail ? `${h(row.status_detail)}${row.checked_at ? ` (${ago(row.checked_at)})` : ""}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const canTalk = spec.way === "brain" && row.enabled;
    list += `<div class="int brain-row"><span class="int-logo">${h(spec.name.slice(0, 2))}</span>
<div><div class="row-t">${h(row.label || spec.name)} ${statusBadge(row)} ${keyBadge(`conn:${row.id}`)} <span class="muted small">${role}</span></div>
<p class="muted small">${detail}</p>${keyNote(`conn:${row.id}`)}<p class="muted small">${statsLine(p.id, row.kind)}</p></div>
<div class="brain-a">
${canTalk ? `<button class="btn btn-sm" type="button" data-talk="conn:${row.id}" data-name="${h(row.label || spec.name)}">${icon("mic", 14)}Talk to it</button>` : ""}
${row.kind === "vapi" ? `<form method="post" action="${act(row.id, "setup")}"><button class="btn btn-sm${s.sipUri ? " btn-quiet" : ""}">${s.sipUri ? "Set up again" : "Set up"}</button></form>` : ""}
<form method="post" action="${act(row.id, "test")}"><button class="btn btn-quiet btn-sm">${icon("refresh", 14)}Test</button></form>
<form method="post" action="${act(row.id, "up")}"><button class="btn-icon" aria-label="Move up"${i === 0 ? " disabled" : ""}>${icon("up", 16)}</button></form>
<form method="post" action="${act(row.id, "down")}"><button class="btn-icon" aria-label="Move down"${i === rows.length - 1 ? " disabled" : ""}>${icon("down", 16)}</button></form>
<form method="post" action="${act(row.id, "toggle")}"><button class="btn btn-quiet btn-sm">${row.enabled ? "Switch off" : "Switch on"}</button></form>
${confirmForm(act(row.id, "delete"), "Remove", `Simu Desk will stop using ${spec.name}. Its key is deleted from this server.`, { title: `Remove ${spec.name}?`, confirmLabel: "Remove", cls: "btn btn-quiet btn-sm" })}
</div></div>`;
  }

  const defaults = serverBrains();
  const fallback = rows.some((r) => r.enabled)
    ? ""
    : `<div class="int"><span class="int-logo">${icon("volume", 18)}</span><div><div class="row-t">${
        defaults.length ? `Server default: ${h(defaults.map((b) => b.label).join(", then "))} ${badge("ok", "In use")}` : `No voice brain ${badge("bad", "Calls can't be answered")}`
      }</div><p class="muted small">${
        defaults.length ? "Set by whoever installed Simu Desk. Connect your own below to choose the voice, the provider and who pays for it." : "Connect one below, or set GEMINI_API_KEY in the server settings."
      }</p></div>${defaults.length ? `<div class="brain-a"><button class="btn btn-sm" type="button" data-talk="${h(defaults[0]!.id)}" data-name="${h(defaults[0]!.label)}">${icon("mic", 14)}Talk to it</button></div>` : "<span></span>"}</div>`;

  const choose = BRAIN_KINDS.map(
    (k) => `<button class="kind-card" type="button" data-open="add-brain-${k}"><b>${h(KIND_SPECS[k].name)}</b><span class="muted small">${h(KIND_SPECS[k].blurb)}</span></button>`,
  ).join("");
  const sipNote = sip?.registered ? "" : `<p class="muted small brain-note">${icon("info", 14, "inl")}Natural back-and-forth needs the built-in SIP phone (SIP_USERNAME / SIP_PASSWORD). Without it, calls use the turn-by-turn voice flow and these brains are only used for Talk to it.</p>`;

  const scores = brainScores(p.id);
  const sec = (ms: number | null) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)} s`);
  const compare = `<div class="brain-add"><div class="row-t">Which brain is best for this lodge? ${compareRunning ? badge("info", "Comparing now…") : ""}</div>
<p class="muted small">A practice caller rings each brain with the same booking calls in English and Swahili, on a copy of your data. Takes a few minutes; no real bookings, texts or M-Pesa prompts.</p>
${
  scores.length
    ? `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>Brain</th><th>Booked</th><th>First words</th><th>Replies in</th><th>Steps worked</th><th>Tested</th></tr></thead><tbody>${scores
        .map((s) => `<tr><td>${h(s.brain)}</td><td>${s.bookedPct}%</td><td>${sec(s.firstAudioMs)}</td><td>${sec(s.avgReplyMs)}</td><td>${s.stepSuccessPct == null ? "–" : `${s.stepSuccessPct}%`}</td><td>${ago(s.lastRun)}</td></tr>`)
        .join("")}</tbody></table></div>`
    : ""
}
<form method="post" action="${href("/dashboard/voice/compare", p)}" style="margin-top:10px"><button class="btn btn-quiet btn-sm"${compareRunning ? " disabled" : ""}>${icon("sparkle", 14)}${scores.length ? "Compare again" : "Compare brains"}</button></form></div>`;

  const tier = voiceTier(p);
  const tierOpt = (v: string, label: string) => `<option value="${v}"${v === tier ? " selected" : ""}>${label}</option>`;
  const tierForm = `<div class="brain-add" id="voice-tier"><form method="post" action="${href("/dashboard/voice/tier", p)}" class="form">
${field(
  "Call voice",
  `<select name="voice_tier">${tierOpt("standard", "Standard: natural conversation (recommended)")}${tierOpt("economy", "Economy: turn-by-turn, lower AI cost")}</select>`,
  "Standard talks and listens at the same time, so guests can interrupt like on a normal call. Economy listens, then answers: a short pause between turns, lower AI cost per minute. Either way, if the first choice can't answer, the other takes the call.",
)}<button class="btn btn-quiet btn-sm">Save</button></form></div>`;

  return panel(
    "Voice brain",
    `${fallback}${list}${sipNote}${tierForm}${compare}<div class="brain-add"><p class="field-l">Connect a brain</p><div class="kind-grid">${choose}</div></div>`,
    { flush: true, sub: "The AI that talks to callers. If the first can't answer, the next one takes the call.", id: "voice" },
  );
}

export function voiceBrainSheets(p: Property): string {
  const sheets = BRAIN_KINDS.map((k) => {
    const spec = KIND_SPECS[k];
    const fields = spec.fields
      .map((f) => field(h(f.label), input(f.key, "", `${f.secret ? 'type="password" autocomplete="off"' : ""} ${f.required ? "required" : ""} placeholder="${h(f.placeholder ?? "")}"`), f.help ? h(f.help) : ""))
      .join("");
    const extra =
      k === "vapi" && isLocalUrl(config.publicBaseUrl)
        ? `<p class="small" style="color:var(--clay)">Vapi has to reach this server over the internet. Open the dashboard through your public address first.</p>`
        : k === "elevenlabs"
          ? `<p class="muted small">Simu Desk creates an agent with the booking tools in your ElevenLabs account. It's replaced by your lodge's prompt on every call.</p>`
          : "";
    return sheet(
      `add-brain-${k}`,
      `Connect ${h(spec.name)}`,
      `<form method="post" action="${href("/dashboard/voice/add", p)}" class="form">${hidden("kind", k)}<p class="muted small">${h(spec.keyHelp)}</p>${extra}${fields}
${field("Name", input("label", "", `placeholder="${h(spec.name)}"`), "Optional. Shown here and on calls.")}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">Connect and test</button></div></form>`,
      { sub: spec.blurb },
    );
  }).join("");
  return sheets + talkSheet();
}

/** Tool API card for other voice platforms. */
export function toolApiPanel(p: Property, origin: string): string {
  return panel(
    "Booking tools for other voice platforms",
    `<div class="panel-b prose small"><p>Using Retell, Bland or your own agent? Point its tools at Simu Desk so it books with the same rules, rooms and M-Pesa deposits.</p>
<div class="grid g-2" style="gap:16px;margin-top:10px"><div><p class="field-l">Tool descriptions (OpenAPI)</p>${copyField(`${origin}/api/tools/${p.slug}/openapi.json`, "Copy link")}</div>
<div><p class="field-l">Key (send as Authorization: Bearer)</p>${copyField(toolApiKey(p), "Copy key")}</div></div></div>`,
    { flush: true },
  );
}

function talkSheet(): string {
  return sheet(
    "talk",
    `<span id="talk-name">Talk to the receptionist</span>`,
    `<div class="talk"><p class="muted small" id="talk-state">Press Start and speak as a guest would. Bookings you make here are real holds: cancel them afterwards.</p>
<div class="talk-log" id="talk-log" aria-live="polite"></div>
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close id="talk-stop">Close</button><button type="button" class="btn" id="talk-go">${icon("mic", 15)}Start</button></div></div>
<script>${TALK_JS}</script>`,
  );
}

// Browser side of Talk to it: mic → 16 kHz PCM16 → WebSocket; 24 kHz PCM16 back → speakers.
const TALK_JS = `(()=>{
const $=s=>document.querySelector(s);let ws=null,ctx=null,out=null,stream=null,node=null,at=0,srcs=[],brain='';
const log=(t,cls)=>{const d=document.createElement('p');d.className='talk-l '+(cls||'');d.textContent=t;$('#talk-log').append(d);$('#talk-log').scrollTop=1e9};
const state=t=>$('#talk-state').textContent=t;
document.querySelectorAll('[data-talk]').forEach(b=>b.addEventListener('click',()=>{brain=b.dataset.talk;$('#talk-name').textContent='Talk to '+b.dataset.name;$('#talk-log').innerHTML='';state('Press Start and speak as a guest would. Bookings you make here are real holds: cancel them afterwards.');$('#talk-go').disabled=false;document.getElementById('talk').showModal()}));
function stop(){try{ws&&ws.close()}catch{}ws=null;stream&&stream.getTracks().forEach(t=>t.stop());stream=null;try{ctx&&ctx.close()}catch{}try{out&&out.close()}catch{}ctx=out=null;srcs=[];$('#talk-go').disabled=false}
$('#talk-stop').addEventListener('click',stop);document.getElementById('talk').addEventListener('close',stop);
function play(buf){const i16=new Int16Array(buf);const f=new Float32Array(i16.length);for(let i=0;i<i16.length;i++)f[i]=i16[i]/32768;const b=out.createBuffer(1,f.length,24000);b.copyToChannel(f,0);const s=out.createBufferSource();s.buffer=b;s.connect(out.destination);at=Math.max(at,out.currentTime+0.05);s.start(at);at+=b.duration;srcs.push(s);s.onended=()=>{srcs=srcs.filter(x=>x!==s)}}
$('#talk-go').addEventListener('click',async()=>{
 $('#talk-go').disabled=true;state('Connecting…');
 try{
  const p=new URLSearchParams(location.search);p.set('brain',brain);
  const r=await fetch('/dashboard/voice/token?'+p);const j=await r.json();if(!r.ok)throw new Error(j.error||'Could not start');
  stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,channelCount:1}});
  ctx=new AudioContext({sampleRate:16000});out=new AudioContext({sampleRate:24000});at=0;
  const code='class P extends AudioWorkletProcessor{process(i){const c=i[0][0];if(c){const o=new Int16Array(c.length);for(let k=0;k<c.length;k++){const v=Math.max(-1,Math.min(1,c[k]));o[k]=v*32767}this.port.postMessage(o.buffer,[o.buffer])}return true}}registerProcessor("p",P)';
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code],{type:'text/javascript'})));
  node=new AudioWorkletNode(ctx,'p');ctx.createMediaStreamSource(stream).connect(node);
  ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/voice-test?token='+j.token);ws.binaryType='arraybuffer';
  let pend=[],n=0;node.port.onmessage=e=>{pend.push(new Int16Array(e.data));n+=e.data.byteLength/2;if(n>=1600&&ws&&ws.readyState===1){const a=new Int16Array(n);let o=0;for(const x of pend){a.set(x,o);o+=x.length}ws.send(a.buffer);pend=[];n=0}};
  ws.onmessage=e=>{if(typeof e.data!=='string')return play(e.data);const m=JSON.parse(e.data);
   if(m.type==='clear'){srcs.forEach(s=>{try{s.stop()}catch{}});srcs=[];at=0}
   else if(m.type==='brain')state('Connecting to '+m.text+'…');
   else if(m.type==='ready')state('Connected to '+m.text+'. Speak now.');
   else if(m.type==='transcript')log((m.role==='guest'?'You: ':'Receptionist: ')+m.text,m.role);
   else if(m.type==='tool')log('⚙ '+m.text,'tool');
   else if(m.type==='failed'){state('Could not connect: '+m.text);stop()}
   else if(m.type==='ended'){state(m.text);}};
  ws.onclose=()=>{if(ws){state('Call ended.');stop()}};
 }catch(e){state(e.message||String(e));stop()}
});})();`;


let compareRunning = false;

export function registerVoice(r: Hono) {
  r.post("/dashboard/voice/tier", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const voice_tier = f.voice_tier === "economy" ? "economy" : "standard";
    properties.update(p.id, { voice_tier });
    return go(c, p, "/dashboard/integrations#voice-tier", {
      msg: voice_tier === "economy" ? "Calls now start on the economy voice. The natural-conversation brain stays behind it as a backup." : "Calls now start on the natural-conversation voice.",
    });
  });

  r.post("/dashboard/voice/compare", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    if (compareRunning) return go(c, p, "/dashboard/integrations#voice", { msg: "A comparison is already running." });
    const script = join(import.meta.dir, "../../../scripts/brain-test.ts");
    compareRunning = true;
    try {
      const proc = Bun.spawn(["bun", script, "--lodge", p.slug], { env: { ...process.env, DATABASE_PATH: config.databasePath }, stdout: "inherit", stderr: "inherit" });
      proc.exited.finally(() => (compareRunning = false));
    } catch (e) {
      compareRunning = false;
      return go(c, p, "/dashboard/integrations#voice", { err: `Could not start the comparison: ${(e as Error).message}` });
    }
    return go(c, p, "/dashboard/integrations#voice", { msg: "Comparison started. It takes a few minutes; refresh this page to see the results." });
  });

  const back = (c: any, p: any, flash: { msg?: string; err?: string } = {}) => go(c, p, "/dashboard/integrations#voice", flash);
  const own = (c: any) => {
    const p = current(c);
    const row = voiceConnections.byId(Number(c.req.param("id")));
    return p && row && row.property_id === p.id ? { p, row } : null;
  };
  const check = async (row: VoiceConnectionRow, p: Property) => {
    const b = await findBrain(p.id, `conn:${row.id}`);
    if (!b) return { ok: false, detail: "Switched off" };
    const r = await testBrain(b);
    voiceConnections.setStatus(row.id, r.ok ? "ok" : "error", r.detail);
    // A passing test means the key works again; a quota or key error is recorded like on a call.
    if (r.ok) keyHealth.reset(`conn:${row.id}`);
    else reportKeyFailure(brainKey(b), r.detail);
    return r;
  };

  r.post("/dashboard/voice/add", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const kind = String(f.kind) as BrainKind;
    const spec = KIND_SPECS[kind];
    if (!spec) return back(c, p, { err: "Unknown voice brain." });
    const settings: Record<string, string> = {};
    let apiKey = "";
    for (const fs of spec.fields) {
      const v = String(f[fs.key] ?? "").trim();
      if (fs.required && !v) return back(c, p, { err: `${fs.label} is needed.` });
      if (fs.key === "apiKey") apiKey = v;
      else if (v) settings[fs.key] = v;
    }
    try {
      if (kind === "elevenlabs" && !settings.agentId) {
        const made = await provisionElevenLabs(apiKey, p.name, { language: settings.language, voiceId: settings.voiceId });
        settings.agentId = made.agentId;
      }
      if (kind === "vapi") {
        if (isLocalUrl(config.publicBaseUrl)) return back(c, p, { err: "Vapi needs to reach this server: open the dashboard through its public address, then connect again." });
        Object.assign(settings, await provisionVapi(apiKey, p, settings.region));
      }
    } catch (e) {
      return back(c, p, { err: e instanceof Error ? e.message : String(e) });
    }
    const row = await voiceConnections.add(p.id, kind, settings, apiKey, String(f.label ?? "").trim());
    const res = await check(row, p);
    return back(c, p, res.ok ? { msg: `${spec.name} connected. ${res.detail}.` } : { err: `${spec.name} added, but the test failed: ${res.detail}` });
  });

  r.post("/dashboard/voice/:id/test", async (c) => {
    const o = own(c);
    if (!o) return back(c, current(c));
    const res = await check(o.row, o.p);
    return back(c, o.p, res.ok ? { msg: res.detail } : { err: res.detail });
  });

  r.post("/dashboard/voice/:id/setup", async (c) => {
    const o = own(c);
    if (!o || o.row.kind !== "vapi") return back(c, current(c));
    if (isLocalUrl(config.publicBaseUrl)) return back(c, o.p, { err: "Vapi needs to reach this server: open the dashboard through its public address first." });
    try {
      const s = voiceConnections.settings(o.row);
      const made = await provisionVapi(await decryptSecret(o.row.secret), o.p, s.region);
      voiceConnections.updateSettings(o.row.id, { ...s, ...made });
      const res = await check(voiceConnections.byId(o.row.id)!, o.p);
      return back(c, o.p, res.ok ? { msg: `Vapi is set up: calls are handed to ${made.sipUri}.` } : { err: res.detail });
    } catch (e) {
      return back(c, o.p, { err: e instanceof Error ? e.message : String(e) });
    }
  });

  for (const [path, fn] of [
    ["up", (row: VoiceConnectionRow) => voiceConnections.move(row.id, -1)],
    ["down", (row: VoiceConnectionRow) => voiceConnections.move(row.id, 1)],
    ["toggle", (row: VoiceConnectionRow) => voiceConnections.setEnabled(row.id, !row.enabled)],
  ] as const) {
    r.post(`/dashboard/voice/:id/${path}`, (c) => {
      const o = own(c);
      if (o) fn(o.row);
      return back(c, current(c));
    });
  }

  r.post("/dashboard/voice/:id/delete", (c) => {
    const o = own(c);
    if (o) voiceConnections.remove(o.row.id);
    return back(c, current(c), o ? { msg: `${KIND_SPECS[o.row.kind].name} removed.` } : {});
  });

  r.get("/dashboard/voice/token", async (c) => {
    const p = current(c);
    const brainId = c.req.query("brain") ?? "";
    if (!p) return c.json({ error: "No lodge yet." }, 400);
    if (!(await findBrain(p.id, brainId))) return c.json({ error: "That voice brain isn't connected or is switched off." }, 404);
    return c.json({ token: issueVoiceTestToken(p.id, brainId) });
  });
}

/** "Used up" / "Running low" next to a brain whose key has a problem (nothing when it's fine). */
function keyBadge(ref: string): string {
  const k = keyHealth.get(ref);
  if (!k || k.state === "ok") return "";
  if (!keyUsable(ref)) return badge(k.state === "invalid" ? "bad" : k.state === "busy" ? "warn" : "bad", k.state === "invalid" ? "Key refused" : k.state === "busy" ? "Busy" : "Used up");
  return k.state === "low" ? badge("warn", "Running low") : "";
}
function keyNote(ref: string): string {
  const k = keyHealth.get(ref);
  if (!k || k.state === "ok" || (keyUsable(ref) && k.state !== "low")) return "";
  return `<p class="small" style="color:${k.state === "low" ? "var(--acacia-ink)" : "var(--clay)"}">${h(describeState(k))}. ${k.state === "low" ? "Top it up or add another key." : "Calls use the next key in this list meanwhile (you'll be asked first if switching is set to ask)."}</p>`;
}
