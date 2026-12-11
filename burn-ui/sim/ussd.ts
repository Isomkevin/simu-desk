// A USSD session as the network runs it: screens capped at the operator's character limit, long menus split
// into pages ("98. More" forward, "0. Back" back), replies capped too, and a session that ends with a message.
import type { Network, Pay } from "./networks";

export type Node =
  | { type: "menu"; header: string; items: string[]; pick(i: number): Node | Promise<Node> }
  | { type: "input"; prompt: string; secret?: boolean; submit(value: string): Node | Promise<Node> }
  | { type: "end"; text: string };

export interface View {
  /** Exactly what the dialog shows (never longer than the network's limit). */
  text: string;
  /** The dialog has a reply field (false: the session is over, only Dismiss/OK). */
  input: boolean;
  secret: boolean;
}

export const MORE = "98";
export const BACK = "0";
const moreLine = "98. More";
const backLine = "0. Back";

/** Split a menu into pages that fit `limit`, numbering items across pages as operators do. */
export function menuPages(header: string, items: string[], limit: number, canBack: boolean): { text: string; first: number; count: number }[] {
  const pages: { text: string; first: number; count: number }[] = [];
  let i = 0;
  while (i < items.length || pages.length === 0) {
    const head = pages.length === 0 ? header : "";
    const back = pages.length > 0 || canBack;
    const lines: string[] = [];
    let j = i;
    for (; j < items.length; j++) {
      const candidate = [...lines, `${j + 1}. ${items[j]}`];
      const lastPage = j === items.length - 1;
      const footer = [...(lastPage ? [] : [moreLine]), ...(back ? [backLine] : [])];
      if (len(head, candidate, footer) > limit && lines.length > 0) break;
      lines.push(`${j + 1}. ${items[j]}`);
    }
    const footer = [...(j < items.length ? [moreLine] : []), ...(back ? [backLine] : [])];
    pages.push({ text: clip(join(head, lines, footer), limit), first: i, count: j - i });
    if (j === i) break;
    i = j;
  }
  return pages;
}

/** Split a long message into pages; every page but the last ends with "98. More". */
export function textPages(text: string, limit: number): string[] {
  if (text.length <= limit) return [text];
  const room = limit - moreLine.length - 1;
  const pages: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf(" ", room);
    if (cut < room * 0.6) cut = room;
    pages.push(`${rest.slice(0, cut).trimEnd()}\n${moreLine}`);
    rest = rest.slice(cut).trimStart();
  }
  pages.push(rest);
  return pages;
}

const join = (head: string, lines: string[], footer: string[]) => [head, ...lines, ...footer].filter(Boolean).join("\n");
const len = (head: string, lines: string[], footer: string[]) => join(head, lines, footer).length;
const clip = (s: string, limit: number) => (s.length <= limit ? s : s.slice(0, limit - 1) + "…");

/** One USSD session: a stack of screens, the page shown, and the reply rules. */
export class Session {
  private stack: Node[];
  private page = 0;
  private notice = "";

  constructor(root: Node, private net: Network) {
    this.stack = [root];
  }

  private get node() {
    return this.stack[this.stack.length - 1]!;
  }

  view(): View {
    const n = this.node;
    const limit = this.net.limit;
    const prefix = this.notice ? this.notice + "\n" : "";
    if (n.type === "menu") {
      const pages = menuPages(prefix + n.header, n.items, limit, this.stack.length > 1);
      return { text: pages[Math.min(this.page, pages.length - 1)]!.text, input: true, secret: false };
    }
    if (n.type === "input") return { text: clip(prefix + n.prompt, limit), input: true, secret: !!n.secret };
    const pages = textPages(n.text, limit);
    const last = this.page >= pages.length - 1;
    return { text: pages[Math.min(this.page, pages.length - 1)]!, input: !last, secret: false };
  }

  get ended() {
    const n = this.node;
    return n.type === "end" && this.page >= textPages(n.text, this.net.limit).length - 1;
  }

  /** The guest's reply. Resolves when the network has answered. */
  async reply(raw: string): Promise<void> {
    const v = raw.trim().slice(0, this.net.inputMax);
    const n = this.node;
    this.notice = "";
    if (n.type === "end") {
      if (v === MORE) this.page++;
      return;
    }
    if (n.type === "menu") {
      const pages = menuPages(n.header, n.items, this.net.limit, this.stack.length > 1);
      if (v === MORE && this.page < pages.length - 1) return void this.page++;
      if (v === BACK) {
        if (this.page > 0) return void this.page--;
        if (this.stack.length > 1) return this.pop();
      }
      const i = Number(v) - 1;
      if (!/^\d+$/.test(v) || i < 0 || i >= n.items.length) return this.invalid();
      return this.push(await n.pick(i));
    }
    if (!n.secret && v === BACK && this.stack.length > 1) return this.pop();
    if (!v) return this.invalid();
    return this.push(await n.submit(v));
  }

  private push(next: Node) {
    this.stack.push(next);
    this.page = 0;
  }
  private pop() {
    this.stack.pop();
    this.page = 0;
  }
  private invalid() {
    this.notice = this.net.menu.invalid;
  }
}

export interface WalletHooks {
  /** The lodge's paybill/till, and its name, so the business number can be checked like the network does. */
  payTo: { number: string; name: string };
  currency: string;
  pin(): string;
  balance(): number;
  /** Pay the bill for real (the server settles the booking). */
  payBill(account: string, amount: number): Promise<{ ok: boolean; message?: string }>;
  wrongPin(): void;
}

/** The wallet's own menu (dialled short code or SIM Toolkit): Pay Bill works end to end, My Account shows the balance. */
export function walletMenu(net: Network, h: WalletHooks): Node {
  const m = net.menu;
  const end = (text: string): Node => ({ type: "end", text });
  const pinThen = (then: () => Promise<Node> | Node): Node => ({
    type: "input",
    prompt: m.pinPrompt,
    secret: true,
    submit: (pin) => {
      if (pin !== h.pin()) {
        h.wrongPin();
        return end(m.wrongPin);
      }
      return then();
    },
  });
  const bill: Node = {
    type: "input",
    prompt: m.business,
    submit: (business) => {
      if (business.replace(/\D/g, "") !== h.payTo.number.replace(/\D/g, "")) return end(m.invalid);
      return {
        type: "input",
        prompt: m.account,
        submit: (account) => ({
          type: "input",
          prompt: m.amount,
          submit: (raw) => {
            const amount = Number(raw.replace(/[^\d.]/g, ""));
            if (!amount || amount <= 0) return end(m.invalid);
            const pay: Pay = { amount, currency: h.currency, merchant: h.payTo.name, ref: account.toUpperCase() };
            return {
              type: "menu",
              header: m.confirm(pay).split("\n1.")[0]!,
              items: m.confirm(pay).split("\n").slice(1).map((l) => l.replace(/^\d+\.\s*/, "")),
              pick: (i) =>
                i !== 0
                  ? end(CANCELLED[net.lang])
                  : pinThen(async () => {
                      if (amount > h.balance()) return end(net.lang === "sw" ? "Salio halitoshi." : net.lang === "fr" ? "Solde insuffisant." : net.lang === "pt" ? "Saldo insuficiente." : "Insufficient balance.");
                      const r = await h.payBill(account.toUpperCase(), amount);
                      return end(r.ok ? m.done : r.message || m.invalid);
                    }),
            };
          },
        }),
      };
    },
  };
  const payMenu: Node = {
    type: "menu",
    header: m.payTitle,
    items: m.payItems,
    pick: (i) => (i === m.billAt ? bill : end(m.unavailable)),
  };
  return {
    type: "menu",
    header: m.title,
    items: m.items,
    pick: (i) => {
      if (i === m.payAt) return m.payItems.length === 1 ? bill : payMenu;
      if (i === m.accountAt) return pinThen(() => end(m.balance(net.money(h.balance(), h.currency))));
      return end(m.unavailable);
    },
  };
}

const CANCELLED: Record<Network["lang"], string> = {
  en: "Transaction cancelled.",
  sw: "Muamala umesitishwa.",
  fr: "Transaction annulée.",
  pt: "Transação cancelada.",
};

/** A network round-trip: 1.5–3 s, as a USSD gateway takes. */
export const roundTrip = () => new Promise<void>((r) => setTimeout(r, 1500 + Math.random() * 1500));
