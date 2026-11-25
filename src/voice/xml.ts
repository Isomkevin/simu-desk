// Africa's Talking voice XML builder. SautiKit accepts the same AT-style XML, so both providers share it.
import { escapeXml } from "../lib/util";

type Attrs = Record<string, string | number | boolean | undefined>;

const attrs = (a: Attrs) =>
  Object.entries(a)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`)
    .join("");

export type Action = string;

export const Say = (text: string, a: { voice?: string; playBeep?: boolean } = {}): Action =>
  `<Say${attrs(a)}>${escapeXml(text)}</Say>`;

export const Play = (url: string): Action => `<Play url="${escapeXml(url)}"/>`;

/** Speak via a pre-rendered audio URL when we have one, otherwise the provider's TTS. */
export const Speak = (text: string, audioUrl: string | null, voice?: string): Action => (audioUrl ? Play(audioUrl) : Say(text, { voice }));

export const GetDigits = (
  prompt: Action[],
  a: { numDigits?: number; timeout?: number; finishOnKey?: string; callbackUrl?: string },
): Action => `<GetDigits${attrs(a)}>${prompt.join("")}</GetDigits>`;

export const Record = (
  prompt: Action[],
  a: { finishOnKey?: string; maxLength?: number; timeout?: number; trimSilence?: boolean; playBeep?: boolean; callbackUrl?: string },
): Action => (prompt.length ? `<Record${attrs(a)}>${prompt.join("")}</Record>` : `<Record${attrs(a)}/>`);

export const Dial = (phoneNumbers: string, a: { record?: boolean; sequential?: boolean; callerId?: string; ringbackTone?: string; maxDuration?: number } = {}): Action =>
  `<Dial${attrs({ phoneNumbers, ...a })}/>`;

export const Redirect = (url: string): Action => `<Redirect>${escapeXml(url)}</Redirect>`;

export const Reject = (): Action => `<Reject/>`;

export const response = (...actions: Action[]) => `<?xml version="1.0" encoding="UTF-8"?><Response>${actions.join("")}</Response>`;
