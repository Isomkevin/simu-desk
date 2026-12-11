// Mobile networks the emulator's SIM can be on, and how each one's mobile money talks to the phone.
//
// Two mechanisms exist in the real world, and the emulator draws both:
//   stk  — a SIM Toolkit GET INPUT command (Safaricom M-PESA). Per GSMA TS.38 the pop-up stays on top until
//          OK/Cancel; on iPhone it is a system alert titled with the SIM application's name.
//   ussd — a network-initiated USSD push (MTN MoMo, Airtel Money, Vodacom M-Pesa outside Kenya, Orange Money,
//          Mixx by Yas, EcoCash, easypaisa, JazzCash, bKash…): the dialer's USSD dialog with a reply field.
//
// Screen limits are the operator's own where published (Africa's Talking: Safaricom KE 160 characters, Airtel KE
// 184; user input 80 / 90) and the GSM maximum of 182 elsewhere. Operators paginate long menus with "98" for
// more; "0" goes back. Menu wording follows each operator's published USSD guides; push-prompt wording is the
// operator's documented phrasing where it exists ("Enter MoMo PIN to confirm", "Weka namba ya siri ya M-Pesa",
// "code secret Orange Money") and is otherwise modelled on it.

export type Lang = "en" | "sw" | "fr" | "pt";

export interface Pay {
  amount: number;
  currency: string;
  merchant: string;
  ref: string;
}

export interface Receipt extends Pay {
  code: string;
  balance: number;
  at: Date;
}

export interface Network {
  id: string;
  /** Status-bar carrier name. */
  carrier: string;
  country: string;
  flag: string;
  /** Country calling code, no plus. */
  dial: string;
  /** A local number on this network (after the country code), for the demo caller. */
  sample: string;
  /** Mobile-money service name as the network writes it. */
  wallet: string;
  /** How the wallet is named in "Enter … PIN". */
  pinName: string;
  /** SMS sender id for its receipts. */
  sender: string;
  kind: "stk" | "ussd";
  /** USSD short code for the wallet menu. */
  code: string;
  /** Max characters per USSD screen, and per reply. */
  limit: number;
  inputMax: number;
  pin: 4 | 5 | 6;
  lang: Lang;
  /** Brand colour for the home-screen icon. */
  color: string;
  ink: string;
  /** Amount as this network prints it. */
  money(amount: number, currency: string): string;
  /** The deposit push: what the dialog says, ending with the PIN request. */
  ask(p: Pay): string;
  /** SMS receipt after a successful payment (push or menu). */
  receipt(r: Receipt): string;
  /** SMS after a wrong PIN. */
  wrongPin(): string;
  /** The wallet's USSD menu. */
  menu: MenuSpec;
}

/** Labels for the wallet's own USSD menu (the "Pay Bill" path works; the rest are real items that end politely). */
export interface MenuSpec {
  title: string;
  items: string[];
  /** Index (0-based) of the item that leads to paying a bill, and its sub-menu. */
  payAt: number;
  payTitle: string;
  payItems: string[];
  /** Index of "Pay Bill" in payItems. */
  billAt: number;
  /** Index of "My Account" / balance item in items, and the balance line. */
  accountAt: number;
  business: string;
  account: string;
  amount: string;
  pinPrompt: string;
  confirm(p: Pay): string;
  done: string;
  unavailable: string;
  balance(b: string): string;
  wrongPin: string;
  invalid: string;
}

// ── Money formats ──

const nf = (amount: number, dec: number, locale = "en-US") => amount.toLocaleString(locale, { minimumFractionDigits: dec, maximumFractionDigits: dec });
/** Currencies printed without decimals by their networks. */
const ZERO_DEC = new Set(["UGX", "RWF", "XOF", "XAF", "BIF", "TZS"]);
const dec = (c: string) => (ZERO_DEC.has(c) ? 0 : 2);
/** "KES 3,900.00" / "UGX 3,900" */
const codeSpace = (a: number, c: string) => `${c} ${nf(a, dec(c))}`;
/** M-PESA Kenya: "Ksh3,900.00" */
const kenyaTight = (a: number, c: string) => `${c === "KES" ? "Ksh" : c}${nf(a, 2)}`;
/** Francophone: "3 900 FCFA" */
const french = (a: number, c: string) => `${nf(a, dec(c), "fr-FR").replace(/ /g, " ")} ${c === "XOF" || c === "XAF" ? "FCFA" : c}`;
/** Mozambique: "3.900,00 MT" */
const lusophone = (a: number, c: string) => `${nf(a, 2, "pt-PT").replace(/ /g, ".")} ${c === "MZN" ? "MT" : c}`;

const two = (n: number) => String(n).padStart(2, "0");
const dmy = (d: Date) => `${d.getDate()}/${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}`;
const hm12 = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const hm24 = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const up = (s: string) => s.toUpperCase();

// ── Menus by language ──

const enMenu = (o: Partial<MenuSpec> & Pick<MenuSpec, "title" | "items" | "payAt" | "payItems">): MenuSpec => ({
  payTitle: o.items[o.payAt] ?? "Pay",
  billAt: 0,
  accountAt: o.items.length - 1,
  business: "Enter business no.",
  account: "Enter account no.",
  amount: "Enter amount",
  pinPrompt: "Enter PIN",
  confirm: (p) => `Pay ${p.currency} ${nf(p.amount, dec(p.currency))} to ${up(p.merchant)} account ${p.ref}?\n1. Confirm\n2. Cancel`,
  done: "Your request has been received and is being processed. You will receive an SMS shortly.",
  unavailable: "Sorry, this service is not available on this line right now.",
  balance: (b) => `Your balance is ${b}.`,
  wrongPin: "Wrong PIN. Transaction failed.",
  invalid: "Invalid entry. Please try again.",
  ...o,
});

const swMenu = (o: Partial<MenuSpec> & Pick<MenuSpec, "title" | "items" | "payAt" | "payItems">): MenuSpec => ({
  payTitle: o.items[o.payAt] ?? "Lipa",
  billAt: 0,
  accountAt: o.items.length - 1,
  business: "Ingiza namba ya kampuni",
  account: "Ingiza namba ya kumbukumbu",
  amount: "Ingiza kiasi",
  pinPrompt: "Ingiza namba ya siri",
  confirm: (p) => `Lipa ${p.currency} ${nf(p.amount, dec(p.currency))} kwa ${up(p.merchant)} kumb. ${p.ref}?\n1. Thibitisha\n2. Ghairi`,
  done: "Ombi lako limepokelewa na linashughulikiwa. Utapokea ujumbe mfupi.",
  unavailable: "Samahani, huduma hii haipatikani kwa sasa.",
  balance: (b) => `Salio lako ni ${b}.`,
  wrongPin: "Namba ya siri si sahihi. Muamala haukufanikiwa.",
  invalid: "Chaguo si sahihi. Jaribu tena.",
  ...o,
});

const frMenu = (o: Partial<MenuSpec> & Pick<MenuSpec, "title" | "items" | "payAt" | "payItems">): MenuSpec => ({
  payTitle: o.items[o.payAt] ?? "Paiement",
  billAt: 0,
  accountAt: o.items.length - 1,
  business: "Saisissez le numéro marchand",
  account: "Saisissez la référence",
  amount: "Saisissez le montant",
  pinPrompt: "Saisissez votre code secret",
  confirm: (p) => `Payer ${french(p.amount, p.currency)} à ${up(p.merchant)} réf. ${p.ref} ?\n1. Confirmer\n2. Annuler`,
  done: "Votre demande est en cours de traitement. Vous recevrez un SMS de confirmation.",
  unavailable: "Désolé, ce service n'est pas disponible pour le moment.",
  balance: (b) => `Votre solde est de ${b}.`,
  wrongPin: "Code secret incorrect. Transaction échouée.",
  invalid: "Choix invalide. Veuillez réessayer.",
  ...o,
});

const ptMenu = (o: Partial<MenuSpec> & Pick<MenuSpec, "title" | "items" | "payAt" | "payItems">): MenuSpec => ({
  payTitle: o.items[o.payAt] ?? "Pagamentos",
  billAt: 0,
  accountAt: o.items.length - 1,
  business: "Introduza o número da entidade",
  account: "Introduza a referência",
  amount: "Introduza o valor",
  pinPrompt: "Introduza o seu PIN",
  confirm: (p) => `Pagar ${lusophone(p.amount, p.currency)} a ${up(p.merchant)} ref. ${p.ref}?\n1. Confirmar\n2. Cancelar`,
  done: "O seu pedido está a ser processado. Vai receber um SMS de confirmação.",
  unavailable: "Desculpe, este serviço não está disponível de momento.",
  balance: (b) => `O seu saldo é ${b}.`,
  wrongPin: "PIN errado. Transação falhou.",
  invalid: "Opção inválida. Tente novamente.",
  ...o,
});

// ── Receipts ──

const mtnReceipt = (r: Receipt, money: Network["money"]) =>
  `Y'ello. You have paid ${money(r.amount, r.currency)} to ${up(r.merchant)}. Reason: ${r.ref}. Fee: ${money(0, r.currency)}. Your new balance: ${money(r.balance, r.currency)}. Transaction ID: ${r.code}.`;
const airtelReceipt = (r: Receipt, money: Network["money"]) =>
  `TID: ${r.code}. You have paid ${money(r.amount, r.currency)} to ${up(r.merchant)}, Ref ${r.ref}, on ${dmy(r.at)} ${hm12(r.at)}. Fee ${money(0, r.currency)}. Bal: ${money(r.balance, r.currency)}.`;

// ── Networks ──

export const NETWORKS: Network[] = [
  {
    id: "safaricom-ke",
    carrier: "Safaricom",
    country: "Kenya",
    flag: "🇰🇪",
    dial: "254",
    sample: "712000111",
    wallet: "M-PESA",
    pinName: "M-PESA",
    sender: "MPESA",
    kind: "stk",
    code: "*334#",
    limit: 160,
    inputMax: 80,
    pin: 4,
    lang: "en",
    color: "#43B02A",
    ink: "#fff",
    money: kenyaTight,
    ask: (p) => `Do you want to pay ${kenyaTight(p.amount, p.currency)} to ${up(p.merchant)} account no. ${p.ref}?\nEnter M-PESA PIN:`,
    receipt: (r) =>
      `${r.code} Confirmed. ${kenyaTight(r.amount, r.currency)} sent to ${up(r.merchant)} for account ${r.ref} on ${dmy(r.at)} at ${hm12(r.at)}. New M-PESA balance is ${kenyaTight(r.balance, r.currency)}. Transaction cost, ${kenyaTight(0, r.currency)}.`,
    wrongPin: () => "Failed. You have entered the wrong PIN. Please try again.",
    menu: enMenu({
      title: "M-PESA",
      items: ["Send Money", "Withdraw Cash", "Buy Airtime", "Loans and Savings", "Lipa na M-PESA", "My Account"],
      payAt: 4,
      payItems: ["Pay Bill", "Buy Goods and Services"],
      pinPrompt: "Enter M-PESA PIN",
      confirm: (p) => `Pay ${kenyaTight(p.amount, p.currency)} to ${up(p.merchant)} account no. ${p.ref}?\n1. Confirm\n2. Cancel`,
      balance: (b) => `Your M-PESA balance is ${b}.`,
    }),
  },
  {
    id: "airtel-ke",
    carrier: "Airtel",
    country: "Kenya",
    flag: "🇰🇪",
    dial: "254",
    sample: "733000111",
    wallet: "Airtel Money",
    pinName: "Airtel Money",
    sender: "AIRTELMONEY",
    kind: "ussd",
    code: "*334#",
    limit: 184,
    inputMax: 90,
    pin: 4,
    lang: "en",
    color: "#E40000",
    ink: "#fff",
    money: codeSpace,
    ask: (p) => `Pay ${codeSpace(p.amount, p.currency)} to ${up(p.merchant)}, Ref ${p.ref}.\nEnter Airtel Money PIN to confirm:`,
    receipt: (r) => airtelReceipt(r, codeSpace),
    wrongPin: () => "Transaction failed. Incorrect PIN entered.",
    menu: enMenu({
      title: "Airtel Money",
      items: ["Send Money", "Withdraw Cash", "Paybill and Till Payments", "Buy Airtime/Bundles", "Loans and Savings", "My Account"],
      payAt: 2,
      payItems: ["Pay Bill", "Till"],
      pinPrompt: "Enter Airtel Money PIN",
    }),
  },
  {
    id: "mtn-ug",
    carrier: "MTN",
    country: "Uganda",
    flag: "🇺🇬",
    dial: "256",
    sample: "772000111",
    wallet: "MTN MoMo",
    pinName: "MoMo",
    sender: "MTNMobMoney",
    kind: "ussd",
    code: "*165#",
    limit: 182,
    inputMax: 80,
    pin: 5,
    lang: "en",
    color: "#FFCB05",
    ink: "#004F71",
    money: codeSpace,
    ask: (p) => `Y'ello. Pay ${codeSpace(p.amount, p.currency)} to ${up(p.merchant)}. Reason: ${p.ref}.\nEnter MoMo PIN to approve:`,
    receipt: (r) => mtnReceipt(r, codeSpace),
    wrongPin: () => "Y'ello. Transaction failed: wrong PIN.",
    menu: enMenu({
      title: "Mobile Money",
      items: ["Send Money", "Airtime & Bundles", "Withdraw Cash", "Payments", "Financial Services", "Wewole", "My Account"],
      payAt: 3,
      payItems: ["Pay Bill", "Merchant Payment", "School Fees"],
      pinPrompt: "Enter MoMo PIN",
    }),
  },
  {
    id: "airtel-ug",
    carrier: "Airtel",
    country: "Uganda",
    flag: "🇺🇬",
    dial: "256",
    sample: "702000111",
    wallet: "Airtel Money",
    pinName: "Airtel Money",
    sender: "AirtelMoney",
    kind: "ussd",
    code: "*185#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "en",
    color: "#E40000",
    ink: "#fff",
    money: codeSpace,
    ask: (p) => `Pay ${codeSpace(p.amount, p.currency)} to ${up(p.merchant)}, Ref ${p.ref}.\nEnter Airtel Money PIN to confirm:`,
    receipt: (r) => airtelReceipt(r, codeSpace),
    wrongPin: () => "Transaction failed. Incorrect PIN entered.",
    menu: enMenu({
      title: "Airtel Money",
      items: ["Send Money", "Airtime/Bundles", "Withdraw Cash", "Pay Bill", "School Fees", "Financial Services", "My Account"],
      payAt: 3,
      payItems: ["Enter Business Number", "Utilities"],
      pinPrompt: "Enter Airtel Money PIN",
    }),
  },
  {
    id: "mtn-rw",
    carrier: "MTN",
    country: "Rwanda",
    flag: "🇷🇼",
    dial: "250",
    sample: "788000111",
    wallet: "MoMo",
    pinName: "MoMo",
    sender: "M-Money",
    kind: "ussd",
    code: "*182#",
    limit: 182,
    inputMax: 80,
    pin: 5,
    lang: "en",
    color: "#FFCB05",
    ink: "#004F71",
    money: (a, c) => `${nf(a, dec(c))} ${c}`,
    ask: (p) => `Y'ello, you are paying ${nf(p.amount, dec(p.currency))} ${p.currency} to ${up(p.merchant)}, ref ${p.ref}.\nEnter your PIN to confirm:`,
    receipt: (r) =>
      `Y'ello. ${nf(r.amount, dec(r.currency))} ${r.currency} paid to ${up(r.merchant)} (${r.ref}) at ${r.at.getFullYear()}-${two(r.at.getMonth() + 1)}-${two(r.at.getDate())} ${hm24(r.at)}. Fee: 0 ${r.currency}. New balance: ${nf(r.balance, dec(r.currency))} ${r.currency}. FT Id: ${r.code}.`,
    wrongPin: () => "Y'ello. Transaction failed: incorrect PIN.",
    menu: enMenu({
      title: "MoMo",
      items: ["Send Money", "Buy Airtime/Bundles", "Pay", "Banking", "Mokash", "My Account"],
      payAt: 2,
      payItems: ["Pay Bill", "Merchant (MoMo Pay)", "Government Services"],
      pinPrompt: "Enter MoMo PIN",
    }),
  },
  {
    id: "airtel-rw",
    carrier: "Airtel",
    country: "Rwanda",
    flag: "🇷🇼",
    dial: "250",
    sample: "732000111",
    wallet: "Airtel Money",
    pinName: "Airtel Money",
    sender: "AirtelMoney",
    kind: "ussd",
    code: "*500#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "en",
    color: "#E40000",
    ink: "#fff",
    money: (a, c) => `${nf(a, dec(c))} ${c}`,
    ask: (p) => `Pay ${nf(p.amount, dec(p.currency))} ${p.currency} to ${up(p.merchant)}, Ref ${p.ref}.\nEnter Airtel Money PIN to confirm:`,
    receipt: (r) => airtelReceipt(r, (a, c) => `${nf(a, dec(c))} ${c}`),
    wrongPin: () => "Transaction failed. Incorrect PIN entered.",
    menu: enMenu({
      title: "Airtel Money",
      items: ["Send Money", "Buy Airtime/Bundles", "Withdraw Cash", "Make Payments", "My Account"],
      payAt: 3,
      payItems: ["Pay Bill", "Merchant Payment"],
      pinPrompt: "Enter Airtel Money PIN",
    }),
  },
  {
    id: "vodacom-tz",
    carrier: "Vodacom",
    country: "Tanzania",
    flag: "🇹🇿",
    dial: "255",
    sample: "754000111",
    wallet: "M-Pesa",
    pinName: "M-Pesa",
    sender: "M-PESA",
    kind: "ussd",
    code: "*150*00#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "sw",
    color: "#E60000",
    ink: "#fff",
    money: (a, c) => `${c === "TZS" ? "TSh" : c}${nf(a, 2)}`,
    ask: (p) => `Lipa ${p.currency === "TZS" ? "TSh" : p.currency}${nf(p.amount, 2)} kwa ${up(p.merchant)}, kumbukumbu ${p.ref}.\nWeka namba ya siri ya M-Pesa kuthibitisha:`,
    receipt: (r) =>
      `${r.code} Imethibitishwa. Umelipa ${r.currency === "TZS" ? "TSh" : r.currency}${nf(r.amount, 2)} kwa ${up(r.merchant)} kumb. ${r.ref} tarehe ${dmy(r.at)} saa ${hm24(r.at)}. Salio jipya la M-Pesa ni ${r.currency === "TZS" ? "TSh" : r.currency}${nf(r.balance, 2)}.`,
    wrongPin: () => "Muamala haukufanikiwa. Umeweka namba ya siri isiyo sahihi.",
    menu: swMenu({
      title: "M-Pesa",
      items: ["Tuma Pesa", "Toa Pesa", "Nunua Salio na Vifurushi", "Lipa kwa M-Pesa", "Huduma za Kifedha", "Akaunti Yangu"],
      payAt: 3,
      payItems: ["Lipa Bili", "Lipa kwa Simu", "Namba ya Lipa"],
      pinPrompt: "Weka namba ya siri ya M-Pesa",
    }),
  },
  {
    id: "yas-tz",
    carrier: "Yas",
    country: "Tanzania",
    flag: "🇹🇿",
    dial: "255",
    sample: "714000111",
    wallet: "Mixx by Yas",
    pinName: "Mixx",
    sender: "MIXX",
    kind: "ussd",
    code: "*150*01#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "sw",
    color: "#FFD200",
    ink: "#111",
    money: (a, c) => `${c === "TZS" ? "Tsh" : c} ${nf(a, 0)}`,
    ask: (p) => `Lipa ${p.currency === "TZS" ? "Tsh" : p.currency} ${nf(p.amount, 0)} kwa ${up(p.merchant)}. Kumb: ${p.ref}.\nIngiza namba ya siri kuthibitisha:`,
    receipt: (r) =>
      `Muamala ${r.code} umekamilika. Umelipa ${r.currency === "TZS" ? "Tsh" : r.currency} ${nf(r.amount, 0)} kwa ${up(r.merchant)}, kumb. ${r.ref}. Salio jipya: ${r.currency === "TZS" ? "Tsh" : r.currency} ${nf(r.balance, 0)}.`,
    wrongPin: () => "Muamala umeshindikana. Namba ya siri si sahihi.",
    menu: swMenu({
      title: "Mixx by Yas",
      items: ["Tuma Pesa", "Toa Pesa", "Lipa Bili", "Nunua Salio", "Huduma za Kifedha", "Akaunti Yangu"],
      payAt: 2,
      payItems: ["Ingiza namba ya kampuni", "Chagua kampuni"],
    }),
  },
  {
    id: "airtel-tz",
    carrier: "Airtel",
    country: "Tanzania",
    flag: "🇹🇿",
    dial: "255",
    sample: "684000111",
    wallet: "Airtel Money",
    pinName: "Airtel Money",
    sender: "AirtelMoney",
    kind: "ussd",
    code: "*150*60#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "sw",
    color: "#E40000",
    ink: "#fff",
    money: codeSpace,
    ask: (p) => `Lipa ${codeSpace(p.amount, p.currency)} kwa ${up(p.merchant)}, kumb. ${p.ref}.\nIngiza namba ya siri ya Airtel Money kuthibitisha:`,
    receipt: (r) => `TID: ${r.code}. Umelipa ${codeSpace(r.amount, r.currency)} kwa ${up(r.merchant)}, kumb. ${r.ref}, ${dmy(r.at)} ${hm24(r.at)}. Salio: ${codeSpace(r.balance, r.currency)}.`,
    wrongPin: () => "Muamala haukufanikiwa. Namba ya siri si sahihi.",
    menu: swMenu({
      title: "Airtel Money",
      items: ["Tuma Pesa", "Toa Pesa", "Lipia Bili", "Nunua Muda wa Maongezi", "Huduma za Kibenki", "Akaunti Yangu"],
      payAt: 2,
      payItems: ["Ingiza namba ya biashara", "Chagua kampuni"],
    }),
  },
  {
    id: "mtn-gh",
    carrier: "MTN",
    country: "Ghana",
    flag: "🇬🇭",
    dial: "233",
    sample: "241000111",
    wallet: "MoMo",
    pinName: "MoMo",
    sender: "MobileMoney",
    kind: "ussd",
    code: "*170#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "en",
    color: "#FFCB05",
    ink: "#004F71",
    money: codeSpace,
    ask: (p) => `Y'ello. You are paying ${codeSpace(p.amount, p.currency)} to ${up(p.merchant)}. Reference: ${p.ref}.\nEnter MoMo PIN to confirm:`,
    receipt: (r) =>
      `Payment made for ${codeSpace(r.amount, r.currency)} to ${up(r.merchant)}. Reference: ${r.ref}. Current Balance: ${codeSpace(r.balance, r.currency)}. Fee: ${codeSpace(0, r.currency)}. Transaction ID: ${r.code}.`,
    wrongPin: () => "Y'ello. Your transaction failed. Incorrect PIN.",
    menu: enMenu({
      title: "MTN MoMo",
      items: ["Transfer Money", "MoMoPay & Pay Bill", "Airtime & Bundles", "Allow Cash Out", "Financial Services", "My Wallet"],
      payAt: 1,
      payItems: ["Pay Bill", "MoMoPay"],
      pinPrompt: "Enter MoMo PIN",
    }),
  },
  {
    id: "telecel-gh",
    carrier: "Telecel",
    country: "Ghana",
    flag: "🇬🇭",
    dial: "233",
    sample: "201000111",
    wallet: "Telecel Cash",
    pinName: "Telecel Cash",
    sender: "T-CASH",
    kind: "ussd",
    code: "*110#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "en",
    color: "#E2001A",
    ink: "#fff",
    money: codeSpace,
    ask: (p) => `Confirm payment of ${codeSpace(p.amount, p.currency)} to ${up(p.merchant)}, Ref ${p.ref}.\nEnter Telecel Cash PIN:`,
    receipt: (r) => `Confirmed. ${codeSpace(r.amount, r.currency)} paid to ${up(r.merchant)}, Ref ${r.ref}. Balance: ${codeSpace(r.balance, r.currency)}. Trans ID: ${r.code}.`,
    wrongPin: () => "Transaction failed. Wrong PIN.",
    menu: enMenu({
      title: "Telecel Cash",
      items: ["Send Money", "Withdraw Cash", "Make Payments", "Airtime & Bundles", "Financial Services", "My Account"],
      payAt: 2,
      payItems: ["Pay Bill", "Merchant Payment"],
      pinPrompt: "Enter Telecel Cash PIN",
    }),
  },
  {
    id: "orange-ci",
    carrier: "Orange CI",
    country: "Côte d'Ivoire",
    flag: "🇨🇮",
    dial: "225",
    sample: "0707000111",
    wallet: "Orange Money",
    pinName: "Orange Money",
    sender: "OrangeMoney",
    kind: "ussd",
    code: "#144#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "fr",
    color: "#FF7900",
    ink: "#000",
    money: french,
    ask: (p) => `Paiement de ${french(p.amount, p.currency)} à ${up(p.merchant)}. Réf : ${p.ref}.\nSaisissez votre code secret Orange Money pour confirmer :`,
    receipt: (r) =>
      `Paiement de ${french(r.amount, r.currency)} à ${up(r.merchant)} réussi. Réf : ${r.ref}. ID transaction : ${r.code}. Nouveau solde : ${french(r.balance, r.currency)}.`,
    wrongPin: () => "Échec de la transaction : code secret incorrect.",
    menu: frMenu({
      title: "Orange Money",
      items: ["Transfert d'argent", "Achat de crédit", "Paiement de factures", "Retrait", "Gérer mon compte"],
      payAt: 2,
      payItems: ["Paiement marchand", "Factures"],
      pinPrompt: "Saisissez votre code secret Orange Money",
    }),
  },
  {
    id: "mtn-ci",
    carrier: "MTN CI",
    country: "Côte d'Ivoire",
    flag: "🇨🇮",
    dial: "225",
    sample: "0505000111",
    wallet: "MoMo",
    pinName: "MoMo",
    sender: "MobileMoney",
    kind: "ussd",
    code: "*133#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "fr",
    color: "#FFCB05",
    ink: "#004F71",
    money: french,
    ask: (p) => `Y'ello ! Paiement de ${french(p.amount, p.currency)} à ${up(p.merchant)}, réf. ${p.ref}.\nEntrez votre code MoMo pour valider :`,
    receipt: (r) => `Y'ello ! Vous avez payé ${french(r.amount, r.currency)} à ${up(r.merchant)}, réf. ${r.ref}. Frais : ${french(0, r.currency)}. Nouveau solde : ${french(r.balance, r.currency)}. ID : ${r.code}.`,
    wrongPin: () => "Y'ello ! Transaction échouée : code secret incorrect.",
    menu: frMenu({
      title: "MoMo",
      items: ["Transfert", "Crédit & Internet", "Paiements", "Retrait", "Services financiers", "Mon compte"],
      payAt: 2,
      payItems: ["Paiement marchand", "Factures"],
      pinPrompt: "Entrez votre code MoMo",
    }),
  },
  {
    id: "orange-sn",
    carrier: "Orange",
    country: "Sénégal",
    flag: "🇸🇳",
    dial: "221",
    sample: "771000111",
    wallet: "Orange Money",
    pinName: "Orange Money",
    sender: "OrangeMoney",
    kind: "ussd",
    code: "#144#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "fr",
    color: "#FF7900",
    ink: "#000",
    money: french,
    ask: (p) => `Paiement de ${french(p.amount, p.currency)} à ${up(p.merchant)}. Réf : ${p.ref}.\nSaisissez votre code secret pour confirmer :`,
    receipt: (r) => `Vous avez payé ${french(r.amount, r.currency)} à ${up(r.merchant)}. Réf : ${r.ref}. ID : ${r.code}. Nouveau solde : ${french(r.balance, r.currency)}.`,
    wrongPin: () => "Échec de la transaction : code secret incorrect.",
    menu: frMenu({
      title: "Orange Money",
      items: ["Transfert d'argent", "Achat de crédit", "Paiements", "Retrait", "Mon compte"],
      payAt: 2,
      payItems: ["Paiement marchand", "Factures"],
    }),
  },
  {
    id: "vodacom-cd",
    carrier: "Vodacom",
    country: "RD Congo",
    flag: "🇨🇩",
    dial: "243",
    sample: "812000111",
    wallet: "M-Pesa",
    pinName: "M-Pesa",
    sender: "M-PESA",
    kind: "ussd",
    code: "*1222#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "fr",
    color: "#E60000",
    ink: "#fff",
    money: codeSpace,
    ask: (p) => `Payer ${codeSpace(p.amount, p.currency)} à ${up(p.merchant)}, réf. ${p.ref}.\nEntrez votre PIN M-Pesa pour confirmer :`,
    receipt: (r) => `${r.code} Confirmé. ${codeSpace(r.amount, r.currency)} payé à ${up(r.merchant)}, réf. ${r.ref}, le ${dmy(r.at)} à ${hm24(r.at)}. Nouveau solde M-Pesa : ${codeSpace(r.balance, r.currency)}.`,
    wrongPin: () => "Échec : PIN M-Pesa incorrect.",
    menu: frMenu({
      title: "M-Pesa",
      items: ["Envoyer de l'argent", "Retrait", "Achat de crédit", "Paiements", "Services financiers", "Mon compte"],
      payAt: 3,
      payItems: ["Payer une facture", "Payer un marchand"],
      pinPrompt: "Entrez votre PIN M-Pesa",
    }),
  },
  {
    id: "vodacom-mz",
    carrier: "Vodacom",
    country: "Moçambique",
    flag: "🇲🇿",
    dial: "258",
    sample: "841000111",
    wallet: "M-Pesa",
    pinName: "M-Pesa",
    sender: "M-PESA",
    kind: "ussd",
    code: "*150#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "pt",
    color: "#E60000",
    ink: "#fff",
    money: lusophone,
    ask: (p) => `Pagar ${lusophone(p.amount, p.currency)} a ${up(p.merchant)}, ref. ${p.ref}.\nIntroduza o seu PIN M-Pesa para confirmar:`,
    receipt: (r) => `Confirmado ${r.code}. Pagou ${lusophone(r.amount, r.currency)} a ${up(r.merchant)}, ref. ${r.ref}, aos ${dmy(r.at)} às ${hm24(r.at)}. Novo saldo M-Pesa: ${lusophone(r.balance, r.currency)}.`,
    wrongPin: () => "Transação falhou: PIN M-Pesa errado.",
    menu: ptMenu({
      title: "M-Pesa",
      items: ["Transferir Dinheiro", "Levantar Dinheiro", "Comprar Recargas", "Pagamentos", "Minha Conta"],
      payAt: 3,
      payItems: ["Pagar Contas", "Pagar Comerciante"],
      pinPrompt: "Introduza o seu PIN M-Pesa",
    }),
  },
  {
    id: "mtn-zm",
    carrier: "MTN",
    country: "Zambia",
    flag: "🇿🇲",
    dial: "260",
    sample: "961000111",
    wallet: "MoMo",
    pinName: "MoMo",
    sender: "MTNMoMo",
    kind: "ussd",
    code: "*115#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "en",
    color: "#FFCB05",
    ink: "#004F71",
    money: codeSpace,
    ask: (p) => `Y'ello. Pay ${codeSpace(p.amount, p.currency)} to ${up(p.merchant)}, Ref ${p.ref}.\nEnter MoMo PIN to approve:`,
    receipt: (r) => mtnReceipt(r, codeSpace),
    wrongPin: () => "Y'ello. Transaction failed: wrong PIN.",
    menu: enMenu({
      title: "MTN MoMo",
      items: ["Send Money", "Withdraw Money", "Airtime & Bundles", "Pay Bill", "Financial Services", "My Account"],
      payAt: 3,
      payItems: ["Enter Business Number", "Utilities"],
      pinPrompt: "Enter MoMo PIN",
    }),
  },
  {
    id: "econet-zw",
    carrier: "Econet",
    country: "Zimbabwe",
    flag: "🇿🇼",
    dial: "263",
    sample: "771000111",
    wallet: "EcoCash",
    pinName: "EcoCash",
    sender: "EcoCash",
    kind: "ussd",
    code: "*151#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "en",
    color: "#0A4DA2",
    ink: "#fff",
    money: codeSpace,
    ask: (p) => `Pay ${codeSpace(p.amount, p.currency)} to ${up(p.merchant)}, Ref ${p.ref}.\nEnter EcoCash PIN to confirm:`,
    receipt: (r) => `Payment of ${codeSpace(r.amount, r.currency)} to ${up(r.merchant)} successful. Ref: ${r.ref}. Txn ID: ${r.code}. New wallet balance: ${codeSpace(r.balance, r.currency)}.`,
    wrongPin: () => "Transaction failed. Invalid PIN.",
    menu: enMenu({
      title: "EcoCash",
      items: ["Send Money", "Cash Out", "Buy Airtime/Bundles", "Pay Bill", "Pay Merchant", "Banking", "My Account"],
      payAt: 3,
      payItems: ["Enter Biller Code", "Utilities"],
      pinPrompt: "Enter EcoCash PIN",
    }),
  },
  {
    id: "easypaisa-pk",
    carrier: "Telenor",
    country: "Pakistan",
    flag: "🇵🇰",
    dial: "92",
    sample: "3451000111",
    wallet: "easypaisa",
    pinName: "easypaisa",
    sender: "easypaisa",
    kind: "ussd",
    code: "*786#",
    limit: 182,
    inputMax: 80,
    pin: 5,
    lang: "en",
    color: "#00A651",
    ink: "#fff",
    money: (a, c) => `${c === "PKR" ? "Rs." : c} ${nf(a, dec(c))}`,
    ask: (p) => `easypaisa: Pay ${p.currency === "PKR" ? "Rs." : p.currency} ${nf(p.amount, dec(p.currency))} to ${up(p.merchant)}. Order ID ${p.ref}.\nEnter your 5-digit PIN to confirm:`,
    receipt: (r) =>
      `Trx ID ${r.code}. You have paid ${r.currency === "PKR" ? "Rs." : r.currency} ${nf(r.amount, dec(r.currency))} to ${up(r.merchant)} (${r.ref}) on ${dmy(r.at)} ${hm24(r.at)}. Available balance ${r.currency === "PKR" ? "Rs." : r.currency} ${nf(r.balance, dec(r.currency))}.`,
    wrongPin: () => "Transaction failed. You entered an incorrect PIN.",
    menu: enMenu({
      title: "easypaisa",
      items: ["Send Money", "Bill Payment", "Mobile Load", "Online Payments", "My Account"],
      payAt: 3,
      payItems: ["Pay Merchant"],
      pinPrompt: "Enter 5-digit PIN",
    }),
  },
  {
    id: "jazzcash-pk",
    carrier: "Jazz",
    country: "Pakistan",
    flag: "🇵🇰",
    dial: "92",
    sample: "3001000111",
    wallet: "JazzCash",
    pinName: "JazzCash",
    sender: "JazzCash",
    kind: "ussd",
    code: "*786#",
    limit: 182,
    inputMax: 80,
    pin: 4,
    lang: "en",
    color: "#D71920",
    ink: "#FFD200",
    money: (a, c) => `${c === "PKR" ? "Rs." : c} ${nf(a, dec(c))}`,
    ask: (p) => `JazzCash: Pay ${p.currency === "PKR" ? "Rs." : p.currency} ${nf(p.amount, dec(p.currency))} to ${up(p.merchant)}, Ref ${p.ref}.\nEnter MPIN to confirm:`,
    receipt: (r) => `You have paid ${r.currency === "PKR" ? "Rs." : r.currency} ${nf(r.amount, dec(r.currency))} to ${up(r.merchant)}, Ref ${r.ref}. TID: ${r.code}. Balance: ${r.currency === "PKR" ? "Rs." : r.currency} ${nf(r.balance, dec(r.currency))}.`,
    wrongPin: () => "Transaction failed. Invalid MPIN.",
    menu: enMenu({
      title: "JazzCash",
      items: ["Send Money", "Mobile Load", "Bill Payment", "Online Payment", "My Account"],
      payAt: 3,
      payItems: ["Pay Merchant"],
      pinPrompt: "Enter MPIN",
    }),
  },
  {
    id: "bkash-bd",
    carrier: "Grameenphone",
    country: "Bangladesh",
    flag: "🇧🇩",
    dial: "880",
    sample: "1711000111",
    wallet: "bKash",
    pinName: "bKash",
    sender: "bKash",
    kind: "ussd",
    code: "*247#",
    limit: 182,
    inputMax: 80,
    pin: 5,
    lang: "en",
    color: "#E2136E",
    ink: "#fff",
    money: (a, c) => `${c === "BDT" ? "Tk" : c} ${nf(a, 2)}`,
    ask: (p) => `bKash: Payment of ${p.currency === "BDT" ? "Tk" : p.currency} ${nf(p.amount, 2)} to ${up(p.merchant)}, Ref ${p.ref}.\nEnter bKash PIN to confirm:`,
    receipt: (r) => `Payment Tk ${nf(r.amount, 2)} to ${up(r.merchant)} successful. Ref ${r.ref}. Fee Tk 0.00. Balance Tk ${nf(r.balance, 2)}. TrxID ${r.code} at ${dmy(r.at)} ${hm24(r.at)}`,
    wrongPin: () => "Transaction failed. Wrong PIN.",
    menu: enMenu({
      title: "bKash",
      items: ["Send Money", "Send Money to Non-bKash User", "Mobile Recharge", "Payment", "Cash Out", "Pay Bill", "My bKash"],
      payAt: 3,
      payItems: ["Enter Merchant bKash Account No"],
      pinPrompt: "Enter Menu PIN",
    }),
  },
];

export const networkById = (id: string | null | undefined) => NETWORKS.find((n) => n.id === id) ?? NETWORKS[0]!;

/** The network that suits a country best (the lodge's), for a first-time phone. */
export function defaultNetworkFor(country: string | undefined): Network {
  const map: Record<string, string> = { KE: "safaricom-ke", UG: "mtn-ug", RW: "mtn-rw", TZ: "vodacom-tz", GH: "mtn-gh", CI: "orange-ci", SN: "orange-sn", CD: "vodacom-cd", MZ: "vodacom-mz", ZM: "mtn-zm", ZW: "econet-zw", PK: "easypaisa-pk", BD: "bkash-bd" };
  return networkById(map[String(country ?? "").toUpperCase()]);
}

/** The phone's number on a network: +<dial><sample>. */
export const numberOn = (n: Network) => `+${n.dial}${n.sample.replace(/^0(?=\d{9}$)/, n.dial === "225" ? "0" : "")}`;

/** Default PIN for the demo SIM: 1234 / 12345 / 123456. */
export const defaultPin = (n: Network) => "123456".slice(0, n.pin);
