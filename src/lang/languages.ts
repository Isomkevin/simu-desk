// The language catalogue: which languages Simu Desk knows about, which markets they serve, and what each speech
// provider *documents* for them. Documentation is only a starting point: the status a lodge owner sees is
// computed in ./capability.ts from this plus measured evaluations and native-speaker reviews.
//
// Sources (checked November 2026; re-check when a provider changes its lists):
//  • gemini-live       Live API supported-languages table (99 languages) — ai.google.dev/gemini-api/docs/live-guide
//  • gemini-tts        Gemini 3.8 Flash TTS language list (130+) — ai.google.dev/gemini-api/docs/models/gemini-3.8-flash-tts
//  • gemini-transcribe Gemini 3.5 Transcribe BCP-47 table (~82 codes) — ai.google.dev/gemini-api/docs/models/gemini-3.5-transcribe
//  • gemini-text       "General-use models understand and respond in 100+ languages" — firebase.google.com/docs/ai-logic/models
//                      (Kinyarwanda is NOT in this list, even though Live and TTS list it.)
//  • elevenlabs-scribe Scribe v2 language table + accuracy tiers — elevenlabs.io/docs/overview/capabilities/speech-to-text
//  • omnilingual       Meta Omnilingual ASR 7B LLM-ASR per-language CER (Apache 2.0, self-hosted) —
//                      github.com/facebookresearch/omnilingual-asr/blob/main/per_language_results_table_7B_llm_asr.csv
//                      Benchmark CER is on clean read speech, not 8 kHz phone audio: treat it as an upper bound.
//  • google-translate  Cloud Translation NMT language table — cloud.google.com/translate/docs/languages
//
// Adding a language: add an entry here, a phrase pack in ./phrases.ts, words for ./detect.ts, then run
// `bun run lang-eval` and collect native-speaker reviews. Nothing else in the call code changes.

export type Capability = "stt" | "llm" | "tts" | "live";
export type Provider =
  | "gemini-live"
  | "gemini-tts"
  | "gemini-transcribe"
  | "gemini-audio"
  | "gemini-text"
  | "elevenlabs-scribe"
  | "omnilingual"
  | "google-translate"
  | "openai-compatible";

/** What a provider says about a language. "listed" = in the provider's official list; "tier" = provider's own accuracy band. */
export interface Documented {
  provider: Provider;
  listed: boolean;
  note?: string;
}

export interface LanguageDef {
  /** ISO 639-1 where one exists (rw, sw, fr), otherwise ISO 639-3 (luo, nyy). Used everywhere in Simu Desk. */
  code: string;
  name: string;
  /** What speakers call it. */
  native: string;
  /** Countries (ISO 3166 alpha-2) where it matters for hospitality, most important first. */
  markets: string[];
  /** BCP-47 tag for Google speech APIs. */
  bcp47: string;
  /** Meta Omnilingual ASR code and its published 7B CER / training hours. */
  omni?: { code: string; cer: number; hours: number };
  /** Documented support per capability, best first. */
  docs: Record<Capability, Documented[]>;
  /** Proven on real Simu Desk calls before this expansion (English and Swahili in Kenya). */
  production?: boolean;
  /** Major language with mature speech technology everywhere (no special handling needed). */
  highResource?: boolean;
  /** Assessment notes shown to the operator. */
  notes: string;
}

const L = (provider: Provider, listed = true, note?: string): Documented => ({ provider, listed, note });

export const LANGUAGES: LanguageDef[] = [
  {
    code: "en",
    name: "English",
    native: "English",
    markets: ["KE", "RW", "UG", "TZ", "NG", "GH", "ZA"],
    bcp47: "en-US",
    omni: { code: "eng_Latn", cer: 3.0, hours: 63591.5 },
    docs: {
      stt: [L("gemini-live"), L("gemini-transcribe"), L("gemini-audio"), L("elevenlabs-scribe")],
      llm: [L("gemini-text")],
      tts: [L("gemini-tts")],
      live: [L("gemini-live")],
    },
    production: true,
    highResource: true,
    notes: "Working language of Rwandan tourism and most international guests. In production on Kenyan calls.",
  },
  {
    code: "sw",
    name: "Swahili",
    native: "Kiswahili",
    markets: ["KE", "TZ", "UG", "RW", "BI", "CD"],
    bcp47: "sw-KE",
    omni: { code: "swh_Latn", cer: 2.8, hours: 461.8 },
    docs: {
      stt: [L("gemini-live"), L("gemini-transcribe", true, "sw-KE"), L("gemini-audio"), L("elevenlabs-scribe", true, "Scribe tier: high accuracy (5–10% WER)")],
      llm: [L("gemini-text")],
      tts: [L("gemini-tts")],
      live: [L("gemini-live")],
    },
    production: true,
    highResource: true,
    notes:
      "In production on Kenyan calls. Official in Rwanda but only ~4% of adults read it (2022 census): useful for regional (EAC) travellers and drivers, not a Rwanda priority.",
  },
  {
    code: "rw",
    name: "Kinyarwanda",
    native: "Ikinyarwanda",
    markets: ["RW", "UG", "CD"],
    bcp47: "rw-RW",
    omni: { code: "kin_Latn", cer: 4.4, hours: 4233.6 },
    docs: {
      stt: [
        L("gemini-live", true, "In the Live API 99-language table"),
        L("omnilingual", true, "CER 4.4% on read speech, 4,234 training hours (largest African set, mostly Common Voice)"),
        L("gemini-audio", false, "Not in the general-model language list; quality unknown until measured"),
        L("gemini-transcribe", false, "Not in Gemini 3.5 Transcribe's list"),
        L("elevenlabs-scribe", false, "Not in Scribe's list"),
      ],
      llm: [
        L("gemini-text", false, "Not in the general-model language list"),
        L("google-translate", true, "Cloud Translation NMT supports rw: lets the receptionist reason in English and speak Kinyarwanda"),
      ],
      tts: [L("gemini-tts", true, "In the Gemini 3.8 Flash TTS list")],
      live: [L("gemini-live", true, "Listed; Live auto-detects language, so quality must be measured on Rwandan callers")],
    },
    notes:
      "Spoken by 99.7% of Rwandans (2022 census) and the first language of almost every Rwandan guest and staff member. The priority for Rwanda. Provider support is real but young: Live and TTS list it, Gemini's text models don't, so it stays Experimental until measured on phone audio and reviewed by native speakers.",
  },
  {
    code: "fr",
    name: "French",
    native: "Français",
    markets: ["RW", "BI", "CD", "SN", "CI", "CM"],
    bcp47: "fr-FR",
    omni: { code: "fra_Latn", cer: 2.2, hours: 4615.1 },
    docs: {
      stt: [L("gemini-live"), L("gemini-transcribe"), L("gemini-audio"), L("elevenlabs-scribe", true, "Scribe tier: excellent (≤5% WER)")],
      llm: [L("gemini-text")],
      tts: [L("gemini-tts")],
      live: [L("gemini-live")],
    },
    highResource: true,
    notes:
      "~8% adult literacy in Rwanda (2022) but important for guests from DRC, Burundi, Belgium, France and francophone West Africa. Mature everywhere; needs a check on Central African accents over phone audio.",
  },
  // ── Expansion candidates (not enabled for calls until they have a phrase pack and evaluation) ──
  {
    code: "rn",
    name: "Kirundi",
    native: "Ikirundi",
    markets: ["BI", "RW", "TZ"],
    bcp47: "rn-BI",
    omni: { code: "run_Latn", cer: 1.0, hours: 112.7 },
    docs: { stt: [L("omnilingual")], llm: [L("gemini-text", false)], tts: [L("gemini-tts", false)], live: [L("gemini-live", false)] },
    notes: "Close to Kinyarwanda. No hosted TTS or Live support found: needs a Kirundi voice before it can answer calls.",
  },
  {
    code: "lg",
    name: "Luganda",
    native: "Oluganda",
    markets: ["UG"],
    bcp47: "lg-UG",
    omni: { code: "lug_Latn", cer: 4.2, hours: 178.2 },
    docs: {
      stt: [L("omnilingual"), L("elevenlabs-scribe", true, "Scribe tier: moderate (25–50% WER)")],
      llm: [L("gemini-text", false)],
      tts: [L("gemini-tts", true, "Listed as Ganda")],
      live: [L("gemini-live", false)],
    },
    notes: "Uganda's main language. Cascade possible (Omnilingual ASR + Gemini TTS); Sunbird AI (Uganda) is a local speech partner to evaluate.",
  },
  {
    code: "luo",
    name: "Luo (Dholuo)",
    native: "Dholuo",
    markets: ["KE", "TZ"],
    bcp47: "luo-KE",
    omni: { code: "luo_Latn", cer: 5.7, hours: 290.9 },
    docs: { stt: [L("omnilingual"), L("elevenlabs-scribe")], llm: [L("gemini-text", false)], tts: [L("gemini-tts", false)], live: [L("gemini-live", false)] },
    notes: "Western Kenya. Speech recognition exists; no hosted voice found.",
  },
  {
    code: "ki",
    name: "Kikuyu",
    native: "Gĩkũyũ",
    markets: ["KE"],
    bcp47: "ki-KE",
    omni: { code: "kik_Latn", cer: 0.9, hours: 515 },
    docs: { stt: [L("omnilingual")], llm: [L("gemini-text", false)], tts: [L("gemini-tts")], live: [L("gemini-live", false)] },
    notes: "Central Kenya. Cascade possible (Omnilingual ASR + Gemini TTS). Most Kikuyu-speaking guests also speak Swahili and English.",
  },
  {
    code: "nyy",
    name: "Kinyakyusa",
    native: "Kinyakyusa",
    markets: ["TZ", "MW"],
    bcp47: "nyy-TZ",
    omni: { code: "nyy_Latn", cer: 1.4, hours: 23.8 },
    docs: { stt: [L("omnilingual", true, "Only 24 training hours")], llm: [L("gemini-text", false)], tts: [L("gemini-tts", false)], live: [L("gemini-live", false)] },
    notes: "Small hospitality market; speakers use Swahili with lodges. Not a priority.",
  },
  {
    code: "ha",
    name: "Hausa",
    native: "Hausa",
    markets: ["NG", "NE", "GH"],
    bcp47: "ha-NG",
    omni: { code: "hau_Latn", cer: 3.5, hours: 836.4 },
    docs: {
      stt: [L("gemini-live"), L("gemini-transcribe"), L("elevenlabs-scribe", true, "Scribe tier: good (10–20% WER)"), L("omnilingual")],
      llm: [L("gemini-text")],
      tts: [L("gemini-tts")],
      live: [L("gemini-live")],
    },
    notes: "Strongest West African candidate: every layer documented by Google.",
  },
  {
    code: "yo",
    name: "Yoruba",
    native: "Yorùbá",
    markets: ["NG", "BJ"],
    bcp47: "yo-NG",
    omni: { code: "yor_Latn", cer: 9.0, hours: 828.1 },
    docs: { stt: [L("gemini-live"), L("omnilingual"), L("elevenlabs-scribe")], llm: [L("gemini-text")], tts: [L("gemini-tts", false)], live: [L("gemini-live")] },
    notes: "Live lists it; no cascade TTS found, so realtime only. Tones make TTS quality critical.",
  },
  {
    code: "ig",
    name: "Igbo",
    native: "Asụsụ Igbo",
    markets: ["NG"],
    bcp47: "ig-NG",
    omni: { code: "ibo_Latn", cer: 9.1, hours: 729.6 },
    docs: { stt: [L("omnilingual"), L("elevenlabs-scribe")], llm: [L("gemini-text")], tts: [L("gemini-tts")], live: [L("gemini-live", false)] },
    notes: "Cascade possible (Omnilingual or Scribe + Gemini TTS).",
  },
  {
    code: "zu",
    name: "Zulu",
    native: "isiZulu",
    markets: ["ZA"],
    bcp47: "zu-ZA",
    omni: { code: "zul_Latn", cer: 17.9, hours: 633.7 },
    docs: { stt: [L("gemini-live"), L("elevenlabs-scribe"), L("omnilingual")], llm: [L("gemini-text")], tts: [L("gemini-tts", false)], live: [L("gemini-live")] },
    notes: "Live lists it. Lelapa AI (South Africa) is a local speech partner to evaluate.",
  },
  {
    code: "xh",
    name: "Xhosa",
    native: "isiXhosa",
    markets: ["ZA"],
    bcp47: "xh-ZA",
    omni: { code: "xho_Latn", cer: 4.9, hours: 598.8 },
    docs: { stt: [L("omnilingual"), L("elevenlabs-scribe")], llm: [L("gemini-text")], tts: [L("gemini-tts", false)], live: [L("gemini-live", false)] },
    notes: "No hosted voice found.",
  },
  {
    code: "am",
    name: "Amharic",
    native: "አማርኛ",
    markets: ["ET"],
    bcp47: "am-ET",
    omni: { code: "amh_Ethi", cer: 5.7, hours: 188 },
    docs: {
      stt: [L("gemini-live"), L("gemini-transcribe"), L("elevenlabs-scribe"), L("omnilingual")],
      llm: [L("gemini-text")],
      tts: [L("gemini-tts")],
      live: [L("gemini-live")],
    },
    notes: "Every layer documented by Google. Ge'ez script needs its own SMS and transcript checks.",
  },
  {
    code: "so",
    name: "Somali",
    native: "Soomaali",
    markets: ["SO", "KE", "ET", "DJ"],
    bcp47: "so-SO",
    omni: { code: "som_Latn", cer: 6.1, hours: 501.2 },
    docs: { stt: [L("gemini-live"), L("elevenlabs-scribe"), L("omnilingual")], llm: [L("gemini-text")], tts: [L("gemini-tts")], live: [L("gemini-live")] },
    notes: "Live and TTS documented. Also relevant in north-eastern Kenya.",
  },
  {
    code: "wo",
    name: "Wolof",
    native: "Wolof",
    markets: ["SN", "GM"],
    bcp47: "wo-SN",
    omni: { code: "wol_Latn", cer: 11.1, hours: 50.4 },
    docs: { stt: [L("gemini-live"), L("elevenlabs-scribe"), L("omnilingual")], llm: [L("gemini-text", false)], tts: [L("gemini-tts", false)], live: [L("gemini-live")] },
    notes: "Live lists it; French covers most Senegalese hospitality calls today.",
  },
  {
    code: "sn",
    name: "Shona",
    native: "chiShona",
    markets: ["ZW"],
    bcp47: "sn-ZW",
    omni: { code: "sna_Latn", cer: 1.9, hours: 220.2 },
    docs: { stt: [L("omnilingual"), L("elevenlabs-scribe")], llm: [L("gemini-text")], tts: [L("gemini-tts", false)], live: [L("gemini-live", false)] },
    notes: "No hosted voice found.",
  },
  {
    code: "ak",
    name: "Twi (Akan)",
    native: "Twi",
    markets: ["GH"],
    bcp47: "ak-GH",
    omni: { code: "twi_Latn", cer: 11.9, hours: 8.1 },
    docs: { stt: [L("gemini-live", true, "Listed as Akan"), L("omnilingual", true, "Akan: CER 2.5%, 45 h")], llm: [L("gemini-text", false)], tts: [L("gemini-tts", true, "Listed as Akan")], live: [L("gemini-live")] },
    notes: "Ghana. Live and TTS list Akan; English covers most Ghanaian hotel calls today.",
  },
  {
    code: "ln",
    name: "Lingala",
    native: "Lingála",
    markets: ["CD", "CG"],
    bcp47: "ln-CD",
    omni: { code: "lin_Latn", cer: 3.9, hours: 168.2 },
    docs: { stt: [L("gemini-transcribe"), L("elevenlabs-scribe"), L("omnilingual")], llm: [L("gemini-text", false)], tts: [L("gemini-tts")], live: [L("gemini-live", false)] },
    notes: "DRC and Congo; relevant for Rwanda's Rubavu/Goma border hotels. Cascade possible.",
  },
];

const byCode = new Map(LANGUAGES.map((l) => [l.code, l]));

export function language(code: string): LanguageDef | undefined {
  return byCode.get(base(code));
}

/** "rw-RW" → "rw". */
export function base(code: string): string {
  return String(code || "").toLowerCase().split(/[-_]/)[0] ?? "";
}

export function languageName(code: string): string {
  return language(code)?.name ?? code;
}

export const documented = (code: string, cap: Capability): Documented[] => (language(code)?.docs[cap] ?? []).filter((d) => d.listed);
export const isDocumented = (code: string, cap: Capability, provider?: Provider) =>
  documented(code, cap).some((d) => !provider || d.provider === provider);

// ── Markets ────────────────────────────────────────────────────────────────────

export interface Market {
  code: string;
  name: string;
  currency: string;
  /** Spoken name of the currency, by language. */
  currencyWords: Record<string, string>;
  /** International dialling code, without the plus. */
  dial: string;
  /** Mobile-money deposit Simu Desk can request automatically without a lodge connection. */
  autoDeposit: "mpesa" | null;
  /** Mobile-money accounts a lodge here can connect under Connections for automatic deposits. */
  connectable: ("mtn_momo" | "airtel_money")[];
  /** Payment gateways a lodge here can connect instead (one account for every network; IremboPay also takes cards). */
  gateways: ("irembopay" | "paypack")[];
  /** Mobile money guests use there, for the prompt and SMS. */
  mobileMoney: string;
  timezone: string;
  /** Languages a new lodge here starts with, most important first. */
  defaultLanguages: string[];
}

export const MARKETS: Market[] = [
  {
    code: "KE",
    gateways: [],
    dial: "254",
    connectable: [],
    name: "Kenya",
    currency: "KES",
    currencyWords: { en: "Kenyan shillings", sw: "shilingi", fr: "shillings kényans", rw: "amashilingi ya Kenya" },
    autoDeposit: "mpesa",
    mobileMoney: "M-Pesa",
    timezone: "Africa/Nairobi",
    defaultLanguages: ["sw", "en"],
  },
  {
    code: "RW",
    gateways: ["irembopay", "paypack"],
    dial: "250",
    connectable: ["mtn_momo", "airtel_money"],
    name: "Rwanda",
    currency: "RWF",
    currencyWords: { en: "Rwandan francs", fr: "francs rwandais", rw: "amafaranga y'u Rwanda", sw: "faranga za Rwanda" },
    autoDeposit: null,
    mobileMoney: "MTN MoMo or Airtel Money",
    timezone: "Africa/Kigali",
    defaultLanguages: ["rw", "en", "fr"],
  },
  {
    code: "UG",
    gateways: [],
    dial: "256",
    connectable: ["mtn_momo", "airtel_money"],
    name: "Uganda",
    currency: "UGX",
    currencyWords: { en: "Ugandan shillings", sw: "shilingi za Uganda", fr: "shillings ougandais", rw: "amashilingi ya Uganda" },
    autoDeposit: null,
    mobileMoney: "MTN MoMo or Airtel Money",
    timezone: "Africa/Kampala",
    defaultLanguages: ["en", "sw"],
  },
  {
    code: "TZ",
    gateways: [],
    dial: "255",
    connectable: ["airtel_money"],
    name: "Tanzania",
    currency: "TZS",
    currencyWords: { en: "Tanzanian shillings", sw: "shilingi", fr: "shillings tanzaniens", rw: "amashilingi ya Tanzaniya" },
    autoDeposit: null,
    mobileMoney: "M-Pesa, Tigo Pesa or Airtel Money",
    timezone: "Africa/Dar_es_Salaam",
    defaultLanguages: ["sw", "en"],
  },
  {
    code: "BI",
    gateways: [],
    dial: "257",
    connectable: [],
    name: "Burundi",
    currency: "BIF",
    currencyWords: { en: "Burundian francs", fr: "francs burundais", rw: "amafaranga y'u Burundi", sw: "faranga za Burundi" },
    autoDeposit: null,
    mobileMoney: "Lumicash or EcoCash",
    timezone: "Africa/Bujumbura",
    defaultLanguages: ["fr", "en", "sw"],
  },
];

export function market(code: string | undefined): Market {
  return MARKETS.find((m) => m.code === String(code ?? "").toUpperCase()) ?? MARKETS[0]!;
}
