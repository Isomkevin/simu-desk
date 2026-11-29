// A lodge's language choices (Languages page): which languages the receptionist may answer in, which one leads
// the greeting, whether callers get a keypad language menu, its own greetings and pronunciation notes.
// Stored as JSON in properties.languages; the lodge's country (properties.country) picks sensible defaults.
import type { Property } from "../db";
import { hasPack } from "./phrases";
import { language, market, type Market } from "./languages";

export type MenuMode = "auto" | "always" | "off";

export interface LangSettings {
  /** Languages the receptionist answers in, in the owner's order. */
  enabled: string[];
  /** Leads the greeting and is used until the guest's language is known. */
  primary: string;
  /** auto = keypad menu only when the guest's language isn't clear; always = before the greeting; off = never. */
  menu: MenuMode;
  /** The owner's own greeting per language (replaces the built-in one). */
  greetings: Record<string, string>;
  /** Names, places and words with how to say or spell them, one per line ("Gisenyi = Ghee-SEN-yee"). */
  glossary: string;
}

export function lodgeMarket(p: Pick<Property, "country">): Market {
  return market(p.country);
}

/** Starting languages for a new lodge: the market's defaults that are ready for guests (experimental ones are opt-in). */
export function defaultSettings(p: Pick<Property, "country">): LangSettings {
  const m = lodgeMarket(p);
  const ready = m.defaultLanguages.filter((c) => hasPack(c) && (language(c)?.production || language(c)?.highResource));
  const enabled = ready.length ? ready : ["en"];
  return { enabled, primary: enabled[0]!, menu: "auto", greetings: {}, glossary: "" };
}

export function langSettings(p: Pick<Property, "country" | "languages">): LangSettings {
  const d = defaultSettings(p);
  let raw: Partial<LangSettings> = {};
  try {
    raw = p.languages ? JSON.parse(p.languages) : {};
  } catch {
    raw = {};
  }
  const enabled = Array.isArray(raw.enabled) ? raw.enabled.filter((c) => typeof c === "string" && hasPack(c)) : d.enabled;
  const list = enabled.length ? [...new Set(enabled)] : d.enabled;
  const primary = raw.primary && list.includes(raw.primary) ? raw.primary : list[0]!;
  const menu: MenuMode = raw.menu === "always" || raw.menu === "off" ? raw.menu : "auto";
  const greetings: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.greetings ?? {})) if (typeof v === "string" && v.trim() && hasPack(k)) greetings[k] = v.trim().slice(0, 300);
  return { enabled: list, primary, menu, greetings, glossary: typeof raw.glossary === "string" ? raw.glossary.slice(0, 2000) : "" };
}

export function serializeSettings(s: LangSettings): string {
  return JSON.stringify(s);
}

/** Primary first, then the rest in the owner's order. */
export function orderedLanguages(s: LangSettings): string[] {
  return [s.primary, ...s.enabled.filter((c) => c !== s.primary)];
}
