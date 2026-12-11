// Burn the Chat: the link between a browser "phone" call and the rest of Simu Desk.
//
// A call placed from the phone emulator registers its caller number here. While that call is live, anything
// Simu Desk would send to that number (SMS, a mobile-money prompt) goes to the emulator instead of the network,
// so the whole guest journey can be shown on screen without a real phone line.
// No imports from the rest of the app: sms.ts and flows.ts import this file.

export type BurnEvent =
  | { type: "sms"; to: string; body: string; kind: string; network?: boolean }
  | { type: "deposit-prompt"; to: string; checkoutId: string; bookingId: number; amount: number; currency: string; lodge: string; app: string; ref: string }
  | { type: "payment"; bookingId: number; status: string };

type Listener = (e: BurnEvent) => void;

/** Emulator caller number → call id, and the mobile-money wallet on its SIM ("M-PESA", "MoMo"…). */
const phones = new Map<string, string>();
const wallets = new Map<string, string>();
const listeners = new Set<Listener>();

export const burnBus = {
  register(phone: string, callId: string, wallet?: string) {
    if (!phone) return;
    phones.set(phone, callId);
    if (wallet) wallets.set(phone, wallet);
    else wallets.delete(phone);
  },
  release(phone: string, callId: string) {
    if (phones.get(phone) !== callId) return;
    phones.delete(phone);
    wallets.delete(phone);
  },
  /** The wallet the emulator's SIM network uses, so the prompt and receipts name the right service. */
  walletFor(phone: string): string | undefined {
    return wallets.get(phone);
  },
  /** True when this number belongs to a live emulator call: send to the screen, not the network. */
  isEmulator(phone: string | null | undefined): boolean {
    return !!phone && phones.has(phone);
  },
  callFor(phone: string): string | undefined {
    return phones.get(phone);
  },
  on(fn: Listener) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  emit(e: BurnEvent) {
    for (const fn of listeners) {
      try {
        fn(e);
      } catch (err) {
        console.error("[burn] listener", err);
      }
    }
  },
};
