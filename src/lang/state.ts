// Per-call language management: what language the receptionist should speak right now, and why.
//
// It watches every guest turn (transcript text, plus the STT provider's own language guess when it has one),
// follows explicit requests ("en français s'il vous plaît", keypad menu), switches only on consistent
// evidence (so one English loan-word in a Kinyarwanda sentence doesn't flip the call), tolerates mixing
// (Kinyarwanda/English, Swahili/English), and asks the guest to choose when it can't tell.
import { detectLanguage, requestedLanguage, type Detection } from "./detect";
import { orderedLanguages, type LangSettings } from "./settings";
import { languageName } from "./languages";

export type LangSource = "greeting" | "detected" | "requested" | "menu" | "provider" | "default";

export interface LangEvent {
  turn: number;
  lang: string;
  confidence: number;
  source: LangSource;
  text?: string;
}

export interface Observation {
  /** Language to answer in after this turn. */
  lang: string;
  /** Set when the answering language changed on this turn. */
  switchedFrom?: string;
  /** The guest asked for a language we don't offer (or spoke one): name it so the agent can say what we do offer. */
  unsupported?: string;
  /** Not clear what the guest speaks: offer the language menu. */
  offerMenu: boolean;
  /** The guest is mixing two languages; keep answering in `lang`. */
  mixing?: string;
  detection: Detection;
}

const SWITCH_CONFIDENCE = 0.72;
const STRONG_CONFIDENCE = 0.9;

export class CallLanguage {
  current: string;
  /** Chosen by the guest (keypad or "in English please"): only another explicit choice or strong evidence moves it. */
  chosen = false;
  readonly events: LangEvent[] = [];
  private turn = 0;
  private unclear = 0;
  private menuOffered = false;
  private pending: { lang: string; count: number } | null = null;
  private heard = new Map<string, number>();

  constructor(readonly settings: LangSettings) {
    this.current = settings.primary;
  }

  get enabled(): string[] {
    return orderedLanguages(this.settings);
  }

  /** Languages the guest actually used, most used first (for the call record). */
  get heardLanguages(): string[] {
    return [...this.heard.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l);
  }

  select(lang: string, source: "menu" | "requested" = "menu"): boolean {
    if (!this.enabled.includes(lang)) return false;
    this.current = lang;
    this.chosen = true;
    this.pending = null;
    this.unclear = 0;
    this.events.push({ turn: this.turn, lang, confidence: 1, source });
    return true;
  }

  /**
   * A guest turn. `provider` is the STT provider's language guess (ISO code + confidence) when available;
   * providers that don't know a language (e.g. Kinyarwanda heard as Swahili) are overruled by strong text evidence.
   */
  observeGuest(text: string, provider?: { lang: string; confidence: number }): Observation {
    this.turn++;
    const t = (text || "").trim();
    const detection = detectLanguage(t, uniq(["en", "sw", "rw", "fr", ...this.enabled]));
    const before = this.current;
    const result = (extra: Partial<Observation> = {}): Observation => ({
      lang: this.current,
      offerMenu: false,
      detection,
      ...(this.current !== before ? { switchedFrom: before } : {}),
      ...extra,
    });

    if (!t) {
      this.unclear++;
      return result({ offerMenu: this.wantMenu() });
    }

    const asked = requestedLanguage(t);
    if (asked) {
      if (this.select(asked, "requested")) return result();
      return result({ unsupported: asked });
    }

    // Combine the text detector with the provider's guess: agreement boosts, disagreement defers to text when
    // the text evidence is strong (providers without Kinyarwanda label it Swahili or "und").
    let lang = detection.lang;
    let conf = detection.confidence;
    if (provider?.lang && provider.lang !== "und") {
      if (provider.lang === lang) conf = Math.min(1, conf + 0.15);
      else if (lang === "und" || detection.evidence < 3) {
        lang = provider.lang;
        conf = provider.confidence * 0.8;
      }
    }

    if (lang === "und") {
      this.unclear++;
      return result({ offerMenu: this.wantMenu() });
    }
    this.heard.set(lang, (this.heard.get(lang) ?? 0) + 1);
    this.events.push({ turn: this.turn, lang, confidence: round(conf), source: provider ? "provider" : "detected", text: t.slice(0, 80) });

    if (!this.enabled.includes(lang)) {
      this.unclear++;
      return result({ unsupported: lang, offerMenu: this.wantMenu() });
    }
    this.unclear = 0;

    const mixing = detection.secondary && detection.secondary !== lang ? detection.secondary : undefined;
    if (lang === this.current) {
      this.pending = null;
      return result(mixing ? { mixing } : {});
    }
    // Mixed turn that includes the current language: stay put.
    if (mixing === this.current) return result({ mixing: lang });

    const firstTurn = this.turn === 1 && !this.chosen;
    const strong = conf >= STRONG_CONFIDENCE && detection.evidence >= 4;
    if (firstTurn && conf >= 0.6) return this.switchTo(lang, conf, result);
    if (this.chosen && !strong) return result();
    if (strong) return this.switchTo(lang, conf, result);
    if (conf >= SWITCH_CONFIDENCE) {
      if (this.pending?.lang === lang) return this.switchTo(lang, conf, result);
      this.pending = { lang, count: 1 };
    }
    return result();
  }

  private switchTo(lang: string, conf: number, result: (e?: Partial<Observation>) => Observation): Observation {
    this.current = lang;
    this.pending = null;
    this.chosen = false;
    this.events.push({ turn: this.turn, lang, confidence: round(conf), source: "detected" });
    return result();
  }

  private wantMenu(): boolean {
    if (this.menuOffered || this.settings.menu === "off" || this.enabled.length < 2) return false;
    if (this.unclear >= 2) {
      this.menuOffered = true;
      return true;
    }
    return false;
  }

  /** One line for the agent each turn, so its replies and our fixed phrases agree. */
  note(o?: Observation): string {
    const name = languageName;
    const parts = [`Answer in ${name(this.current)}.`];
    if (o?.switchedFrom) parts.unshift(`The guest switched from ${name(o.switchedFrom)} to ${name(this.current)}.`);
    if (o?.mixing) parts.push(`They mix in ${name(o.mixing)}; that's fine, keep answering in ${name(this.current)} unless they ask otherwise.`);
    if (o?.unsupported)
      parts.push(
        `They seem to speak or want ${name(o.unsupported)}, which this desk doesn't offer. Say kindly, in their language if you can, that you can help in ${this.enabled.map(name).join(", ")}.`,
      );
    return parts.join(" ");
  }
}

const round = (n: number) => Math.round(n * 100) / 100;
const uniq = (a: string[]) => [...new Set(a)];
