// Fast text language identification for guest turns (transcripts) and agent replies.
//
// Why not ask the model? Every turn would cost a round trip, and STT providers that do report a language
// (Gemini 3.5 Transcribe, Scribe) don't cover Kinyarwanda. This is a lexicon + spelling scorer tuned for the
// languages that actually share a phone line in East Africa, especially telling Kinyarwanda from Swahili (both
// Bantu, both with "mu-", "ku-", "na"). It returns "und" rather than guessing when there isn't enough evidence.
//
// Kinyarwanda spelling has clusters Swahili never uses (cy, jy, shy, nyw, pf, rw); Swahili has ch, th, dh, gh, ng'
// that Kinyarwanda doesn't; French has accents and qu/eau/oi; English has th/ing/tion and "the".

export interface Detection {
  lang: string; // ISO code, or "und"
  confidence: number; // 0..1, share of evidence for the winner
  /** Second language when the guest mixes two (code-switching). */
  secondary?: string;
  scores: Record<string, number>;
  evidence: number;
}

const words = (s: string) => new Set(s.trim().split(/\s+/));

// Strong markers (weight 2): words that almost only appear in that language on a lodge call.
const STRONG: Record<string, Set<string>> = {
  rw: words(
    "muraho mwaramutse mwiriwe amakuru murakoze urakoze yego oya nibyo sibyo ndashaka nifuza mfite mufite murafite icyumba ibyumba ijoro amajoro amafaranga angahe ryari cyangwa ntabwo nitwa ryanjye abashyitsi umunsi iminsi ejobundi icyumweru ukwezi rwose cyane mbese ndabyumva murabeho mugire mwihangane mumbabarire kwishyura gufata kubika igiciro ifunguro imodoka itariki babiri batatu bane batanu gatandatu karindwi umunani icyenda kabiri gatatu gatanu",
  ),
  sw: words(
    "habari hujambo jambo sijambo karibu asante shukrani tafadhali naomba samahani ndiyo ndio hapana nataka ninataka tunataka chumba vyumba usiku kesho jana bei ngapi shilingi malipo kulipa wawili watatu wanne watano jumatatu jumanne jumatano alhamisi ijumaa jumamosi jumapili jina langu ninaweza unaweza nitakuja tutakuja chakula kitanda tuna mna kuna",
  ),
  fr: words(
    "bonjour bonsoir merci oui voudrais réserver réservation chambre chambres nuit nuits combien prix coûte personnes demain aujourd'hui vendredi samedi dimanche plaît avez petit-déjeuner disponible arrivée départ acompte pouvez",
  ),
  en: words(
    "hello hi thanks thank please yes would like want need book booking reserve reservation room rooms night nights how much many price cost guests tomorrow today tonight weekend friday saturday sunday available breakfast deposit the",
  ),
};

// Common words (weight 1).
const COMMON: Record<string, Set<string>> = {
  rw: words("ese ubu nonaha ndi turi bari nshaka hari kuri muri ariko kandi kugira ngo kuko niba iki gute abantu umuntu abana hoteli amazi telefoni nimero umwe rimwe kane mbere uyu munsi ejo mwakoze sinzi ndumva izina nzaza tuzaza"),
  sw: words("sawa nina siku wiki mwezi leo pesa watu mtu moja mbili tatu nne tano sita saba nane tisa kumi kwa hii hiyo gani wapi lini vipi nini kama lakini pia sana kuja maji gari uko niko iko kupata bafu yangu wangu"),
  fr: words("je j'ai veux vous est-ce que pour avec le la les des une un mon nom appelle deux trois quatre ce soir semaine lundi s'il non payer c'est"),
  en: words("i i'm i'd you have do is a for with and can could what when where my name good morning evening two three four check pay no people"),
};

const FEATURES: Record<string, RegExp[]> = {
  rw: [/cy/, /jy/, /shy/, /nyw/, /pf/, /^rw|[^a]rw/, /^nda|^ndi|^tura|^mura/],
  sw: [/ch/, /th[aeiou]/, /dh/, /gh/, /ng'/],
  fr: [/[éèêàçùâîôû]/, /qu/, /eau/, /oi/, /^l'|^d'|^j'|^c'/],
  en: [/th/, /ing$/, /tion$/, /^wh/, /'s$|'re$|'ll$/],
};

const LANGS = ["en", "sw", "rw", "fr"] as const;

function tokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().replace(/[’`]/g, "'").replace(/[^\p{L}\p{M}'\- ]+/gu, " ").split(/\s+/)) {
    const t = raw.replace(/^['-]+|['-]+$/g, "");
    if (!t) continue;
    out.push(t);
    // "cy'abantu", "m'appelle", "avez-vous": also score the parts.
    if (/['-]/.test(t)) out.push(...t.split(/['-]/).filter((x) => x.length > 1));
  }
  return out;
}

export function detectLanguage(text: string, candidates: readonly string[] = LANGS): Detection {
  const scores: Record<string, number> = {};
  for (const l of candidates) scores[l] = 0;
  const toks = tokens(text);
  for (const t of toks) {
    for (const l of candidates) {
      if (STRONG[l]?.has(t)) scores[l]! += 2;
      else if (COMMON[l]?.has(t)) scores[l]! += 1;
      // Spelling features only on longer words, so "the" vs "ch" noise from names stays small.
      if (t.length >= 4) for (const re of FEATURES[l] ?? []) if (re.test(t)) scores[l]! += 0.5;
    }
  }
  // East African callers drop English words into Kinyarwanda/Swahili/French sentences far more than the reverse:
  // when another language has real evidence, English counts a little less, so the sentence's own language wins.
  if (scores.en && Object.entries(scores).some(([l, v]) => l !== "en" && v >= 3)) scores.en *= 0.85;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const evidence = ranked.reduce((s, [, v]) => s + v, 0);
  const [top, second] = ranked;
  if (!top || top[1] < 1.5 || evidence === 0) return { lang: "und", confidence: 0, scores, evidence };
  const confidence = top[1] / evidence;
  const out: Detection = { lang: top[0], confidence, scores, evidence };
  if (second && second[1] >= 2 && second[1] / evidence >= 0.25) out.secondary = second[0];
  return out;
}

// ── Explicit requests: "in English please", "en français", "kwa Kiswahili", "mu Kinyarwanda" ──
const REQUESTS: Array<[string, RegExp]> = [
  ["rw", /\b(mu|ku) ?kinyarwanda\b|\bikinyarwanda\b|\bin kinyarwanda\b|\bkinyarwanda(,)? (please|tafadhali|s'il vous plaît)\b|^\s*kinyarwanda\s*[.!?]?\s*$/i],
  ["fr", /\ben fran[cç]ais\b|\bparle[sz]?(-| )vous fran[cç]ais\b|\bparler fran[cç]ais\b|\bin french\b|\bfrench,? please\b|^\s*fran[cç]ais\s*[.!?]?\s*$/i],
  ["sw", /\bkwa kiswahili\b|\bkiswahili,? tafadhali\b|\b(unaongea|ongea|unazungumza) kiswahili\b|\bin swahili\b|\bswahili,? please\b|^\s*kiswahili\s*[.!?]?\s*$/i],
  ["en", /\bin english\b|\benglish,? please\b|\b(do|can) you speak english\b|\bplease speak english\b|\bspeak english,? please\b|\bparle[sz]?(-| )vous anglais\b|\bkwa kiingereza\b|\bmu cyongereza\b|^\s*english\s*[.!?]?\s*$/i],
];

/** A language the guest explicitly asked for, if any. */
export function requestedLanguage(text: string): string | null {
  for (const [lang, re] of REQUESTS) if (re.test(text)) return lang;
  return null;
}
