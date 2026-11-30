// Native-speaker review kit (/review/<token>): a phone-friendly page the operator sends to native speakers.
// They (1) listen to every fixed phrase and real receptionist replies in their language and rate them, suggest
// better wording, and (2) record a few guest sentences, which become real phone-audio test data for
// `bun run lang-eval`. No account needed; the link only works for one language and can be revoked.
import { Hono } from "hono";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { db, nowIso } from "../../db";
import { escapeHtml as h, log } from "../../lib/util";
import { CSS } from "../styles";
import { languageName, language } from "../../lang/languages";
import { PACKS, PHRASE_KEYS, phrase, type PhraseKey } from "../../lang/phrases";
import { UTTERANCES } from "../../lang/corpus";
import { mediaDir, synthesize } from "../../ai/tts";
import { withUsage } from "../../governance";

export const reviewRoutes = new Hono();

/** Example values shown in place of {placeholders}; turned back into placeholders when a correction is saved. */
export const SAMPLE: Record<string, string> = {
  lodge: "Lake Kivu Lodge",
  owner: "Diane",
  ref: "SD-7K3Q",
  room: "Lake View Room",
  in: "Fri 5 Dec",
  out: "Sun 7 Dec",
  n: "2",
  guests: "2",
  total: "RWF 120,000",
  deposit: "RWF 36,000",
  balance: "RWF 84,000",
  checkin: "14:00",
  directions: "From Gisenyi take the lake road 3 km north.",
  money_app: "MTN MoMo",
  wa_link: "wa.me/call/250788123456",
  phone: "+250 788 123 456",
  reason: "request cancelled",
  receipt: "",
  number: "+250 788 123 456",
};

/** Phrases a caller hears (sms.* are texts: reviewed for wording only). */
const spoken = (k: PhraseKey) => !k.startsWith("sms.");

interface Link {
  token: string;
  lang: string;
  revoked: number;
}
const link = (token: string) => db.query<Link, [string]>("SELECT token, lang, revoked FROM review_links WHERE token = ?").get(token);

function sampleText(lang: string, key: PhraseKey): string {
  return phrase(lang, key, key === "menu_item" ? { ...SAMPLE, n: 1 } : SAMPLE);
}

/** "Murakaza neza kuri Lake Kivu Lodge" → "Murakaza neza kuri {lodge}". */
export function toTemplate(text: string, key: PhraseKey, lang: string): string {
  let out = text;
  const vars = [...(PACKS[lang]?.text[key] ?? "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
  for (const v of vars) {
    const sample = v === "n" && key === "menu_item" ? "1" : SAMPLE[v];
    if (sample) out = out.split(sample).join(`{${v}}`);
  }
  return out;
}

reviewRoutes.get("/review/:token", (c) => {
  const l = link(c.req.param("token"));
  if (!l || l.revoked) return c.html(shell("Link not active", `<p class="prose">This review link has expired. Ask the person who sent it for a new one.</p>`), 404);
  const name = languageName(l.lang);
  const native = language(l.lang)?.native ?? name;
  const replies = db.query<{ id: number; text: string; context: string }, [string]>("SELECT id, text, context FROM language_samples WHERE lang = ? AND kind = 'reply' ORDER BY id DESC LIMIT 15").all(l.lang);
  const rate = (kind: string, key: string, text: string, audio: boolean) => `<article class="rv-item" data-kind="${kind}" data-key="${h(key)}" data-text="${h(text)}">
<p class="rv-text">${h(text)}</p>${audio ? `<audio controls preload="none" src="/review/${l.token}/audio?kind=${kind}&key=${encodeURIComponent(key)}"></audio>` : ""}
<div class="rv-q">${audio ? stars("natural", "Sounds natural") + stars("clear", "Easy to understand") : ""}
<fieldset class="rv-yn"><legend>Is this correct ${h(native)}?</legend><label><input type="radio" name="correct" value="1"> Yes</label><label><input type="radio" name="correct" value="0"> No</label></fieldset>
<label class="field"><span class="field-l">Better wording (optional)</span><textarea name="correction" rows="2" placeholder="How a ${h(name)}-speaking receptionist would say it"></textarea></label>
<button type="button" class="btn btn-sm" data-save>Save</button> <span class="muted small" data-state></span></div></article>`;

  const phraseItems = PHRASE_KEYS.map((k) => rate("phrase", k, sampleText(l.lang, k), spoken(k))).join("");
  const replyItems = replies.length
    ? replies.map((r) => rate("reply", String(r.id), r.text, true)).join("")
    : `<p class="muted small">No receptionist replies collected yet. They appear here after the operator runs a language test.</p>`;
  const prompts = UTTERANCES.filter((u) => u.lang === l.lang)
    .map(
      (u) => `<article class="rv-item rv-rec" data-key="${h(u.key)}"><p class="rv-text">${h(u.text)}</p><p class="muted small">Say it the way a guest would on the phone. If the sentence sounds wrong, say it the right way and write what you said below.</p>
<label class="field"><span class="field-l">What I actually said (if different)</span><input name="said" maxlength="300"></label>
<button type="button" class="btn btn-sm" data-rec>● Record</button> <span class="muted small" data-state></span></article>`,
    )
    .join("");

  const body = `<header class="rv-head"><h1>Help Simu Desk speak ${h(name)}</h1>
<p class="prose">Simu Desk is a phone receptionist for hotels and lodges. Before it answers guests in ${h(name)}, native speakers check how it sounds. It takes about 15 minutes; do as much as you can. Thank you!</p>
<label class="field"><span class="field-l">Your first name</span><input id="rv-name" maxlength="40" autocomplete="given-name" placeholder="So we can thank you"></label></header>
<section><h2>1. Fixed phrases</h2><p class="muted small">Greetings, keypad prompts and text messages. Text messages have no audio. ${PACKS[l.lang]?.reviewed ? "" : "These were written without a native speaker, so corrections are very welcome."}</p>${phraseItems}</section>
<section><h2>2. Receptionist replies</h2><p class="muted small">Real answers the receptionist gave to test calls.</p>${replyItems}</section>
<section><h2>3. Record guest sentences</h2><p class="muted small">Your recordings help test how well Simu Desk hears ${h(name)} on the phone. Use your phone, in a normal room. Recordings are kept only for testing.</p>${prompts}</section>`;
  return c.html(shell(`Review ${name}`, body, l.token));
});

const stars = (name: string, label: string) =>
  `<fieldset class="rv-stars"><legend>${label}</legend>${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="${name}" value="${n}"><span>${n}</span></label>`).join("")}</fieldset>`;

reviewRoutes.post("/review/:token/rate", async (c) => {
  const l = link(c.req.param("token"));
  if (!l || l.revoked) return c.json({ error: "Link not active" }, 404);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const kind = b.kind === "reply" ? "reply" : "phrase";
  const key = String(b.key ?? "").slice(0, 60);
  if (kind === "phrase" && !(PHRASE_KEYS as string[]).includes(key)) return c.json({ error: "Unknown item" }, 400);
  const itemKind = kind === "phrase" && spoken(key as PhraseKey) && b.natural ? "tts" : kind;
  const score = (v: unknown) => (Number(v) >= 1 && Number(v) <= 5 ? Math.round(Number(v)) : null);
  let correction = String(b.correction ?? "").trim().slice(0, 400);
  if (correction && kind === "phrase") correction = toTemplate(correction, key as PhraseKey, l.lang);
  const reviewer = String(b.reviewer ?? "").trim().slice(0, 40) || "anonymous";
  const text = kind === "phrase" ? PACKS[l.lang]!.text[key as PhraseKey] : String(db.query<{ text: string }, [number]>("SELECT text FROM language_samples WHERE id = ?").get(Number(key))?.text ?? "");
  const row = { token: l.token, lang: l.lang, kind: itemKind, key, text, natural: score(b.natural), clear: score(b.clear), correct: b.correct === "1" ? 1 : b.correct === "0" ? 0 : null, correction, reviewer, at: nowIso() };
  db.query(
    `INSERT INTO language_reviews (token, lang, item_kind, item_key, item_text, rating_natural, rating_clear, correct, correction, reviewer, created_at)
     VALUES ($token, $lang, $kind, $key, $text, $natural, $clear, $correct, $correction, $reviewer, $at)
     ON CONFLICT(token, reviewer, item_kind, item_key) DO UPDATE SET rating_natural = excluded.rating_natural, rating_clear = excluded.rating_clear,
       correct = excluded.correct, correction = excluded.correction, created_at = excluded.created_at`,
  ).run(row);
  // A spoken phrase gets both a voice rating (tts) and a wording check (phrase).
  if (itemKind === "tts")
    db.query(
      `INSERT INTO language_reviews (token, lang, item_kind, item_key, item_text, correct, correction, reviewer, created_at) VALUES ($token, $lang, 'phrase', $key, $text, $correct, $correction, $reviewer, $at)
       ON CONFLICT(token, reviewer, item_kind, item_key) DO UPDATE SET correct = excluded.correct, correction = excluded.correction, created_at = excluded.created_at`,
    ).run(row);
  return c.json({ ok: true });
});

reviewRoutes.get("/review/:token/audio", async (c) => {
  const l = link(c.req.param("token"));
  if (!l || l.revoked) return c.text("not found", 404);
  const kind = c.req.query("kind");
  const key = String(c.req.query("key") ?? "");
  let text = "";
  if (kind === "phrase" && (PHRASE_KEYS as string[]).includes(key)) text = sampleText(l.lang, key as PhraseKey);
  if (kind === "reply") text = db.query<{ text: string }, [number, string]>("SELECT text FROM language_samples WHERE id = ? AND lang = ?").get(Number(key), l.lang)?.text ?? "";
  if (!text) return c.text("not found", 404);
  const id = await withUsage({ propertyId: null, sessionId: `review-${l.token}`, test: true }, () => synthesize(text, l.lang)).catch(() => null);
  return id ? c.redirect(`/media/${id}`) : c.text("Audio isn't available right now.", 503);
});

const clipsDir = () => join(mediaDir, "..", "review-clips");

reviewRoutes.post("/review/:token/clip", async (c) => {
  const l = link(c.req.param("token"));
  if (!l || l.revoked) return c.json({ error: "Link not active" }, 404);
  const key = String(c.req.query("key") ?? "");
  const utterance = UTTERANCES.find((u) => u.key === key && u.lang === l.lang);
  if (!utterance) return c.json({ error: "Unknown sentence" }, 400);
  const n = db.query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM review_clips WHERE token = ?").get(l.token)!.n;
  if (n >= 300) return c.json({ error: "This link has collected enough recordings. Thank you!" }, 429);
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (buf.byteLength < 2000 || buf.byteLength > 3_000_000 || String.fromCharCode(...buf.slice(0, 4)) !== "RIFF") return c.json({ error: "Recording missing or too long" }, 400);
  const reviewer = String(c.req.header("x-reviewer") ?? "").slice(0, 40) || "anonymous";
  const said = String(c.req.header("x-said") ? decodeURIComponent(c.req.header("x-said")!) : "").trim().slice(0, 300);
  const dir = join(clipsDir(), l.lang);
  mkdirSync(dir, { recursive: true });
  const file = `${key.replace(/[^\w.-]/g, "")}-${Date.now()}.wav`;
  await Bun.write(join(dir, file), buf);
  db.query("INSERT INTO review_clips (token, lang, prompt_key, reference, file, bytes, reviewer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    l.token,
    l.lang,
    key,
    said || utterance.text,
    join(l.lang, file),
    buf.byteLength,
    reviewer,
    nowIso(),
  );
  log.info(`review clip ${l.lang}/${file} from ${reviewer}`);
  return c.json({ ok: true });
});

export const reviewClipsDir = clipsDir;

function shell(title: string, body: string, token = ""): string {
  return `<!doctype html><html lang="${token ? "" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${h(title)} · Simu Desk</title><link rel="icon" href="/logo.svg"><style>${CSS}
.rv{max-width:720px;margin:0 auto;padding:24px 18px 80px;display:grid;gap:28px}.rv-head{display:grid;gap:12px}.rv h1{font-size:26px;line-height:1.2}.rv h2{font-size:19px;margin:0 0 6px}
.rv section{display:grid;gap:12px}.rv-item{border:1px solid var(--line2);border-radius:var(--r-m);padding:14px;background:var(--surface);display:grid;gap:10px}
.rv-text{font-size:16.5px;line-height:1.5}.rv-item audio{width:100%}.rv-q{display:grid;gap:10px}
.rv-stars,.rv-yn{border:0;padding:0;margin:0;display:flex;gap:6px;flex-wrap:wrap;align-items:center}.rv-stars legend,.rv-yn legend{font-size:13px;color:var(--ink2);width:100%;margin-bottom:4px}
.rv-stars label{cursor:pointer}.rv-stars input{position:absolute;opacity:0}.rv-stars span{display:inline-grid;place-items:center;width:40px;height:40px;border-radius:999px;border:1px solid var(--line2);font-weight:650}
.rv-stars input:checked+span{background:var(--forest);color:#fff;border-color:var(--forest)}.rv-stars input:focus-visible+span{outline:2px solid var(--forest);outline-offset:2px}
.rv-yn label{display:flex;gap:6px;align-items:center;padding:6px 12px;border:1px solid var(--line2);border-radius:999px;cursor:pointer}.rv-yn input{width:auto;min-height:0;margin:0}
.rv-item.saved{border-color:var(--forest)}.rv-rec.saved{background:var(--forest-tint)}</style></head>
<body><main class="rv" data-token="${h(token)}">${body}</main>
${token ? `<script>${REVIEW_JS}</script>` : ""}</body></html>`;
}

// Saves ratings with fetch; records 16 kHz mono WAV in the browser (no codecs needed on the server).
const REVIEW_JS = `(()=>{const T=document.querySelector('main').dataset.token,nm=document.getElementById('rv-name');try{nm.value=localStorage.getItem('rv-name')||''}catch(e){}
nm.addEventListener('change',()=>{try{localStorage.setItem('rv-name',nm.value)}catch(e){}});
document.addEventListener('click',async e=>{const s=e.target.closest('[data-save]');if(!s)return;const it=s.closest('.rv-item'),st=it.querySelector('[data-state]'),v=n=>{const x=it.querySelector('input[name='+n+']:checked');return x?x.value:''};
st.textContent='Saving…';try{const r=await fetch('/review/'+T+'/rate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reviewer:nm.value,kind:it.dataset.kind,key:it.dataset.key,natural:v('natural'),clear:v('clear'),correct:v('correct'),correction:it.querySelector('textarea').value})});
const j=await r.json();if(j.ok){st.textContent='Saved ✓';it.classList.add('saved')}else st.textContent=j.error||'Could not save'}catch(err){st.textContent='Could not save: check your connection'}});
let rec=null;const RATE=16000;
function wav(samples){const b=new ArrayBuffer(44+samples.length*2),d=new DataView(b),w=(o,s)=>{for(let i=0;i<s.length;i++)d.setUint8(o+i,s.charCodeAt(i))};w(0,'RIFF');d.setUint32(4,36+samples.length*2,true);w(8,'WAVE');w(12,'fmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,RATE,true);d.setUint32(28,RATE*2,true);d.setUint16(32,2,true);d.setUint16(34,16,true);w(36,'data');d.setUint32(40,samples.length*2,true);for(let i=0;i<samples.length;i++){const s=Math.max(-1,Math.min(1,samples[i]));d.setInt16(44+i*2,s<0?s*0x8000:s*0x7fff,true)}return new Blob([b],{type:'audio/wav'})}
document.addEventListener('click',async e=>{const btn=e.target.closest('[data-rec]');if(!btn)return;const it=btn.closest('.rv-item'),st=it.querySelector('[data-state]');
if(rec&&rec.btn===btn){const r=rec;rec=null;r.stop();btn.textContent='● Record again';st.textContent='Uploading…';
const len=r.chunks.reduce((n,c)=>n+c.length,0),all=new Float32Array(len);let o=0;for(const c of r.chunks){all.set(c,o);o+=c.length}
const ratio=r.rate/RATE,out=new Float32Array(Math.floor(all.length/ratio));for(let i=0;i<out.length;i++)out[i]=all[Math.floor(i*ratio)];
try{const res=await fetch('/review/'+T+'/clip?key='+encodeURIComponent(it.dataset.key),{method:'POST',headers:{'Content-Type':'audio/wav','x-reviewer':nm.value,'x-said':encodeURIComponent(it.querySelector('input[name=said]').value)},body:wav(out)});const j=await res.json();
if(j.ok){st.textContent='Saved ✓';it.classList.add('saved')}else st.textContent=j.error||'Could not save'}catch(err){st.textContent='Could not upload: check your connection'}return}
if(rec)return;try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});const ctx=new (window.AudioContext||window.webkitAudioContext)();const src=ctx.createMediaStreamSource(stream);const proc=ctx.createScriptProcessor(4096,1,1);const chunks=[];
proc.onaudioprocess=ev=>chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));src.connect(proc);proc.connect(ctx.destination);
rec={btn,chunks,rate:ctx.sampleRate,stop:()=>{proc.disconnect();src.disconnect();stream.getTracks().forEach(t=>t.stop());ctx.close()}};btn.textContent='■ Stop';st.textContent='Recording…';
setTimeout(()=>{if(rec&&rec.btn===btn)btn.click()},15000)}catch(err){st.textContent='Microphone not available: '+err.message}});})();`;

