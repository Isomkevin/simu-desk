// Translating the lodge dashboard after it's rendered. Pages are written in English; before a page goes out, its
// visible text is looked up in the owner's language catalogue (./catalog) and swapped in. Nothing on a page changes
// except text nodes and a few attributes, so pages can't break, and a string that isn't in the catalogue simply stays
// in English (tests/i18n.test.ts lists any that slip through).
//
// The unit of translation is the smallest element whose content is only text and formatting (<b>, <a>, <em>…), so
// "Press <b>Save</b> to keep it" is translated as one sentence. Inline pieces with a class (badges, buttons, links
// styled as buttons) and icons are placeholders in their parent's sentence ([[1]], [[2]]…) and translated on their
// own. Code, scripts, styles and SVG are never touched.
import { localizeDates, lookup, type Lang } from "./catalog";

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Never translated, contents kept as written. */
const RAW = new Set(["script", "style", "textarea", "pre", "code", "svg", "kbd", "samp"]);
/** Formatting that is part of a sentence. */
const FORMAT = new Set(["a", "b", "strong", "i", "em", "small", "u", "s", "mark", "abbr", "time", "sup", "sub", "span", "br", "wbr", "q", "cite"]);
/** Attributes that carry visible or spoken text. */
const TEXT_ATTRS = ["placeholder", "title", "aria-label", "alt", "data-tip", "data-confirm", "data-confirm-title", "data-confirm-label", "data-empty", "data-saved", "data-busy"];

interface El {
  t: "el";
  name: string;
  open: string;
  close: string;
  kids: Node[];
}
interface Text {
  t: "text";
  raw: string;
}
type Node = El | Text;

const TOKEN = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/?[a-zA-Z][\w:-]*(?:\s(?:"[^"]*"|'[^']*'|[^'">])*)?\/?>/gi;

function parse(html: string): El {
  const root: El = { t: "el", name: "#root", open: "", close: "", kids: [] };
  const stack: El[] = [root];
  let at = 0;
  const top = () => stack[stack.length - 1]!;
  for (const m of html.matchAll(TOKEN)) {
    const i = m.index!;
    if (i > at) top().kids.push({ t: "text", raw: html.slice(at, i) });
    at = i + m[0].length;
    const tag = m[0];
    const raw = RAW.has(top().name);
    if (tag.startsWith("<!") ) {
      top().kids.push({ t: "text", raw: tag });
      continue;
    }
    const name = /^<\/?([a-zA-Z][\w:-]*)/.exec(tag)![1]!.toLowerCase();
    if (tag.startsWith("</")) {
      if (raw && name !== top().name) {
        top().kids.push({ t: "text", raw: tag });
        continue;
      }
      const idx = stack.map((e) => e.name).lastIndexOf(name);
      if (idx <= 0) {
        top().kids.push({ t: "text", raw: tag });
        continue;
      }
      while (stack.length - 1 > idx) stack.pop();
      stack.pop()!.close = tag;
      continue;
    }
    if (raw) {
      top().kids.push({ t: "text", raw: tag });
      continue;
    }
    const el: El = { t: "el", name, open: tag, close: "", kids: [] };
    top().kids.push(el);
    if (!VOID.has(name) && !tag.endsWith("/>")) stack.push(el);
  }
  if (at < html.length) top().kids.push({ t: "text", raw: html.slice(at) });
  return root;
}

const serialize = (n: Node): string => (n.t === "text" ? n.raw : n.open + n.kids.map(serialize).join("") + n.close);

const hasClass = (el: El) => /\sclass\s*=/.test(el.open);
/** An inline element that is a thing of its own (badge, button, icon, code): a placeholder in its parent's sentence. */
const noTranslate = (el: El) => /\stranslate\s*=\s*"no"/i.test(el.open);
/** Formatting with no text inside (a colour swatch <i></i>) is decoration, not words. */
const empty = (el: El): boolean => el.kids.every((k) => (k.t === "text" ? !k.raw.trim() : empty(k)));
const isComponent = (el: El) =>
  RAW.has(el.name) || noTranslate(el) || (FORMAT.has(el.name) && (hasClass(el) || (!VOID.has(el.name) && empty(el)))) || el.name === "input" || el.name === "img" || el.name === "button";
const isFormatting = (el: El) => FORMAT.has(el.name) && !hasClass(el);

/** Can this element's content be one sentence? Only text, formatting and components inside. */
function sentenceOnly(el: El): boolean {
  return el.kids.every((k) => k.t === "text" || (k.t === "el" && (isComponent(k) || (isFormatting(k) && sentenceOnly(k)))));
}

const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const encode = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Has something worth translating: letters, and not just a code, address, number or name-like token. */
export const translatable = (s: string) => /\p{L}{2,}/u.test(s) && !/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(s) && !/^(https?:|\/)\S+$/.test(s);

interface Sentence {
  key: string;
  comps: El[];
  fmts: El[];
}

/** The sentence key of an element's content: whitespace collapsed, formatting tags bare, components as [[n]]. */
function sentence(el: El, s: Sentence = { key: "", comps: [], fmts: [] }): Sentence {
  for (const k of el.kids) {
    if (k.t === "text") s.key += decode(k.raw);
    else if (isComponent(k)) {
      s.comps.push(k);
      s.key += `[[${s.comps.length}]]`;
    } else if (k.name === "br" || k.name === "wbr") {
      s.fmts.push(k);
      s.key += `<${k.name}>`;
    } else {
      s.fmts.push(k);
      s.key += `<${k.name}>`;
      sentence(k, s);
      s.key += `</${k.name}>`;
    }
  }
  return s;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** Strip placeholders at either end ("[[1]]Edit" → "Edit"), keeping them to put back. */
function trimEnds(key: string): { head: string; core: string; tail: string } {
  const m = /^((?:\s*\[\[\d+\]\]\s*)*)([\s\S]*?)((?:\s*\[\[\d+\]\]\s*)*)$/.exec(key)!;
  return { head: m[1]!, core: m[2]!, tail: m[3]! };
}

export interface Collector {
  add(key: string): void;
}

/** Rebuild an element's content from a translated sentence, putting the original tags and components back. */
function rebuild(el: El, s: Sentence, translated: string, lang: Lang, miss?: Collector) {
  const fmtQueue = new Map<string, El[]>();
  for (const f of s.fmts) fmtQueue.set(f.name, [...(fmtQueue.get(f.name) ?? []), f]);
  let out = "";
  const re = /\[\[(\d+)\]\]|<(\/?)([a-z]+)>/g;
  let at = 0;
  const openStack: El[] = [];
  for (const m of translated.matchAll(re)) {
    out += encode(translated.slice(at, m.index));
    at = m.index! + m[0].length;
    if (m[1]) {
      const comp = s.comps[Number(m[1]) - 1];
      if (comp) out += serialize(translateNode(comp, lang, miss));
    } else if (m[2]) {
      const o = openStack.pop();
      out += o ? o.close || `</${o.name}>` : "";
    } else {
      const q = fmtQueue.get(m[3]!);
      const f = q?.shift();
      if (!f) continue;
      out += f.open;
      if (!VOID.has(f.name)) openStack.push(f);
    }
  }
  out += encode(translated.slice(at));
  while (openStack.length) out += openStack.pop()!.close;
  el.kids = [{ t: "text", raw: out }];
}

function translateAttrs(open: string, lang: Lang, miss?: Collector): string {
  let out = open;
  for (const a of TEXT_ATTRS) {
    out = out.replace(new RegExp(`(\\s${a}\\s*=\\s*)"([^"]*)"`, "i"), (all, pre: string, val: string) => {
      const v = norm(decode(val));
      if (!translatable(v)) return all;
      const t = lookup(lang, v);
      if (t === null) {
        miss?.add(v);
        return all;
      }
      return `${pre}"${encode(t).replace(/"/g, "&quot;")}"`;
    });
  }
  // Buttons made from inputs.
  if (/^<input\b/i.test(out) && /\stype\s*=\s*"(submit|button|reset)"/i.test(out))
    out = out.replace(/(\svalue\s*=\s*)"([^"]*)"/i, (all, pre: string, val: string) => {
      const t = translatable(val) ? lookup(lang, norm(decode(val))) : null;
      if (t === null) {
        if (translatable(val)) miss?.add(norm(decode(val)));
        return all;
      }
      return `${pre}"${encode(t).replace(/"/g, "&quot;")}"`;
    });
  return out;
}

/** Text that isn't a sentence of its own (between components or formatting of an untranslated sentence). */
type Fragment = boolean;

function translateNode(node: Node, lang: Lang, miss?: Collector, fragment: Fragment = false): Node {
  if (node.t === "text") {
    if (node.raw.startsWith("<!")) return node;
    const v = norm(decode(node.raw));
    if (!translatable(v)) return node;
    const t = lookup(lang, v);
    if (t === null) {
      if (!fragment) miss?.add(v);
      // Untranslated text still gets its dates in the language ("Tue 15 Dec" → "mar. 15 déc.").
      const dated = localizeDates(lang, node.raw);
      return dated === node.raw ? node : { t: "text", raw: dated };
    }
    const lead = /^\s*/.exec(node.raw)![0];
    const trail = /\s*$/.exec(node.raw)![0];
    return { t: "text", raw: lead + encode(t) + trail };
  }
  if (RAW.has(node.name) || /\stranslate\s*=\s*"no"/i.test(node.open)) return node;
  node.open = translateAttrs(node.open, lang, miss);
  let missed = false;
  if (node.kids.length && sentenceOnly(node) && node.kids.some((k) => k.t === "el")) {
    const s = sentence(node);
    const { head, core, tail } = trimEnds(s.key);
    const key = norm(core);
    // A sentence has text of its own around its formatting ("Press <b>Save</b> to keep it"). Content that is only
    // separately formatted pieces (<b>Title</b><small>detail</small>) is translated piece by piece instead.
    const own = key.replace(/<([a-z]+)>[\s\S]*?<\/\1>|<[a-z]+>|\[\[\d+\]\]/g, " ");
    if (translatable(own)) {
      const t = lookup(lang, key);
      if (t !== null) {
        rebuild(node, s, head + t + tail, lang, miss);
        return node;
      }
      if (!fragment) miss?.add(key);
      missed = true;
    }
  }
  node.kids = node.kids.map((k) => translateNode(k, lang, miss, missed && k.t === "text"));
  return node;
}

/** Translate a rendered page into `lang`. English pages come back unchanged. */
export function translateHtml(html: string, lang: Lang, miss?: Collector): string {
  if (lang === "en") return html;
  const root = parse(html);
  const out = serialize(translateNode(root, lang, miss));
  return out.replace(/<html lang="en"/, `<html lang="${lang}"`);
}

/** Exposed for tests: the sentence keys a page is made of. */
export function sentencesOf(html: string): string[] {
  const keys = new Set<string>();
  translateHtml(html, "xx" as Lang, { add: (k) => keys.add(k) });
  return [...keys];
}
